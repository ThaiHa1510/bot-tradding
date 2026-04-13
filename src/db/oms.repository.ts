import fs from "node:fs";
import path from "node:path";
import { ManagedOrder } from "../services/order-manager.service";
import { PostgresConfig } from "../config/postgres.config";

type OmsCommandRecord = {
  id: string;
  orderId: string;
  type: string;
  payload: Record<string, any>;
  status: "PENDING" | "ACKED";
  createdAt: string;
  ackedAt?: string;
  ackMeta?: Record<string, any>;
};

export type DashboardRange = "day" | "week" | "month";

export type DashboardOrderRow = {
  id: string;
  runId?: string;
  strategyId?: string;
  symbol: string;
  type: "BUY" | "SELL";
  lot: number;
  entryPrice: number;
  sl?: number;
  tp?: number;
  confidence: number;
  status: string;
  openedAt: string;
  updatedAt: string;
  closedAt?: string;
  closePrice?: number;
  closeReason?: string;
  realizedPnl: number;
  unrealizedPnl: number;
};

export type DashboardSummary = {
  totalOrders: number;
  openOrders: number;
  closedOrders: number;
  cancelledOrders: number;
  rejectedOrders: number;
  wins: number;
  losses: number;
  winRate: number;
  realizedPnl: number;
  unrealizedPnl: number;
  totalPnl: number;
  exposureLots: number;
  buyOpenOrders: number;
  sellOpenOrders: number;
  avgWin: number;
  avgLoss: number;
  profitFactor: number;
};

export class OmsRepository {
  private readonly enabled: boolean;
  private client: any;
  private initialized = false;
  private unavailableReason = "";

  constructor(private readonly config: PostgresConfig) {
    this.enabled = !!config.enabled;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  private setUnavailableReason(reason: string): void {
    this.unavailableReason = reason;
  }

  private getUnavailableReason(): string {
    return this.unavailableReason || "unknown reason";
  }

  private toNum(v: any): number {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }

  private mapOrderRow(row: any): DashboardOrderRow {
    return {
      id: String(row.id),
      runId: row.run_id || undefined,
      strategyId: row.strategy_id || undefined,
      symbol: String(row.symbol),
      type: row.side === "SELL" ? "SELL" : "BUY",
      lot: this.toNum(row.lot),
      entryPrice: this.toNum(row.entry_price),
      sl: row.sl == null ? undefined : this.toNum(row.sl),
      tp: row.tp == null ? undefined : this.toNum(row.tp),
      confidence: this.toNum(row.confidence),
      status: String(row.status),
      openedAt: String(row.opened_at),
      updatedAt: String(row.updated_at),
      closedAt: row.closed_at || undefined,
      closePrice: row.close_price == null ? undefined : this.toNum(row.close_price),
      closeReason: row.close_reason || undefined,
      realizedPnl: this.toNum(row.realized_pnl),
      unrealizedPnl: this.toNum(row.unrealized_pnl),
    };
  }

  private computeSummary(orders: DashboardOrderRow[]): DashboardSummary {
    const open = orders.filter((x) => x.status === "FILLED");
    const closed = orders.filter((x) => x.status === "CLOSED");
    const wins = closed.filter((x) => x.realizedPnl > 0).length;
    const losses = closed.filter((x) => x.realizedPnl < 0).length;
    const realizedPnl = closed.reduce((s, x) => s + x.realizedPnl, 0);
    const unrealizedPnl = open.reduce((s, x) => s + x.unrealizedPnl, 0);
    const grossProfit = closed.reduce((s, x) => s + Math.max(0, x.realizedPnl), 0);
    const grossLossAbs = closed.reduce((s, x) => s + Math.max(0, -x.realizedPnl), 0);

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
      exposureLots: Number(open.reduce((s, x) => s + x.lot, 0).toFixed(4)),
      buyOpenOrders: open.filter((x) => x.type === "BUY").length,
      sellOpenOrders: open.filter((x) => x.type === "SELL").length,
      avgWin: wins > 0 ? Number((grossProfit / wins).toFixed(4)) : 0,
      avgLoss: losses > 0 ? Number((grossLossAbs / losses).toFixed(4)) : 0,
      profitFactor: grossLossAbs > 0 ? Number((grossProfit / grossLossAbs).toFixed(4)) : Number(grossProfit.toFixed(4)),
    };
  }

  private sinceByRange(range: DashboardRange): string {
    const now = Date.now();
    const oneDay = 24 * 60 * 60 * 1000;
    const ms = range === "month" ? 30 * oneDay : range === "week" ? 7 * oneDay : oneDay;
    return new Date(now - ms).toISOString();
  }

  private async getClient(): Promise<any | null> {
    if (!this.enabled) {
      this.setUnavailableReason("DB is disabled (DB_ENABLED=false)");
      return null;
    }

    if (this.client) return this.client;

    let PgClient: any;
    try {
      ({ Client: PgClient } = require("pg"));
    } catch (error: any) {
      this.setUnavailableReason(`package 'pg' is missing: ${error?.message || ""}`.trim());
      return null;
    }

    const dbUrl = (this.config.databaseUrl || "").trim();

    this.client = dbUrl
      ? new PgClient({
          connectionString: dbUrl,
          ssl: this.config.ssl ? { rejectUnauthorized: false } : undefined,
        })
      : new PgClient({
          host: this.config.host,
          port: this.config.port,
          user: this.config.user,
          password: this.config.password,
          database: this.config.database,
          ssl: this.config.ssl ? { rejectUnauthorized: false } : undefined,
        });

    try {
      await this.client.connect();
      this.unavailableReason = "";
      return this.client;
    } catch (error: any) {
      this.setUnavailableReason(`postgres connect failed: ${error?.message || "unknown"}`);
      this.client = null;
      return null;
    }
  }

  async initSchema(): Promise<void> {
    if (!this.enabled || this.initialized) return;
    const client = await this.getClient();
    if (!client) {
      throw new Error(`DB client unavailable while init schema: ${this.getUnavailableReason()}`);
    }

    const schemaPath = path.resolve(process.cwd(), "db/schema.sql");
    const sql = fs.readFileSync(schemaPath, "utf8");
    await client.query(sql);
    this.initialized = true;
  }

  async queryDashboard(range: DashboardRange, status: string = "ALL", limit: number = 300) {
    if (!this.enabled) {
      throw new Error("queryDashboard requires DB_ENABLED=true");
    }

    await this.initSchema();
    const client = await this.getClient();
    if (!client) {
      throw new Error(`DB client unavailable while dashboard query: ${this.getUnavailableReason()}`);
    }

    const since = this.sinceByRange(range);
    const statusUpper = String(status || "ALL").toUpperCase();
    const safeLimit = Math.max(1, Math.min(1000, Math.floor(Number(limit) || 300)));

    const rowsRes = await client.query(
      `
      SELECT *
      FROM oms_orders
      WHERE opened_at >= $1::timestamptz
        AND ($2 = 'ALL' OR status = $2)
      ORDER BY opened_at DESC
      LIMIT $3
      `,
      [since, statusUpper, safeLimit],
    );

    const orders = (rowsRes.rows || []).map((r: any) => this.mapOrderRow(r));
    return {
      orders,
      summary: this.computeSummary(orders),
    };
  }

  async close(): Promise<void> {
    if (!this.client) return;
    try {
      await this.client.end();
    } catch {
      // no-op
    } finally {
      this.client = null;
      this.initialized = false;
    }
  }

  async saveOrder(order: ManagedOrder): Promise<void> {
    if (!this.enabled) return;
    await this.initSchema();
    const client = await this.getClient();
    if (!client) {
      throw new Error(`DB client unavailable while saving order: ${this.getUnavailableReason()}`);
    }

    await client.query(
      `
      INSERT INTO oms_orders (
        id, run_id, strategy_id, symbol, side, lot, entry_price, sl, tp, confidence, reason, status,
        review_mode, review_required, review_approved, review_reason,
        broker_order_id, command_id, close_price, close_reason,
        realized_pnl, unrealized_pnl, opened_at, updated_at, closed_at
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,
        $13,$14,$15,$16,
        $17,$18,$19,$20,
        $21,$22,$23,$24,$25
      )
      ON CONFLICT(id) DO UPDATE SET
        run_id = EXCLUDED.run_id,
        strategy_id = EXCLUDED.strategy_id,
        symbol = EXCLUDED.symbol,
        side = EXCLUDED.side,
        lot = EXCLUDED.lot,
        entry_price = EXCLUDED.entry_price,
        sl = EXCLUDED.sl,
        tp = EXCLUDED.tp,
        confidence = EXCLUDED.confidence,
        reason = EXCLUDED.reason,
        status = EXCLUDED.status,
        review_mode = EXCLUDED.review_mode,
        review_required = EXCLUDED.review_required,
        review_approved = EXCLUDED.review_approved,
        review_reason = EXCLUDED.review_reason,
        broker_order_id = EXCLUDED.broker_order_id,
        command_id = EXCLUDED.command_id,
        close_price = EXCLUDED.close_price,
        close_reason = EXCLUDED.close_reason,
        realized_pnl = EXCLUDED.realized_pnl,
        unrealized_pnl = EXCLUDED.unrealized_pnl,
        opened_at = EXCLUDED.opened_at,
        updated_at = EXCLUDED.updated_at,
        closed_at = EXCLUDED.closed_at
      `,
      [
        order.id,
        order.runId || null,
        order.strategyId || "default",
        order.symbol,
        order.type,
        order.lot,
        order.entryPrice || null,
        order.sl ?? null,
        order.tp ?? null,
        order.confidence,
        order.reason,
        order.status,
        order.review.mode,
        order.review.required,
        order.review.approved,
        order.review.reason,
        order.brokerOrder?.id || null,
        order.commandId || null,
        order.closePrice ?? null,
        order.closeReason ?? null,
        order.realizedPnl ?? null,
        order.unrealizedPnl ?? null,
        order.openedAt,
        order.updatedAt,
        order.closedAt ?? null,
      ],
    );

    await client.query("DELETE FROM oms_order_events WHERE order_id = $1", [order.id]);
    for (const evt of order.events) {
      await client.query(
        `
        INSERT INTO oms_order_events (order_id, from_status, to_status, reason, payload, created_at)
        VALUES ($1,$2,$3,$4,$5,$6)
        `,
        [order.id, evt.from, evt.to, evt.reason, null, evt.at],
      );
    }
  }

  async saveCommand(cmd: OmsCommandRecord): Promise<void> {
    if (!this.enabled) return;
    await this.initSchema();
    const client = await this.getClient();
    if (!client) {
      throw new Error(`DB client unavailable while saving command: ${this.getUnavailableReason()}`);
    }

    await client.query(
      `
      INSERT INTO oms_commands (id, order_id, type, payload, status, ack_meta, created_at, acked_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT(id) DO UPDATE SET
        order_id = EXCLUDED.order_id,
        type = EXCLUDED.type,
        payload = EXCLUDED.payload,
        status = EXCLUDED.status,
        ack_meta = EXCLUDED.ack_meta,
        created_at = EXCLUDED.created_at,
        acked_at = EXCLUDED.acked_at
      `,
      [
        cmd.id,
        cmd.orderId,
        cmd.type,
        JSON.stringify(cmd.payload || {}),
        cmd.status,
        cmd.ackMeta ? JSON.stringify(cmd.ackMeta) : null,
        cmd.createdAt,
        cmd.ackedAt || null,
      ],
    );
  }
}
