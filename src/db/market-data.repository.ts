import fs from "node:fs";
import path from "node:path";
import { PostgresConfig } from "../config/postgres.config";

export type MarketCategory = "metal" | "fx" | "index" | "crypto" | "other";
export type MarketTimeframe = "M1" | "M5" | "M15" | "H1" | "H4" | "D1";

export type MarketAssetRecord = {
  symbol: string;
  category: MarketCategory;
  name: string;
  baseCurrency?: string;
  quoteCurrency?: string;
  active: boolean;
  metadata?: Record<string, any>;
  createdAt?: string;
  updatedAt?: string;
};

export type MarketTickRecord = {
  symbol: string;
  ts: string;
  price: number;
  source: string;
  pointType: "snapshot" | "intraday";
  metadata?: Record<string, any>;
};

export type MarketCandle = {
  bucketTs: string;
  symbol: string;
  open: number;
  high: number;
  low: number;
  close: number;
  avg: number;
  sampleCount: number;
};

const TIMEFRAME_SECONDS: Record<MarketTimeframe, number> = {
  M1: 60,
  M5: 300,
  M15: 900,
  H1: 3600,
  H4: 14400,
  D1: 86400,
};

function toNum(v: any): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export class MarketDataRepository {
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
      // noop
    } finally {
      this.client = null;
      this.initialized = false;
    }
  }

  async upsertAsset(input: MarketAssetRecord): Promise<void> {
    if (!this.enabled) return;
    await this.initSchema();
    const client = await this.getClient();
    if (!client) {
      throw new Error(`DB client unavailable while upsert asset: ${this.getUnavailableReason()}`);
    }

    await client.query(
      `
      INSERT INTO market_assets (
        symbol, category, name, base_currency, quote_currency, active, metadata, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,now())
      ON CONFLICT(symbol) DO UPDATE SET
        category = EXCLUDED.category,
        name = EXCLUDED.name,
        base_currency = EXCLUDED.base_currency,
        quote_currency = EXCLUDED.quote_currency,
        active = EXCLUDED.active,
        metadata = EXCLUDED.metadata,
        updated_at = now()
      `,
      [
        input.symbol,
        input.category,
        input.name,
        input.baseCurrency || null,
        input.quoteCurrency || null,
        input.active,
        input.metadata ? JSON.stringify(input.metadata) : null,
      ],
    );
  }

  async listAssets(activeOnly: boolean = false): Promise<MarketAssetRecord[]> {
    if (!this.enabled) return [];
    await this.initSchema();
    const client = await this.getClient();
    if (!client) {
      throw new Error(`DB client unavailable while list assets: ${this.getUnavailableReason()}`);
    }

    const res = await client.query(
      `
      SELECT symbol, category, name, base_currency, quote_currency, active, metadata, created_at, updated_at
      FROM market_assets
      WHERE ($1 = false OR active = true)
      ORDER BY symbol ASC
      `,
      [activeOnly],
    );

    return (res.rows || []).map((r: any) => ({
      symbol: String(r.symbol),
      category: r.category,
      name: String(r.name),
      baseCurrency: r.base_currency || undefined,
      quoteCurrency: r.quote_currency || undefined,
      active: !!r.active,
      metadata: r.metadata || undefined,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  async insertTicks(rows: MarketTickRecord[]): Promise<number> {
    if (!this.enabled || !rows.length) return 0;
    await this.initSchema();
    const client = await this.getClient();
    if (!client) {
      throw new Error(`DB client unavailable while insert ticks: ${this.getUnavailableReason()}`);
    }

    let inserted = 0;
    for (const row of rows) {
      const r = await client.query(
        `
        INSERT INTO market_ticks (symbol, ts, price, source, point_type, metadata)
        VALUES ($1,$2::timestamptz,$3,$4,$5,$6)
        ON CONFLICT(symbol, ts, source, point_type) DO NOTHING
        `,
        [
          row.symbol,
          row.ts,
          row.price,
          row.source,
          row.pointType,
          row.metadata ? JSON.stringify(row.metadata) : null,
        ],
      );
      inserted += Number(r.rowCount || 0);
    }

    return inserted;
  }

  async queryCandles(input: {
    symbol: string;
    timeframe: MarketTimeframe;
    from?: string;
    to?: string;
    limit?: number;
    source?: string;
  }): Promise<MarketCandle[]> {
    if (!this.enabled) return [];
    await this.initSchema();
    const client = await this.getClient();
    if (!client) {
      throw new Error(`DB client unavailable while query candles: ${this.getUnavailableReason()}`);
    }

    const bucketSec = TIMEFRAME_SECONDS[input.timeframe] || 60;
    const limit = Math.max(1, Math.min(5000, Math.floor(Number(input.limit || 300))));
    const from = input.from || new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const to = input.to || new Date().toISOString();
    const source = input.source || null;

    const res = await client.query(
      `
      WITH filtered AS (
        SELECT symbol, ts, price, source
        FROM market_ticks
        WHERE symbol = $1
          AND ts >= $2::timestamptz
          AND ts <= $3::timestamptz
          AND ($4::text IS NULL OR source = $4::text)
      ),
      bucketed AS (
        SELECT
          symbol,
          to_timestamp(floor(extract(epoch from ts) / $5) * $5) AS bucket_ts,
          ts,
          price
        FROM filtered
      ),
      agg AS (
        SELECT
          symbol,
          bucket_ts,
          avg(price) AS avg_price,
          max(price) AS high_price,
          min(price) AS low_price,
          count(*) AS sample_count
        FROM bucketed
        GROUP BY symbol, bucket_ts
      ),
      oc AS (
        SELECT
          b.symbol,
          b.bucket_ts,
          (
            SELECT price FROM bucketed bx
            WHERE bx.symbol = b.symbol AND bx.bucket_ts = b.bucket_ts
            ORDER BY bx.ts ASC
            LIMIT 1
          ) AS open_price,
          (
            SELECT price FROM bucketed bx
            WHERE bx.symbol = b.symbol AND bx.bucket_ts = b.bucket_ts
            ORDER BY bx.ts DESC
            LIMIT 1
          ) AS close_price
        FROM (SELECT DISTINCT symbol, bucket_ts FROM bucketed) b
      )
      SELECT
        a.symbol,
        a.bucket_ts,
        oc.open_price,
        a.high_price,
        a.low_price,
        oc.close_price,
        a.avg_price,
        a.sample_count
      FROM agg a
      JOIN oc ON oc.symbol = a.symbol AND oc.bucket_ts = a.bucket_ts
      ORDER BY a.bucket_ts DESC
      LIMIT $6
      `,
      [input.symbol, from, to, source, bucketSec, limit],
    );

    return (res.rows || []).map((r: any) => ({
      bucketTs: new Date(r.bucket_ts).toISOString(),
      symbol: String(r.symbol),
      open: toNum(r.open_price),
      high: toNum(r.high_price),
      low: toNum(r.low_price),
      close: toNum(r.close_price),
      avg: toNum(r.avg_price),
      sampleCount: Number(r.sample_count || 0),
    }));
  }

  async queryLatestTicks(symbol: string, limit: number = 200): Promise<MarketTickRecord[]> {
    if (!this.enabled) return [];
    await this.initSchema();
    const client = await this.getClient();
    if (!client) {
      throw new Error(`DB client unavailable while query latest ticks: ${this.getUnavailableReason()}`);
    }

    const safeLimit = Math.max(1, Math.min(5000, Math.floor(Number(limit || 200))));
    const res = await client.query(
      `
      SELECT symbol, ts, price, source, point_type, metadata
      FROM market_ticks
      WHERE symbol = $1
      ORDER BY ts DESC
      LIMIT $2
      `,
      [symbol, safeLimit],
    );

    return (res.rows || []).map((r: any) => ({
      symbol: String(r.symbol),
      ts: new Date(r.ts).toISOString(),
      price: toNum(r.price),
      source: String(r.source),
      pointType: r.point_type,
      metadata: r.metadata || undefined,
    }));
  }
}
