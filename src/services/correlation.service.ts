import axios from "axios";

export type Timeframe = "M1" | "M15" | "H1";

export type Asset = "XAUUSD" | "DXY" | "SP500" | "US10Y" | "USDJPY";

export type CorrelationResult = {
  asset: Asset;
  value: number;
};

export type Snapshot = {
  timeframe: Timeframe;
  correlations: CorrelationResult[];
  timestamp: number;
};

export type CorrelationScore = {
  bullishScore: number;
  bearishScore: number;
  conflict: boolean;
};

type Provider = "yahoo" | "tradingview" | "mock";

type CorrelationServiceOptions = {
  getUsdJpyPrices?: (timeframe: Timeframe) => Promise<number[]>;
};

const CACHE: Record<string, { data: Snapshot; expiry: number }> = {};

const SYMBOL_MAP: Record<Asset, string> = {
  XAUUSD: "GC=F",
  DXY: "DX-Y.NYB",
  SP500: "^GSPC",
  US10Y: "^TNX",
  USDJPY: "JPY=X",
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normalizeSeries(values: unknown[]): number[] {
  return values
    .map((x) => Number(x))
    .filter((x) => Number.isFinite(x));
}

function pearson(x: number[], y: number[]): number {
  const n = Math.min(x.length, y.length);
  if (n < 2) return 0;

  const xs = x.slice(-n);
  const ys = y.slice(-n);

  const avgX = xs.reduce((a, b) => a + b, 0) / n;
  const avgY = ys.reduce((a, b) => a + b, 0) / n;

  let num = 0;
  let dx = 0;
  let dy = 0;

  for (let i = 0; i < n; i++) {
    const vx = xs[i] - avgX;
    const vy = ys[i] - avgY;

    num += vx * vy;
    dx += vx * vx;
    dy += vy * vy;
  }

  if (dx === 0 || dy === 0) return 0;
  return clamp(num / Math.sqrt(dx * dy), -1, 1);
}

export class CorrelationService {
  private readonly provider: Provider = (process.env.CORRELATION_PROVIDER || "yahoo") as Provider;
  private readonly ttlMs = Number(process.env.CORRELATION_CACHE_TTL_MS || 60 * 1000);
  private readonly timeoutMs = Number(process.env.CORRELATION_TIMEOUT_MS || 4000);
  private readonly yahooBaseUrl = (
    process.env.YAHOO_API_BASE_URL || "https://query1.finance.yahoo.com"
  ).replace(/\/$/, "");
  private readonly tradingViewBaseUrl = (process.env.TRADINGVIEW_API_BASE_URL || "").replace(/\/$/, "");
  private readonly getUsdJpyPricesFromBroker?: (timeframe: Timeframe) => Promise<number[]>;

  constructor(options: CorrelationServiceOptions = {}) {
    this.getUsdJpyPricesFromBroker = options.getUsdJpyPrices;
  }

  async getSnapshot(timeframe: Timeframe = "M15"): Promise<Snapshot> {
    const key = `corr-${this.provider}-${timeframe}`;
    const now = Date.now();

    if (CACHE[key] && CACHE[key].expiry > now) {
      return CACHE[key].data;
    }

    let snapshot: Snapshot;
    if (this.provider === "mock") {
      snapshot = {
        timeframe,
        correlations: [
          { asset: "DXY", value: 0 },
          { asset: "SP500", value: 0 },
          { asset: "US10Y", value: 0 },
          { asset: "USDJPY", value: 0 },
        ],
        timestamp: now,
      };
    } else if (this.provider === "tradingview") {
      snapshot = await this.fetchFromTradingView(timeframe, now);
    } else {
      snapshot = await this.fetchFromYahoo(timeframe, now);
    }

    CACHE[key] = {
      data: snapshot,
      expiry: now + this.ttlMs,
    };

    return snapshot;
  }

  private intervalOf(timeframe: Timeframe): "1m" | "15m" | "60m" {
    if (timeframe === "M1") return "1m";
    if (timeframe === "H1") return "60m";
    return "15m";
  }

  private async fetchPrices(symbol: string, interval: string): Promise<number[]> {
    const url = `${this.yahooBaseUrl}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=1d`;
    const res = await axios.get(url, { timeout: this.timeoutMs });
    const closes = res?.data?.chart?.result?.[0]?.indicators?.quote?.[0]?.close || [];
    return normalizeSeries(closes);
  }

  private async fetchFromYahoo(timeframe: Timeframe, timestamp: number): Promise<Snapshot> {
    const interval = this.intervalOf(timeframe);
    const xau = await this.fetchPrices(SYMBOL_MAP.XAUUSD, interval);

    const assets: Asset[] = ["DXY", "SP500", "US10Y", "USDJPY"];
    const correlations: CorrelationResult[] = [];

    for (const asset of assets) {
      let prices: number[];
      if (asset === "USDJPY" && this.getUsdJpyPricesFromBroker) {
        prices = await this.getUsdJpyPricesFromBroker(timeframe);
      } else {
        prices = await this.fetchPrices(SYMBOL_MAP[asset], interval);
      }

      const corr = pearson(xau, prices);
      correlations.push({ asset, value: corr });
    }

    return {
      timeframe,
      correlations,
      timestamp,
    };
  }

  private async fetchFromTradingView(timeframe: Timeframe, timestamp: number): Promise<Snapshot> {
    if (!this.tradingViewBaseUrl) {
      throw new Error("TRADINGVIEW_API_BASE_URL is missing");
    }

    const url = `${this.tradingViewBaseUrl}/correlation/snapshot?timeframe=${timeframe}`;
    const res = await axios.get(url, { timeout: this.timeoutMs });

    const list = Array.isArray(res?.data?.correlations) ? res.data.correlations : [];
    const correlations: CorrelationResult[] = list
      .map((row: any) => ({
        asset: row?.asset as Asset,
        value: Number(row?.value),
      }))
      .filter((row: CorrelationResult) => {
        return (
          (row.asset === "DXY" ||
            row.asset === "SP500" ||
            row.asset === "US10Y" ||
            row.asset === "USDJPY") &&
          Number.isFinite(row.value)
        );
      });

    const hasUsdJpy = correlations.some((x) => x.asset === "USDJPY");
    if (!hasUsdJpy && this.getUsdJpyPricesFromBroker) {
      const interval = this.intervalOf(timeframe);
      const xau = await this.fetchPrices(SYMBOL_MAP.XAUUSD, interval);
      const jpy = await this.getUsdJpyPricesFromBroker(timeframe);
      correlations.push({ asset: "USDJPY", value: pearson(xau, jpy) });
    }

    return {
      timeframe,
      correlations,
      timestamp,
    };
  }
}

export function evaluateCorrelation(snapshot: Snapshot): CorrelationScore {
  // For XAU model: DXY/SP500/US10Y/USDJPY are expected inverse.
  // Strong negative correlation => supportive (bullish score), positive => opposing (bearish score).
  let bullishScore = 0;
  let bearishScore = 0;

  for (const row of snapshot.correlations) {
    const inverseStrength = -row.value;
    if (inverseStrength > 0) bullishScore += clamp(inverseStrength, 0, 1);
    if (inverseStrength < 0) bearishScore += clamp(-inverseStrength, 0, 1);
  }

  const conflict = Math.abs(bullishScore - bearishScore) <= 0.7;

  return {
    bullishScore: Number(bullishScore.toFixed(4)),
    bearishScore: Number(bearishScore.toFixed(4)),
    conflict,
  };
}
