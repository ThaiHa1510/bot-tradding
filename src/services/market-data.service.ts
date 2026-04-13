import { postgresConfigFromEnv } from "../config/postgres.config";
import {
  MarketAssetRecord,
  MarketDataRepository,
  MarketTickRecord,
  MarketTimeframe,
} from "../db/market-data.repository";
import { MarketService } from "./market.service";

type SupportedAsset = "XAUUSD" | "USDJPY" | "DXY" | "SP500" | "US10Y";

const YAHOO_SYMBOL_MAP: Record<Exclude<SupportedAsset, "XAUUSD">, string> = {
  USDJPY: "JPY=X",
  DXY: "DX-Y.NYB",
  SP500: "^GSPC",
  US10Y: "^TNX",
};

const DEFAULT_ASSETS: Record<SupportedAsset, MarketAssetRecord> = {
  XAUUSD: {
    symbol: "XAUUSD",
    category: "metal",
    name: "Gold vs US Dollar",
    baseCurrency: "XAU",
    quoteCurrency: "USD",
    active: true,
    metadata: { strategyDefault: true },
  },
  USDJPY: {
    symbol: "USDJPY",
    category: "fx",
    name: "US Dollar vs Japanese Yen",
    baseCurrency: "USD",
    quoteCurrency: "JPY",
    active: true,
  },
  DXY: {
    symbol: "DXY",
    category: "index",
    name: "US Dollar Index",
    active: true,
  },
  SP500: {
    symbol: "SP500",
    category: "index",
    name: "S&P 500 Index",
    active: true,
  },
  US10Y: {
    symbol: "US10Y",
    category: "index",
    name: "US 10Y Treasury Yield",
    active: true,
  },
};

function toCsvList(raw: string | undefined, fallback: string[]): string[] {
  const list = String(raw || "")
    .split(",")
    .map((x) => x.trim().toUpperCase())
    .filter(Boolean);
  return list.length ? list : fallback;
}

function timeframeToYahooInterval(timeframe: MarketTimeframe): "1m" | "5m" | "15m" | "60m" {
  if (timeframe === "M1") return "1m";
  if (timeframe === "M15") return "15m";
  if (timeframe === "H1" || timeframe === "H4" || timeframe === "D1") return "60m";
  return "5m";
}

function isSupportedAsset(symbol: string): symbol is SupportedAsset {
  return symbol in DEFAULT_ASSETS;
}

export class MarketDataService {
  constructor(
    private readonly repository: MarketDataRepository,
    private readonly market: MarketService,
  ) {}

  static fromEnv(market?: MarketService): MarketDataService {
    const db = postgresConfigFromEnv();
    const repo = new MarketDataRepository(db);
    const marketSvc = market || MarketService.fromEnv();
    return new MarketDataService(repo, marketSvc);
  }

  isEnabled(): boolean {
    return this.repository.isEnabled();
  }

  async close(): Promise<void> {
    await this.repository.close();
  }

  async ensureDefaultAssets(symbols?: string[]): Promise<void> {
    const requested = symbols && symbols.length ? symbols : MarketDataService.symbolsFromEnv();
    for (const symbol of requested) {
      if (!isSupportedAsset(symbol)) continue;
      await this.repository.upsertAsset(DEFAULT_ASSETS[symbol]);
    }
  }

  async upsertAsset(input: MarketAssetRecord): Promise<void> {
    await this.repository.upsertAsset({ ...input, symbol: input.symbol.toUpperCase() });
  }

  async listAssets(activeOnly: boolean = false) {
    return this.repository.listAssets(activeOnly);
  }

  private toTicksFromSnapshot(snapshot: any): MarketTickRecord[] {
    const ts = snapshot?.timestamp || new Date().toISOString();
    const price = Number(snapshot?.price);
    if (!Number.isFinite(price)) return [];

    return [
      {
        symbol: String(snapshot?.symbol || "XAUUSD").toUpperCase(),
        ts,
        price,
        source: "market_snapshot",
        pointType: "snapshot",
        metadata: {
          change24hPct: Number(snapshot?.change24hPct || 0),
          volatility: Number(snapshot?.volatility || 0),
        },
      },
    ];
  }

  private toTicksFromIntraday(intraday: any): MarketTickRecord[] {
    const merged = Array.isArray(intraday?.merged) ? intraday.merged : [];
    const symbol = String(intraday?.symbol || "XAUUSD").toUpperCase();
    const out: MarketTickRecord[] = [];

    for (const row of merged) {
      const ts = row?.timestamp;
      const price = Number(row?.averagePrice);
      if (!ts || !Number.isFinite(price)) continue;
      out.push({
        symbol,
        ts,
        price,
        source: "market_intraday",
        pointType: "intraday",
        metadata: {
          sampleCount: Number(row?.sampleCount || 0),
          day: intraday?.day || undefined,
        },
      });
    }

    return out;
  }

  private async fetchYahooSeries(symbol: string, timeframe: MarketTimeframe = "M1"): Promise<MarketTickRecord[]> {
    const upper = symbol.toUpperCase();
    if (upper === "XAUUSD") return [];
    if (!isSupportedAsset(upper)) {
      throw new Error(`unsupported symbol for yahoo ingest: ${symbol}`);
    }

    const yahooSymbol = YAHOO_SYMBOL_MAP[upper as Exclude<SupportedAsset, "XAUUSD">];
    const yahooBaseUrl = (process.env.YAHOO_API_BASE_URL || "https://query1.finance.yahoo.com").replace(/\/$/, "");
    const interval = timeframeToYahooInterval(timeframe);
    const url = `${yahooBaseUrl}/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=${interval}&range=1d`;

    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`yahoo fetch failed (${upper}) status=${res.status}`);
    }

    const json: any = await res.json();
    const result = json?.chart?.result?.[0];
    const closes = result?.indicators?.quote?.[0]?.close || [];
    const timestamps = result?.timestamp || [];

    const out: MarketTickRecord[] = [];
    const n = Math.min(closes.length, timestamps.length);
    for (let i = 0; i < n; i++) {
      const close = Number(closes[i]);
      const ts = Number(timestamps[i]);
      if (!Number.isFinite(close) || !Number.isFinite(ts)) continue;
      out.push({
        symbol: upper,
        ts: new Date(ts * 1000).toISOString(),
        price: close,
        source: "yahoo_chart",
        pointType: "intraday",
      });
    }

    return out;
  }

  async ingestMarket(symbol: string = "XAUUSD"): Promise<{
    symbol: string;
    snapshotInserted: number;
    intradayInserted: number;
    totalInserted: number;
  }> {
    const upper = symbol.toUpperCase();

    if (!this.repository.isEnabled()) {
      return {
        symbol: upper,
        snapshotInserted: 0,
        intradayInserted: 0,
        totalInserted: 0,
      };
    }

    await this.ensureDefaultAssets([upper]);

    if (upper === "XAUUSD") {
      const [snapshot, intraday] = await Promise.all([
        this.market.getGoldSnapshot(),
        this.market.getIntradayHistoryFromBrokers("XAUUSD"),
      ]);

      const snapshotTicks = this.toTicksFromSnapshot(snapshot);
      const intradayTicks = this.toTicksFromIntraday(intraday);

      const snapshotInserted = await this.repository.insertTicks(snapshotTicks);
      const intradayInserted = await this.repository.insertTicks(intradayTicks);

      return {
        symbol: upper,
        snapshotInserted,
        intradayInserted,
        totalInserted: snapshotInserted + intradayInserted,
      };
    }

    const externalTicks = await this.fetchYahooSeries(upper);
    const intradayInserted = await this.repository.insertTicks(externalTicks);

    return {
      symbol: upper,
      snapshotInserted: 0,
      intradayInserted,
      totalInserted: intradayInserted,
    };
  }

  async ingestMany(symbols: string[]): Promise<
    Array<{ symbol: string; ok: boolean; inserted: number; error?: string }>
  > {
    const jobs = symbols.map(async (symbol) => {
      try {
        const result = await this.ingestMarket(symbol);
        return {
          symbol: result.symbol,
          ok: true,
          inserted: result.totalInserted,
        };
      } catch (error: any) {
        return {
          symbol: symbol.toUpperCase(),
          ok: false,
          inserted: 0,
          error: error?.message || "ingest failed",
        };
      }
    });

    return Promise.all(jobs);
  }

  async queryCandles(input: {
    symbol: string;
    timeframe: MarketTimeframe;
    from?: string;
    to?: string;
    limit?: number;
    source?: string;
  }) {
    return this.repository.queryCandles({
      ...input,
      symbol: input.symbol.toUpperCase(),
    });
  }

  async queryLatestTicks(symbol: string, limit: number = 200) {
    return this.repository.queryLatestTicks(symbol.toUpperCase(), limit);
  }

  static symbolsFromEnv(): string[] {
    return toCsvList(process.env.MARKET_WORKER_SYMBOLS, ["XAUUSD", "DXY", "SP500", "US10Y", "USDJPY"]);
  }
}
