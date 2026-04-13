import fs from "node:fs";
import path from "node:path";
import { PostgresConfig } from "../config/postgres.config";

export type DashboardRange = "day" | "week" | "month";

export type StrategyGuardrailConfigInput = {
  strategyId: string;
  strategyName?: string;
  policyName: string;
  policyConfig?: Record<string, any>;
  isActive?: boolean;
  notes?: string;
};

export type StrategyGuardrailRow = {
  strategyId: string;
  strategyName: string;
  policyName: string;
  policyConfig: Record<string, any>;
  isActive: boolean;
  notes?: string;
  createdAt: string;
  updatedAt: string;
};

export type StrategyStatsRow = {
  strategyId: string;
  totalOrders: number;
  closedOrders: number;
  rejectedOrders: number;
  wins: number;
  losses: number;
  realizedPnl: number;
  unrealizedPnl: number;
  totalPnl: number;
  winRate: number;
  avgWin: number;
  avgLoss: number;
  profitFactor: number;
};

function toNum(v: any): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function round(v: number): number {
  return Number(v.toFixed(4));
}

export class StrategyRepository {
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

  async listStrategyConfigs(): Promise<StrategyGuardrailRow[]> {
    if (!this.enabled) return [];
    await this.initSchema();
    const client = await this.getClient();
    if (!client) {
      throw new Error(`DB client unavailable while listing strategy configs: ${this.getUnavailableReason()}`);
    }

    const res = await client.query(
      `
      SELECT strategy_id, strategy_name, policy_name, policy_config, is_active, notes, created_at, updated_at
      FROM strategy_guardrail_configs
      ORDER BY strategy_id ASC
      `,
    );

    return (res.rows || []).map((row: any) => ({
      strategyId: String(row.strategy_id),
      strategyName: String(row.strategy_name || row.strategy_id),
      policyName: String(row.policy_name || "default"),
      policyConfig: row.policy_config && typeof row.policy_config === "object" ? row.policy_config : {},
      isActive: !!row.is_active,
      notes: row.notes || undefined,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));
  }

  async upsertStrategyConfig(input: StrategyGuardrailConfigInput): Promise<StrategyGuardrailRow> {
    if (!this.enabled) {
      throw new Error("upsertStrategyConfig requires DB_ENABLED=true");
    }
    await this.initSchema();
    const client = await this.getClient();
    if (!client) {
      throw new Error(`DB client unavailable while upsert strategy config: ${this.getUnavailableReason()}`);
    }

    const strategyId = String(input.strategyId || "").trim();
    if (!strategyId) throw new Error("strategyId is required");

    const policyName = String(input.policyName || "default").trim() || "default";
    const strategyName = String(input.strategyName || strategyId).trim() || strategyId;

    const res = await client.query(
      `
      INSERT INTO strategy_guardrail_configs (
        strategy_id, strategy_name, policy_name, policy_config, is_active, notes, created_at, updated_at
      ) VALUES ($1,$2,$3,$4::jsonb,$5,$6,now(),now())
      ON CONFLICT(strategy_id) DO UPDATE SET
        strategy_name = EXCLUDED.strategy_name,
        policy_name = EXCLUDED.policy_name,
        policy_config = EXCLUDED.policy_config,
        is_active = EXCLUDED.is_active,
        notes = EXCLUDED.notes,
        updated_at = now()
      RETURNING strategy_id, strategy_name, policy_name, policy_config, is_active, notes, created_at, updated_at
      `,
      [
        strategyId,
        strategyName,
        policyName,
        JSON.stringify(input.policyConfig || {}),
        input.isActive !== false,
        input.notes || null,
      ],
    );

    const row = res.rows?.[0];
    return {
      strategyId: String(row.strategy_id),
      strategyName: String(row.strategy_name || row.strategy_id),
      policyName: String(row.policy_name || "default"),
      policyConfig: row.policy_config && typeof row.policy_config === "object" ? row.policy_config : {},
      isActive: !!row.is_active,
      notes: row.notes || undefined,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  async deactivateStrategy(strategyId: string): Promise<void> {
    if (!this.enabled) return;
    await this.initSchema();
    const client = await this.getClient();
    if (!client) {
      throw new Error(`DB client unavailable while deactivating strategy: ${this.getUnavailableReason()}`);
    }

    await client.query(
      `UPDATE strategy_guardrail_configs SET is_active = false, updated_at = now() WHERE strategy_id = $1`,
      [strategyId],
    );
  }

  async getGuardrailRuntimeConfig(): Promise<{
    defaultPolicyName: string;
    strategyPolicyMap: Record<string, string>;
    policyOverrides: Record<string, Record<string, any>>;
  }> {
    const rows = await this.listStrategyConfigs();
    const active = rows.filter((x) => x.isActive);
    const strategyPolicyMap: Record<string, string> = {};
    const policyOverrides: Record<string, Record<string, any>> = {};

    for (const row of active) {
      strategyPolicyMap[row.strategyId] = row.policyName;
      if (!policyOverrides[row.policyName]) {
        policyOverrides[row.policyName] = row.policyConfig || {};
      }
    }

    return {
      defaultPolicyName: "default",
      strategyPolicyMap,
      policyOverrides,
    };
  }

  private sinceByRange(range: DashboardRange): string {
    const now = Date.now();
    const oneDay = 24 * 60 * 60 * 1000;
    const ms = range === "month" ? 30 * oneDay : range === "week" ? 7 * oneDay : oneDay;
    return new Date(now - ms).toISOString();
  }

  async queryStrategyStats(range: DashboardRange): Promise<StrategyStatsRow[]> {
    if (!this.enabled) {
      throw new Error("queryStrategyStats requires DB_ENABLED=true");
    }
    await this.initSchema();
    const client = await this.getClient();
    if (!client) {
      throw new Error(`DB client unavailable while querying strategy stats: ${this.getUnavailableReason()}`);
    }

    const since = this.sinceByRange(range);
    const res = await client.query(
      `
      WITH base AS (
        SELECT
          COALESCE(strategy_id, 'default') AS strategy_id,
          status,
          COALESCE(realized_pnl, 0) AS realized_pnl,
          COALESCE(unrealized_pnl, 0) AS unrealized_pnl
        FROM oms_orders
        WHERE opened_at >= $1::timestamptz
      )
      SELECT
        strategy_id,
        COUNT(*)::int AS total_orders,
        COUNT(*) FILTER (WHERE status = 'CLOSED')::int AS closed_orders,
        COUNT(*) FILTER (WHERE status = 'REJECTED')::int AS rejected_orders,
        COUNT(*) FILTER (WHERE status = 'CLOSED' AND realized_pnl > 0)::int AS wins,
        COUNT(*) FILTER (WHERE status = 'CLOSED' AND realized_pnl < 0)::int AS losses,
        SUM(CASE WHEN status = 'CLOSED' THEN realized_pnl ELSE 0 END)::numeric AS realized_pnl,
        SUM(CASE WHEN status = 'FILLED' THEN unrealized_pnl ELSE 0 END)::numeric AS unrealized_pnl,
        SUM(CASE WHEN status = 'CLOSED' THEN realized_pnl ELSE 0 END + CASE WHEN status = 'FILLED' THEN unrealized_pnl ELSE 0 END)::numeric AS total_pnl,
        SUM(CASE WHEN status = 'CLOSED' AND realized_pnl > 0 THEN realized_pnl ELSE 0 END)::numeric AS gross_profit,
        SUM(CASE WHEN status = 'CLOSED' AND realized_pnl < 0 THEN -realized_pnl ELSE 0 END)::numeric AS gross_loss_abs
      FROM base
      GROUP BY strategy_id
      ORDER BY strategy_id ASC
      `,
      [since],
    );

    return (res.rows || []).map((row: any) => {
      const closedOrders = toNum(row.closed_orders);
      const wins = toNum(row.wins);
      const losses = toNum(row.losses);
      const grossProfit = toNum(row.gross_profit);
      const grossLossAbs = toNum(row.gross_loss_abs);
      const avgWin = wins > 0 ? grossProfit / wins : 0;
      const avgLoss = losses > 0 ? grossLossAbs / losses : 0;
      return {
        strategyId: String(row.strategy_id || "default"),
        totalOrders: toNum(row.total_orders),
        closedOrders,
        rejectedOrders: toNum(row.rejected_orders),
        wins,
        losses,
        realizedPnl: round(toNum(row.realized_pnl)),
        unrealizedPnl: round(toNum(row.unrealized_pnl)),
        totalPnl: round(toNum(row.total_pnl)),
        winRate: closedOrders > 0 ? round(wins / closedOrders) : 0,
        avgWin: round(avgWin),
        avgLoss: round(avgLoss),
        profitFactor: grossLossAbs > 0 ? round(grossProfit / grossLossAbs) : round(grossProfit),
      };
    });
  }

  async queryStrategyPnlSeries(range: DashboardRange): Promise<Array<{ day: string; strategyId: string; realizedPnl: number }>> {
    if (!this.enabled) {
      throw new Error("queryStrategyPnlSeries requires DB_ENABLED=true");
    }
    await this.initSchema();
    const client = await this.getClient();
    if (!client) {
      throw new Error(`DB client unavailable while querying strategy pnl series: ${this.getUnavailableReason()}`);
    }

    const since = this.sinceByRange(range);
    const res = await client.query(
      `
      SELECT
        date_trunc('day', opened_at)::date::text AS day,
        COALESCE(strategy_id, 'default') AS strategy_id,
        SUM(CASE WHEN status = 'CLOSED' THEN COALESCE(realized_pnl,0) ELSE 0 END)::numeric AS realized_pnl
      FROM oms_orders
      WHERE opened_at >= $1::timestamptz
      GROUP BY 1,2
      ORDER BY 1 ASC, 2 ASC
      `,
      [since],
    );

    return (res.rows || []).map((row: any) => ({
      day: String(row.day),
      strategyId: String(row.strategy_id || "default"),
      realizedPnl: round(toNum(row.realized_pnl)),
    }));
  }
}
