import Fastify from "fastify";
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { BrokerService } from "./services/broker.service";
import { MarketService } from "./services/market.service";
import { MarketDataService } from "./services/market-data.service";
import { AgentVotes, OrderManagerService } from "./services/order-manager.service";
import { postgresConfigFromEnv, toSafeDbConfig } from "./config/postgres.config";
import { OmsRepository } from "./db/oms.repository";
import { buildStructuredLog } from "./logging/structured-log";
import {
  parseAbTestQuery,
  parseBacktestQuery,
} from "./dashboard/dashboard-query.helper";
import { LogMonitorService } from "./services/log-monitor.service";
import { DashboardAnalyticsService } from "./services/dashboard-analytics.service";
import { AlertNotifierService } from "./services/alert-notifier.service";
import { ReliabilityDashboardService } from "./services/reliability-dashboard.service";
import { ExecutionGuardrailService } from "./services/execution-guardrail.service";
import { StrategyRepository } from "./db/strategy.repository";
import { registerStrategyDashboardRoutes } from "./api/strategy-dashboard.routes";

const envPath = fs.existsSync(path.resolve(process.cwd(), ".env"))
  ? path.resolve(process.cwd(), ".env")
  : path.resolve(__dirname, "../.env");
dotenv.config({ path: envPath });

type CreateOrderBody = {
  symbol: "XAUUSD";
  type: "BUY" | "SELL";
  lot: number;
  sl?: number;
  tp?: number;
  confidence?: number;
  reason?: string;
  runId?: string;
  strategyId?: string;
  votes?: Partial<AgentVotes>;
};

type BridgeCommandType =
  | "PLACE_ORDER"
  | "CANCEL_ORDER"
  | "CLOSE_ORDER"
  | "TAKE_PROFIT"
  | "STOP_LOSS"
  | "UPDATE_STOPS";

type BridgeCommand = {
  id: string;
  type: BridgeCommandType;
  orderId: string;
  payload: Record<string, any>;
  status: "PENDING" | "ACKED";
  createdAt: string;
  ackedAt?: string;
  ackMeta?: Record<string, any>;
};

export function buildOrderServer(deps?: { orderManager?: OrderManagerService }) {
  const app = Fastify({ logger: true });
  const dbConfig = postgresConfigFromEnv();
  const repository = new OmsRepository(dbConfig);
  const localMarket = MarketService.fromEnv();
  const marketData = MarketDataService.fromEnv(localMarket);
  const orderManager =
    deps?.orderManager || new OrderManagerService(BrokerService.fromEnv(), localMarket);
  const guardrail = new ExecutionGuardrailService();
  const strategyRepository = new StrategyRepository(dbConfig);
  const logMonitor = new LogMonitorService(Number(process.env.DASHBOARD_LOG_BUFFER_MAX || 5000));
  const analytics = new DashboardAnalyticsService();
  const alertNotifier = AlertNotifierService.fromEnv();
  const reliabilityDashboard = new ReliabilityDashboardService(
    logMonitor,
    orderManager,
    alertNotifier,
  );

  const emitStructured = (
    event: string,
    payload: Record<string, any> = {},
    level: "info" | "warn" | "error" = "info",
  ) => {
    const line = buildStructuredLog(
      event,
      payload,
      {
        stage: payload?.stage || "oms",
        symbol: payload?.symbol || "XAUUSD",
      },
    );

    if (level === "error") app.log.error(line);
    else if (level === "warn") app.log.warn(line);
    else app.log.info(line);

    logMonitor.push(line);
    return line;
  };

  app.addHook("onClose", async () => {
    localMarket.stopPolling();
    await marketData.close();
    await repository.close();
    await strategyRepository.close();
  });

  app.addHook("onResponse", async (req, reply) => {
    const runId = String((req.query as any)?.runId || (req.body as any)?.runId || "").trim() || undefined;
    const symbol = String((req.query as any)?.symbol || (req.body as any)?.symbol || "XAUUSD").trim().toUpperCase();
    const commandId = String((req.body as any)?.id || "").trim() || undefined;

    emitStructured(
      "http_request_completed",
      {
        runId,
        stage: "api",
        symbol,
        commandId,
        actionTaken: String(req.method) + " " + String(req.url),
        latencyMs: reply.elapsedTime,
        severity: reply.statusCode >= 500 ? "error" : reply.statusCode >= 400 ? "warn" : "info",
        errorCode: reply.statusCode >= 400 ? "OMS_HTTP_ERROR" : "NONE",
      },
      reply.statusCode >= 500 ? "error" : reply.statusCode >= 400 ? "warn" : "info",
    );
  });

  const commands: BridgeCommand[] = [];
  const maxCommands = Number(process.env.COMMAND_QUEUE_MAX || 2000);
  let strategyRuntimeLoaded = false;
  let strategyRuntimeLoading: Promise<void> | null = null;

  const ensureStrategyRuntimeLoaded = async () => {
    if (!strategyRepository.isEnabled() || strategyRuntimeLoaded) return;
    if (strategyRuntimeLoading) {
      await strategyRuntimeLoading;
      return;
    }

    strategyRuntimeLoading = (async () => {
      const runtime = await strategyRepository.getGuardrailRuntimeConfig();
      guardrail.configure(runtime);
      strategyRuntimeLoaded = true;
      app.log.info({
        event: "strategy_runtime_loaded",
        strategyCount: Object.keys(runtime.strategyPolicyMap || {}).length,
        policyCount: Object.keys(runtime.policyOverrides || {}).length,
      });
    })()
      .catch((error: any) => {
        app.log.warn({ err: error }, "load strategy runtime from DB failed");
      })
      .finally(() => {
        strategyRuntimeLoading = null;
      });

    await strategyRuntimeLoading;
  };

  app.addHook("onReady", async () => {
    await ensureStrategyRuntimeLoaded();
  });

  const dashboardPath = path.resolve(process.cwd(), "src/public/oms-dashboard.html");
  const dashboardHtml = fs.existsSync(dashboardPath)
    ? fs.readFileSync(dashboardPath, "utf8")
    : "<h1>OMS dashboard file not found</h1>";

  const toLegacyAction = (type: BridgeCommandType): "OPEN" | "CLOSE" | "MODIFY" => {
    if (type === "PLACE_ORDER") return "OPEN";
    if (type === "UPDATE_STOPS") return "MODIFY";
    return "CLOSE";
  };

  const getPendingCommands = () => commands.filter((x) => x.status === "PENDING");

  const normalizeRange = (value: string | undefined): "day" | "week" | "month" | null => {
    const v = String(value || "day").toLowerCase();
    if (v === "day" || v === "week" || v === "month") return v;
    return null;
  };

  const inRangeByOpenedAt = (openedAt: string, range: "day" | "week" | "month") => {
    const opened = Date.parse(openedAt);
    if (!Number.isFinite(opened)) return false;
    const dayMs = 24 * 60 * 60 * 1000;
    const diff = Date.now() - opened;
    if (range === "month") return diff <= 30 * dayMs;
    if (range === "week") return diff <= 7 * dayMs;
    return diff <= dayMs;
  };

  const toNum = (v: any) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };

  const asMarketTimeframe = (value: unknown): "M1" | "M5" | "M15" | "H1" | "H4" | "D1" | null => {
    const tf = String(value || "M1").toUpperCase();
    if (tf === "M1" || tf === "M5" || tf === "M15" || tf === "H1" || tf === "H4" || tf === "D1") {
      return tf;
    }
    return null;
  };

  const computeSummary = (orders: any[]) => {
    const open = orders.filter((x) => x.status === "FILLED");
    const closed = orders.filter((x) => x.status === "CLOSED");
    const wins = closed.filter((x) => toNum(x.realizedPnl) > 0).length;
    const losses = closed.filter((x) => toNum(x.realizedPnl) < 0).length;
    const realizedPnl = closed.reduce((s, x) => s + toNum(x.realizedPnl), 0);
    const unrealizedPnl = open.reduce((s, x) => s + toNum(x.unrealizedPnl), 0);
    const grossProfit = closed.reduce((s, x) => s + Math.max(0, toNum(x.realizedPnl)), 0);
    const grossLossAbs = closed.reduce((s, x) => s + Math.max(0, -toNum(x.realizedPnl)), 0);

    return {
      totalOrders: orders.length,
      openOrders: open.length,
      closedOrders: closed.length,
      cancelledOrders: orders.filter((x) => x.status === "CANCELLED").length,
      rejectedOrders: orders.filter((x) => x.status === "REJECTED").length,
      wins,
      losses,
      winRate: closed.length > 0 ? Number((wins / closed.length).toFixed(4)) : 0,
      realizedPnl: Number(realizedPnl.toFixed(4)),
      unrealizedPnl: Number(unrealizedPnl.toFixed(4)),
      totalPnl: Number((realizedPnl + unrealizedPnl).toFixed(4)),
      exposureLots: Number(open.reduce((s, x) => s + toNum(x.lot), 0).toFixed(4)),
      buyOpenOrders: open.filter((x) => x.type === "BUY").length,
      sellOpenOrders: open.filter((x) => x.type === "SELL").length,
      avgWin: wins > 0 ? Number((grossProfit / wins).toFixed(4)) : 0,
      avgLoss: losses > 0 ? Number((grossLossAbs / losses).toFixed(4)) : 0,
      profitFactor: grossLossAbs > 0 ? Number((grossProfit / grossLossAbs).toFixed(4)) : Number(grossProfit.toFixed(4)),
    };
  };

  const persistOrder = async (order: any) => {
    try {
      await repository.saveOrder(order);
    } catch (error: any) {
      app.log.error({ err: error }, "persist order failed");
    }
  };

  const persistCommand = async (command: BridgeCommand) => {
    try {
      await repository.saveCommand(command);
    } catch (error: any) {
      app.log.error({ err: error }, "persist command failed");
    }
  };

  const pushCommand = (type: BridgeCommandType, orderId: string, payload: Record<string, any>) => {
    const cmd: BridgeCommand = {
      id: `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      type,
      orderId,
      payload,
      status: "PENDING",
      createdAt: new Date().toISOString(),
    };
    commands.push(cmd);
    if (commands.length > maxCommands) {
      commands.splice(0, commands.length - maxCommands);
    }
    return cmd;
  };

  app.get("/dashboard", async (_, reply) => {
    reply.type("text/html; charset=utf-8");
    return reply.send(dashboardHtml);
  });

  app.get<{ Querystring: { range?: string; status?: string; limit?: string } }>("/dashboard/data", async (req, reply) => {
    const range = normalizeRange(req.query?.range);
    if (!range) {
      return reply.status(400).send({ ok: false, error: "invalid range, use day|week|month" });

    }
    const status = String(req.query?.status || "ALL").toUpperCase();
    const limitRaw = Number(req.query?.limit || 300);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(1000, Math.floor(limitRaw))) : 300;

    const pending = getPendingCommands().length;
    const acked = commands.length - pending;

    if (repository.isEnabled()) {
      try {
        const db = await repository.queryDashboard(range, status, limit);
        return {
          ok: true,
          source: "db",
          range,
          status,
          orders: db.orders,
          summary: db.summary,
          commands: {
            total: commands.length,
            pending,
            acked,
            queueUsagePct: maxCommands > 0 ? Number(((commands.length / maxCommands) * 100).toFixed(2)) : 0,
            max: maxCommands,
          },
        };
      } catch (error: any) {
        req.log.error({ err: error }, "dashboard db query failed");
        return reply.status(500).send({ ok: false, error: error?.message || "dashboard db query failed" });
      }
    }

    const all = orderManager.listOrders("ALL");
    const filteredByRange = all.filter((x) => inRangeByOpenedAt(x.openedAt, range));
    const filtered = status === "ALL" ? filteredByRange : filteredByRange.filter((x) => x.status === status);

    return {
      ok: true,
      source: "memory",
      range,
      status,
      orders: filtered.slice(0, limit),
      summary: computeSummary(filtered),
      commands: {
        total: commands.length,
        pending,
        acked,
        queueUsagePct: maxCommands > 0 ? Number(((commands.length / maxCommands) * 100).toFixed(2)) : 0,
        max: maxCommands,
      },
    };
  });

  app.post<{ Body: CreateOrderBody }>("/order", async (req, reply) => {
    try {
      const body = req.body;
      if (!body || !body.symbol || !body.type) {
        return reply.status(400).send({ ok: false, error: "missing required fields: symbol, type" });
      }

      const confidence = Number.isFinite(Number(body.confidence)) ? Number(body.confidence) : 0.81;
      const order = await orderManager.placeOrder({
        symbol: body.symbol,
        type: body.type,
        lot: Number(body.lot || 0),
        sl: body.sl,
        tp: body.tp,
        confidence,
        reason: body.reason || "manual-http-order",
        runId: body.runId,
        strategyId: body.strategyId,
        votes: body.votes,
      });

      if (order.status === "REJECTED") {
        await persistOrder(order);
        return reply.status(422).send({ ok: false, order, reason: order.review.reason });
      }

      let command: BridgeCommand | null = null;
      if (order.status === "APPROVED") {
        command = pushCommand("PLACE_ORDER", order.id, {
          symbol: order.symbol,
          side: order.type,
          lot: order.lot,
          sl: order.sl,
          tp: order.tp,
          confidence: order.confidence,
          reason: order.reason,
          strategyId: order.strategyId || "default",
          votes: order.votes,
        });
        orderManager.markSent(order.id, command.id);
      }

      await persistOrder(orderManager.getOrder(order.id) || order);
      if (command) await persistCommand(command);
      return { ok: true, order, command };
    } catch (error: any) {
      req.log.error({ err: error }, "create order failed");
      return reply.status(500).send({ ok: false, error: error?.message || "create order failed" });
    }
  });

  app.post<{ Params: { id: string } }>("/order/:id/approve", async (req, reply) => {
    try {
      const order = await orderManager.approveOrder(req.params.id);
      let command: BridgeCommand | null = null;
      if (order.status === "APPROVED") {
        command = pushCommand("PLACE_ORDER", order.id, {
          symbol: order.symbol,
          side: order.type,
          lot: order.lot,
          sl: order.sl,
          tp: order.tp,
          confidence: order.confidence,
          reason: order.reason,
          strategyId: order.strategyId || "default",
          votes: order.votes,
        });
        orderManager.markSent(order.id, command.id);
      }
      await persistOrder(orderManager.getOrder(order.id) || order);
      if (command) await persistCommand(command);
      return { ok: true, order, command };
    } catch (error: any) {
      return reply.status(400).send({ ok: false, error: error?.message || "approve failed" });
    }
  });

  app.post<{ Params: { id: string }; Body: { reason?: string } }>("/order/:id/reject", async (req, reply) => {
    try {
      const order = orderManager.rejectOrder(req.params.id, req.body?.reason || "rejected by api");
      await persistOrder(order);
      return { ok: true, order };
    } catch (error: any) {
      return reply.status(400).send({ ok: false, error: error?.message || "reject failed" });
    }
  });

  app.post<{ Params: { id: string }; Body: { reason?: string } }>("/order/:id/cancel", async (req, reply) => {
    try {
      const order = orderManager.cancelOrder(req.params.id, req.body?.reason || "cancelled by api");
      const command = pushCommand("CANCEL_ORDER", order.id, {
        symbol: order.symbol,
        reason: order.closeReason,
      });
      await persistOrder(order);
      await persistCommand(command);
      return { ok: true, order };
    } catch (error: any) {
      return reply.status(400).send({ ok: false, error: error?.message || "cancel failed" });
    }
  });

  app.post<{ Params: { id: string }; Body: { price?: number; reason?: string } }>(
    "/order/:id/close",
    async (req, reply) => {
      try {
        const order = orderManager.closeOrder(req.params.id, req.body?.price, req.body?.reason || "manual close");
        const command = pushCommand("CLOSE_ORDER", order.id, {
          symbol: order.symbol,
          closePrice: order.closePrice,
          reason: order.closeReason,
        });
        await persistOrder(order);
        await persistCommand(command);
        return { ok: true, order };
      } catch (error: any) {
        return reply.status(400).send({ ok: false, error: error?.message || "close failed" });
      }
    },
  );

  app.post<{ Params: { id: string }; Body: { price?: number } }>("/order/:id/tp", async (req, reply) => {
    try {
      const order = orderManager.takeProfit(req.params.id, req.body?.price);
      const command = pushCommand("TAKE_PROFIT", order.id, {
        symbol: order.symbol,
        closePrice: order.closePrice,
      });
      await persistOrder(order);
      await persistCommand(command);
      return { ok: true, order };
    } catch (error: any) {
      return reply.status(400).send({ ok: false, error: error?.message || "take-profit failed" });
    }
  });

  app.post<{ Params: { id: string }; Body: { price?: number } }>("/order/:id/sl", async (req, reply) => {
    try {
      const order = orderManager.stopLoss(req.params.id, req.body?.price);
      const command = pushCommand("STOP_LOSS", order.id, {
        symbol: order.symbol,
        closePrice: order.closePrice,
      });
      await persistOrder(order);
      await persistCommand(command);
      return { ok: true, order };
    } catch (error: any) {
      return reply.status(400).send({ ok: false, error: error?.message || "stop-loss failed" });
    }
  });

  app.patch<{ Params: { id: string }; Body: { sl?: number; tp?: number } }>(
    "/order/:id/stops",
    async (req, reply) => {
      try {
        const order = orderManager.updateStops(req.params.id, {
          sl: req.body?.sl,
          tp: req.body?.tp,
        });
        const command = pushCommand("UPDATE_STOPS", order.id, {
          symbol: order.symbol,
          sl: order.sl,
          tp: order.tp,
        });
        await persistOrder(order);
        await persistCommand(command);
        return { ok: true, order };
      } catch (error: any) {
        return reply.status(400).send({ ok: false, error: error?.message || "update stops failed" });
      }
    },
  );

  app.get<{
    Querystring: {
      status?:
        | "PENDING"
        | "APPROVED"
        | "SENT"
        | "FILLED"
        | "CLOSED"
        | "CANCELLED"
        | "REJECTED"
        | "ALL";
    };
  }>("/orders", async (req) => {
    return {
      ok: true,
      orders: orderManager.listOrders(req.query?.status || "ALL"),
    };
  });

  app.get("/orders/monitor", async () => {
    const monitor = await orderManager.monitor();
    await Promise.all(orderManager.listOrders("ALL").map((order) => persistOrder(order)));
    return { ok: true, monitor };
  });

  app.get("/monitoring/oms", async () => {
    const monitor = await orderManager.monitor();
    await Promise.all(orderManager.listOrders("ALL").map((order) => persistOrder(order)));
    const pending = getPendingCommands().length;
    const acked = commands.length - pending;
    return {
      ok: true,
      monitor,
      commands: {
        total: commands.length,
        pending,
        acked,
        queueUsagePct: maxCommands > 0 ? Number(((commands.length / maxCommands) * 100).toFixed(2)) : 0,
        max: maxCommands,
      },
    };
  });



  app.get<{ Querystring: { activeOnly?: string } }>("/market/assets", async (req, reply) => {
    if (!marketData.isEnabled()) {
      return reply.status(400).send({ ok: false, error: "market data DB is disabled" });
    }

    const activeOnly = String(req.query?.activeOnly || "false") === "true";
    const assets = await marketData.listAssets(activeOnly);
    return { ok: true, assets };
  });

  app.post<{
    Body: {
      symbol?: string;
      category?: "metal" | "fx" | "index" | "crypto" | "other";
      name?: string;
      baseCurrency?: string;
      quoteCurrency?: string;
      active?: boolean;
      metadata?: Record<string, any>;
    };
  }>("/market/assets", async (req, reply) => {
    if (!marketData.isEnabled()) {
      return reply.status(400).send({ ok: false, error: "market data DB is disabled" });
    }

    const body = req.body || {};
    const symbol = String(body.symbol || "").trim().toUpperCase();
    if (!symbol || !body.category || !body.name) {
      return reply.status(400).send({ ok: false, error: "symbol, category, name are required" });
    }

    await marketData.upsertAsset({
      symbol,
      category: body.category,
      name: body.name,
      baseCurrency: body.baseCurrency,
      quoteCurrency: body.quoteCurrency,
      active: body.active !== false,
      metadata: body.metadata,
    });

    return { ok: true };
  });

  app.post<{ Body: { symbols?: string[] } }>("/market/ingest", async (req, reply) => {
    if (!marketData.isEnabled()) {
      return reply.status(400).send({ ok: false, error: "market data DB is disabled" });
    }

    const symbols = Array.isArray(req.body?.symbols) && req.body?.symbols?.length
      ? req.body.symbols.map((x) => String(x).trim().toUpperCase()).filter(Boolean)
      : MarketDataService.symbolsFromEnv();

    const result = await marketData.ingestMany(symbols);
    return {
      ok: result.every((x) => x.ok),
      symbols,
      result,
    };
  });

  app.get<{ Querystring: { symbol?: string; limit?: string } }>("/market/ticks", async (req, reply) => {
    if (!marketData.isEnabled()) {
      return reply.status(400).send({ ok: false, error: "market data DB is disabled" });
    }

    const symbol = String(req.query?.symbol || "XAUUSD").trim().toUpperCase();
    const limitRaw = Number(req.query?.limit || 200);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(5000, Math.floor(limitRaw))) : 200;
    const ticks = await marketData.queryLatestTicks(symbol, limit);
    return { ok: true, symbol, ticks };
  });

  app.get<{
    Querystring: {
      symbol?: string;
      timeframe?: string;
      from?: string;
      to?: string;
      limit?: string;
      source?: string;
    };
  }>("/market/candles", async (req, reply) => {
    if (!marketData.isEnabled()) {
      return reply.status(400).send({ ok: false, error: "market data DB is disabled" });
    }

    const symbol = String(req.query?.symbol || "XAUUSD").trim().toUpperCase();
    const timeframe = asMarketTimeframe(req.query?.timeframe);
    if (!timeframe) {
      return reply.status(400).send({ ok: false, error: "invalid timeframe. use M1|M5|M15|H1|H4|D1" });
    }

    const limitRaw = Number(req.query?.limit || 300);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(5000, Math.floor(limitRaw))) : 300;

    const candles = await marketData.queryCandles({
      symbol,
      timeframe,
      from: req.query?.from,
      to: req.query?.to,
      source: req.query?.source,
      limit,
    });

    return {
      ok: true,
      symbol,
      timeframe,
      candles,
    };
  });

  app.get("/config/db", async () => ({ ok: true, db: toSafeDbConfig(dbConfig) }));

  app.get<{ Querystring: { limit?: string; includeAcked?: string } }>("/commands", async (req) => {
    const limitRaw = Number(req.query?.limit || 50);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(500, Math.floor(limitRaw))) : 50;
    const includeAcked = String(req.query?.includeAcked || "false") === "true";
    const data = includeAcked ? commands : getPendingCommands();
    const firstPending = getPendingCommands()[0];
    return {
      ok: true,
      action: firstPending ? toLegacyAction(firstPending.type) : "NONE",
      id: firstPending?.id || null,
      type: firstPending?.type || null,
      symbol: firstPending?.payload?.symbol || null,
      side: firstPending?.payload?.side || null,
      strategyId: firstPending?.payload?.strategyId || null,
      lot: firstPending?.payload?.lot || null,
      sl: firstPending?.payload?.sl || null,
      tp: firstPending?.payload?.tp || null,
      commands: data.slice(0, limit),
    };
  });

  app.get<{ Querystring: { limit?: string; includeAcked?: string } }>("/commnds", async (req) => {
    const limitRaw = Number(req.query?.limit || 50);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(500, Math.floor(limitRaw))) : 50;
    const includeAcked = String(req.query?.includeAcked || "false") === "true";
    const data = includeAcked ? commands : getPendingCommands();
    const firstPending = getPendingCommands()[0];
    return {
      ok: true,
      action: firstPending ? toLegacyAction(firstPending.type) : "NONE",
      id: firstPending?.id || null,
      type: firstPending?.type || null,
      symbol: firstPending?.payload?.symbol || null,
      side: firstPending?.payload?.side || null,
      strategyId: firstPending?.payload?.strategyId || null,
      lot: firstPending?.payload?.lot || null,
      sl: firstPending?.payload?.sl || null,
      tp: firstPending?.payload?.tp || null,
      commands: data.slice(0, limit),
    };
  });

  app.post<{
    Body: {
      id?: string;
      status?: string;
      message?: string;
      fillPrice?: number;
      expectedPrice?: number;
      executedPrice?: number;
      spread?: number;
      slippage?: number;
    };
  }>("/execution", async (req) => {
    const executionId = req.body?.id || "";
    const status = req.body?.status || "UNKNOWN";
    const message = req.body?.message || "";

    const cmd = executionId ? commands.find((x) => x.id === executionId) : undefined;

    if (cmd) {
      cmd.status = "ACKED";
      cmd.ackedAt = new Date().toISOString();
      cmd.ackMeta = {
        bridgeId: "mt5-httpbridge-ea",
        result: status,
        message,
      };

      const normalized = String(status).toUpperCase();
      if (normalized === "FILLED") {
        const order = orderManager.markFilled(cmd.orderId, {
          brokerOrderId: cmd.id,
          fillPrice: req.body?.fillPrice,
          expectedPrice: req.body?.expectedPrice,
          executedPrice: req.body?.executedPrice,
          spread: req.body?.spread,
          slippage: req.body?.slippage,
        });
        await persistOrder(order);
      } else if (normalized === "CLOSED") {
        try {
          const order = orderManager.closeOrder(cmd.orderId, undefined, "closed by mt5 bridge");
          await persistOrder(order);
        } catch {
          // ignore if not in closable state
        }
      } else if (normalized === "FAILED" || normalized === "REJECTED") {
        try {
          const order = orderManager.markExecutionFailed(cmd.orderId, `bridge execution failed: ${message || status}`);
          await persistOrder(order);
        } catch {
          // ignore if already terminal
        }
      }
      await persistCommand(cmd);
    }

    return {
      ok: true,
      acked: !!cmd,
      commandId: cmd?.id || null,
      reason: cmd ? "matched_by_id" : "command_id_not_found",
    };
  });

  app.post<{ Params: { id: string }; Body: { bridgeId?: string; result?: string; message?: string } }>(
    "/commands/:id/ack",
    async (req, reply) => {
      const cmd = commands.find((x) => x.id === req.params.id);
      if (!cmd) {
        return reply.status(404).send({ ok: false, error: "command not found" });
      }

      cmd.status = "ACKED";
      cmd.ackedAt = new Date().toISOString();
      cmd.ackMeta = {
        bridgeId: req.body?.bridgeId || null,
        result: req.body?.result || "ok",
        message: req.body?.message || "",
      };
      await persistCommand(cmd);

      return { ok: true, command: cmd };
    },
  );

  app.get("/reliability/status", async () => {
    return {
      ok: true,
      breaker: orderManager.getCircuitBreakerState(),
    };
  });

  app.get<{ Querystring: { limit?: string } }>("/reliability/events", async (req) => {
    const limitRaw = Number(req.query?.limit || 200);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(2000, Math.floor(limitRaw))) : 200;
    return {
      ok: true,
      total: orderManager.getCircuitBreakerEvents(limit).length,
      items: orderManager.getCircuitBreakerEvents(limit),
    };
  });

  app.post<{ Body: { ttlMs?: number; reason?: string; mode?: "manual" | "auto" } }>(
    "/reliability/freeze",
    async (req) => {
      const mode = String(req.body?.mode || "manual").toLowerCase() === "auto" ? "auto" : "manual";
      const breaker = orderManager.pauseNewOrders(
        req.body?.ttlMs,
        req.body?.reason || (mode === "auto" ? "auto_freeze" : "manual_freeze"),
        mode,
      );
      emitStructured("reliability_freeze", {
        stage: "reliability",
        symbol: "XAUUSD",
        severity: mode === "auto" ? "warn" : "info",
        errorCode: mode === "auto" ? "RISK_GUARDRAIL_BLOCKED" : "NONE",
        actionTaken: `freeze_${mode}`,
        freezeMode: breaker?.freezeMode,
        freezeReason: breaker?.freezeReason,
        frozenAt: breaker?.frozenAt,
        expiresAt: breaker?.expiresAt,
      });
      return { ok: true, breaker };
    },
  );

  app.post<{ Body: { healthy: boolean; reason?: string } }>("/reliability/health", async (req, reply) => {
    if (typeof req.body?.healthy !== "boolean") {
      return reply.status(400).send({ ok: false, error: "healthy(boolean) is required" });
    }
    const breaker = orderManager.updateReliabilityHealth(req.body.healthy, req.body?.reason);
    emitStructured("reliability_health_updated", {
      stage: "reliability",
      symbol: "XAUUSD",
      severity: req.body.healthy ? "info" : "warn",
      errorCode: req.body.healthy ? "NONE" : "DATA_FEED_STALE",
      actionTaken: "update_health",
      health: breaker?.health,
    });
    return { ok: true, breaker };
  });

  app.post<{ Body: { reason?: string } }>("/reliability/unfreeze", async (req) => {
    const breaker = orderManager.resumeNewOrders(req.body?.reason || "manual_unfreeze");
    emitStructured("reliability_unfreeze", {
      stage: "reliability",
      symbol: "XAUUSD",
      severity: "info",
      errorCode: "NONE",
      actionTaken: "manual_unfreeze",
      freezeMode: breaker?.freezeMode,
      freezeReason: breaker?.freezeReason,
    });
    return { ok: true, breaker };
  });

  app.get<{ Querystring: { windowMinutes?: string; sendAlerts?: string } }>(
    "/reliability/dashboard",
    async (req) => {
      const winRaw = Number(req.query?.windowMinutes || 60);
      const windowMinutes = Number.isFinite(winRaw) ? Math.max(1, Math.min(1440, Math.floor(winRaw))) : 60;
      const panels = reliabilityDashboard.compute(windowMinutes);
      const alerts = reliabilityDashboard.evaluateAlerts(panels);
      const sendAlerts = String(req.query?.sendAlerts || "false") === "true";
      const notify = sendAlerts ? await reliabilityDashboard.notifyAlerts(alerts) : undefined;

      return {
        ok: true,
        panels,
        alerts,
        thresholds: reliabilityDashboard.getThresholds(),
        notify,
      };
    },
  );

  app.post<{ Body: { windowMinutes?: number } }>("/reliability/alerts/test", async (req) => {
    const windowMinutes = Number.isFinite(Number(req.body?.windowMinutes))
      ? Math.max(1, Math.min(1440, Math.floor(Number(req.body?.windowMinutes))))
      : 60;
    const panels = reliabilityDashboard.compute(windowMinutes);
    const alerts = reliabilityDashboard.evaluateAlerts(panels);
    const notify = await reliabilityDashboard.notifyAlerts(alerts);
    return {
      ok: true,
      alerts,
      notify,
    };
  });

  app.get<{
    Querystring: {
      limit?: string;
      runId?: string;
      stage?: string;
      symbol?: string;
      severity?: string;
      errorCode?: string;
      event?: string;
    };
  }>("/dashboard/logs", async (req) => {
    const limitRaw = Number(req.query?.limit || 200);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(2000, Math.floor(limitRaw))) : 200;

    const result = logMonitor.query({
      limit,
      runId: req.query?.runId,
      stage: req.query?.stage,
      symbol: req.query?.symbol,
      severity: req.query?.severity,
      errorCode: req.query?.errorCode,
      event: req.query?.event,
    });

    return { ok: true, ...result };
  });

  app.post<{ Body: Record<string, any> }>("/logs/ingest", async (req, reply) => {
    if (!req.body || typeof req.body !== "object") {
      return reply.status(400).send({ ok: false, error: "body is required" });
    }

    const line = buildStructuredLog(String(req.body.event || "external_log"), req.body, {
      stage: String(req.body.stage || "external"),
      symbol: String(req.body.symbol || "XAUUSD"),
    });

    logMonitor.push(line);
    return { ok: true };
  });

  app.get<{
    Querystring: {
      range?: string;
      symbol?: string;
      minConfidence?: string;
      maxConfidence?: string;
      onlyClosed?: string;
      limit?: string;
    };
  }>("/dashboard/backtest", async (req, reply) => {
    const parsed = parseBacktestQuery(req.query as any);
    if (!parsed) {
      return reply.status(400).send({ ok: false, error: "invalid range, use day|week|month" });
    }

    const oneDayMs = 24 * 60 * 60 * 1000;
    const rangeMs = parsed.range === "month" ? oneDayMs * 30 : parsed.range === "week" ? oneDayMs * 7 : oneDayMs;
    const since = Date.now() - rangeMs;

    const orders = orderManager
      .listOrders("ALL")
      .filter((o) => Date.parse(o.openedAt) >= since)
      .filter((o) => String(o.symbol || "").toUpperCase() === parsed.symbol)
      .filter((o) => Number(o.confidence || 0) >= parsed.minConfidence)
      .filter((o) => Number(o.confidence || 0) <= parsed.maxConfidence)
      .filter((o) => (parsed.onlyClosed ? o.status === "CLOSED" : true))
      .slice(0, parsed.limit);

    const summary = analytics.buildBacktestSummary(orders as any);
    emitStructured("dashboard_backtest_query", {
      stage: "dashboard",
      symbol: parsed.symbol,
      actionTaken: "query_backtest",
      latencyMs: null,
      severity: "info",
      errorCode: "NONE",
    });

    return {
      ok: true,
      query: parsed,
      sampleSize: orders.length,
      summary,
    };
  });

  app.get<{
    Querystring: {
      range?: string;
      variantA?: string;
      variantB?: string;
      minConfidence?: string;
      limit?: string;
    };
  }>("/dashboard/ab-test", async (req, reply) => {
    const parsed = parseAbTestQuery(req.query as any);
    if (!parsed) {
      return reply.status(400).send({ ok: false, error: "invalid range, use day|week|month" });
    }

    const oneDayMs = 24 * 60 * 60 * 1000;
    const rangeMs = parsed.range === "month" ? oneDayMs * 30 : parsed.range === "week" ? oneDayMs * 7 : oneDayMs;
    const since = Date.now() - rangeMs;

    const base = orderManager
      .listOrders("ALL")
      .filter((o) => Date.parse(o.openedAt) >= since)
      .filter((o) => Number(o.confidence || 0) >= parsed.minConfidence)
      .slice(0, parsed.limit);

    const filterVariant = (variant: string) =>
      base.filter((o) => {
        const side = String(o.type || "").toUpperCase();
        const reason = String(o.reason || "").toUpperCase();
        return side === variant || reason.includes(variant);
      });

    const ordersA = filterVariant(parsed.variantA);
    const ordersB = filterVariant(parsed.variantB);

    const result = analytics.compareVariants(ordersA as any, ordersB as any);
    emitStructured("dashboard_ab_test_query", {
      stage: "dashboard",
      symbol: "XAUUSD",
      actionTaken: "query_ab_test",
      latencyMs: null,
      severity: "info",
      errorCode: "NONE",
    });

    return {
      ok: true,
      query: parsed,
      sampleSize: {
        variantA: ordersA.length,
        variantB: ordersB.length,
      },
      result,
    };
  });

  registerStrategyDashboardRoutes({
    app,
    orderManager,
    strategyRepository,
    guardrail,
  });

  return app;
}

if (require.main === module) {
  const app = buildOrderServer();
  const port = Number(process.env.ORDER_SERVER_PORT || 3000);
  app.listen({ port, host: "0.0.0.0" }).then(() => {
    app.log.info({ event: "db_config_loaded", db: toSafeDbConfig(postgresConfigFromEnv()) });
    app.log.info(`order server listening on ${port}`);
  });
}
