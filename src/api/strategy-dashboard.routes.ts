import fs from "node:fs";
import path from "node:path";
import { OrderManagerService } from "../services/order-manager.service";
import { StrategyRepository } from "../db/strategy.repository";
import { ExecutionGuardrailService } from "../services/execution-guardrail.service";

type Range = "day" | "week" | "month";

function normalizeRange(value: unknown): Range {
  const v = String(value || "day").toLowerCase();
  if (v === "week") return "week";
  if (v === "month") return "month";
  return "day";
}

function sinceMs(range: Range): number {
  const one = 24 * 60 * 60 * 1000;
  if (range === "month") return Date.now() - one * 30;
  if (range === "week") return Date.now() - one * 7;
  return Date.now() - one;
}

function toNum(v: any): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function round(v: number): number {
  return Number(v.toFixed(4));
}

function computeStatsFromOrders(orders: any[]) {
  const groups = new Map<string, any[]>();
  for (const o of orders) {
    const key = String(o.strategyId || "default");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(o);
  }

  const out: Array<any> = [];
  for (const [strategyId, rows] of groups.entries()) {
    const closed = rows.filter((x) => x.status === "CLOSED");
    const wins = closed.filter((x) => toNum(x.realizedPnl) > 0);
    const losses = closed.filter((x) => toNum(x.realizedPnl) < 0);
    const realizedPnl = closed.reduce((s, x) => s + toNum(x.realizedPnl), 0);
    const unrealizedPnl = rows.filter((x) => x.status === "FILLED").reduce((s, x) => s + toNum(x.unrealizedPnl), 0);
    const grossProfit = wins.reduce((s, x) => s + toNum(x.realizedPnl), 0);
    const grossLossAbs = Math.abs(losses.reduce((s, x) => s + toNum(x.realizedPnl), 0));

    out.push({
      strategyId,
      totalOrders: rows.length,
      closedOrders: closed.length,
      rejectedOrders: rows.filter((x) => x.status === "REJECTED").length,
      wins: wins.length,
      losses: losses.length,
      realizedPnl: round(realizedPnl),
      unrealizedPnl: round(unrealizedPnl),
      totalPnl: round(realizedPnl + unrealizedPnl),
      winRate: closed.length > 0 ? round(wins.length / closed.length) : 0,
      avgWin: wins.length > 0 ? round(grossProfit / wins.length) : 0,
      avgLoss: losses.length > 0 ? round(grossLossAbs / losses.length) : 0,
      profitFactor: grossLossAbs > 0 ? round(grossProfit / grossLossAbs) : round(grossProfit),
    });
  }

  out.sort((a, b) => a.strategyId.localeCompare(b.strategyId));
  return out;
}

function buildPnlSeriesFromOrders(orders: any[]) {
  const map = new Map<string, number>();
  for (const o of orders) {
    const ts = Date.parse(String(o.openedAt || ""));
    if (!Number.isFinite(ts)) continue;
    const day = new Date(ts).toISOString().slice(0, 10);
    const key = `${day}|${String(o.strategyId || "default")}`;
    const pnl = o.status === "CLOSED" ? toNum(o.realizedPnl) : 0;
    map.set(key, (map.get(key) || 0) + pnl);
  }

  return Array.from(map.entries())
    .map(([k, v]) => {
      const [day, strategyId] = k.split("|");
      return { day, strategyId, realizedPnl: round(v) };
    })
    .sort((a, b) => (a.day === b.day ? a.strategyId.localeCompare(b.strategyId) : a.day.localeCompare(b.day)));
}

export function registerStrategyDashboardRoutes(args: {
  app: any;
  orderManager: OrderManagerService;
  strategyRepository: StrategyRepository;
  guardrail: ExecutionGuardrailService;
}) {
  const { app, orderManager, strategyRepository, guardrail } = args;

  const dashboardPath = path.resolve(process.cwd(), "src/public/strategy-dashboard.html");
  const dashboardHtml = fs.existsSync(dashboardPath)
    ? fs.readFileSync(dashboardPath, "utf8")
    : "<h1>Strategy dashboard file not found</h1>";

  app.get("/dashboard/strategy", async (_: any, reply: any) => {
    reply.type("text/html; charset=utf-8");
    return reply.send(dashboardHtml);
  });

  app.get("/strategy/runtime", async () => {
    return {
      ok: true,
      runtime: guardrail.getRuntimeConfig(),
    };
  });

  app.get("/strategy/configs", async () => {
    if (strategyRepository.isEnabled()) {
      const rows = await strategyRepository.listStrategyConfigs();
      return { ok: true, source: "db", items: rows };
    }
    const runtime = guardrail.getRuntimeConfig();
    return {
      ok: true,
      source: "memory",
      items: Object.entries(runtime.strategyPolicyMap).map(([strategyId, policyName]) => ({
        strategyId,
        strategyName: strategyId,
        policyName,
        policyConfig:
          runtime.policies.find((x) => x.name === policyName) ||
          runtime.policies.find((x) => x.name === "default") ||
          {},
        isActive: true,
      })),
    };
  });

  app.post("/strategy/configs", async (req: any, reply: any) => {
    const body = req.body || {};
    if (!body.strategyId || !body.policyName) {
      return reply.status(400).send({ ok: false, error: "strategyId and policyName are required" });
    }

    if (!strategyRepository.isEnabled()) {
      return reply.status(400).send({ ok: false, error: "DB_ENABLED=true is required" });
    }

    const row = await strategyRepository.upsertStrategyConfig({
      strategyId: String(body.strategyId),
      strategyName: body.strategyName,
      policyName: String(body.policyName),
      policyConfig: body.policyConfig || {},
      isActive: body.isActive !== false,
      notes: body.notes,
    });

    const runtime = await strategyRepository.getGuardrailRuntimeConfig();
    guardrail.configure(runtime);

    return { ok: true, item: row, runtime: guardrail.getRuntimeConfig() };
  });

  app.delete("/strategy/configs/:strategyId", async (req: any, reply: any) => {
    const strategyId = String(req.params?.strategyId || "").trim();
    if (!strategyId) {
      return reply.status(400).send({ ok: false, error: "strategyId is required" });
    }
    if (!strategyRepository.isEnabled()) {
      return reply.status(400).send({ ok: false, error: "DB_ENABLED=true is required" });
    }

    await strategyRepository.deactivateStrategy(strategyId);
    const runtime = await strategyRepository.getGuardrailRuntimeConfig();
    guardrail.configure(runtime);

    return { ok: true, strategyId, runtime: guardrail.getRuntimeConfig() };
  });

  app.get("/strategy/stats", async (req: any) => {
    const range = normalizeRange(req.query?.range);

    if (strategyRepository.isEnabled()) {
      const [stats, pnlSeries] = await Promise.all([
        strategyRepository.queryStrategyStats(range),
        strategyRepository.queryStrategyPnlSeries(range),
      ]);
      return { ok: true, source: "db", range, stats, pnlSeries };
    }

    const since = sinceMs(range);
    const orders = orderManager
      .listOrders("ALL")
      .filter((o) => Date.parse(String(o.openedAt || "")) >= since);

    return {
      ok: true,
      source: "memory",
      range,
      stats: computeStatsFromOrders(orders),
      pnlSeries: buildPnlSeriesFromOrders(orders),
    };
  });

  app.get("/strategy/compare", async (req: any, reply: any) => {
    const range = normalizeRange(req.query?.range);
    const a = String(req.query?.a || "").trim();
    const b = String(req.query?.b || "").trim();

    if (!a || !b) {
      return reply.status(400).send({ ok: false, error: "query a and b are required" });
    }

    const payload = strategyRepository.isEnabled()
      ? await strategyRepository.queryStrategyStats(range)
      : computeStatsFromOrders(
          orderManager
            .listOrders("ALL")
            .filter((o) => Date.parse(String(o.openedAt || "")) >= sinceMs(range)),
        );

    const rowA = payload.find((x: any) => x.strategyId === a);
    const rowB = payload.find((x: any) => x.strategyId === b);

    if (!rowA || !rowB) {
      return reply.status(404).send({ ok: false, error: "strategy not found in selected range" });
    }

    return {
      ok: true,
      range,
      a: rowA,
      b: rowB,
      diff: {
        totalPnl: round(toNum(rowA.totalPnl) - toNum(rowB.totalPnl)),
        winRate: round(toNum(rowA.winRate) - toNum(rowB.winRate)),
        profitFactor: round(toNum(rowA.profitFactor) - toNum(rowB.profitFactor)),
        rejectedOrders: toNum(rowA.rejectedOrders) - toNum(rowB.rejectedOrders),
      },
      winner:
        toNum(rowA.totalPnl) > toNum(rowB.totalPnl)
          ? a
          : toNum(rowB.totalPnl) > toNum(rowA.totalPnl)
            ? b
            : "DRAW",
    };
  });
}
