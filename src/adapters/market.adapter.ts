export type MarketSnapshot = {
  symbol: "XAUUSD";
  price: number;
  change24hPct: number;
  volatility: number;
  timestamp: string;
};

export type BrokerPricePoint = {
  broker: string;
  timestamp: string;
  price: number;
};

export type MergedPricePoint = {
  timestamp: string;
  averagePrice: number;
  sampleCount: number;
};

export type IntradayBrokerHistory = {
  symbol: "XAUUSD";
  day: string;
  brokers: Record<string, BrokerPricePoint[]>;
  merged: MergedPricePoint[];
};

export interface MarketAdapter {
  getGoldSnapshot(): Promise<MarketSnapshot>;
  getIntradayHistoryFromBrokers(symbol?: "XAUUSD"): Promise<IntradayBrokerHistory>;
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function round(value: number, digits: number = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((s, x) => s + x, 0) / values.length;
  const variance = values.reduce((s, x) => s + (x - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

export class MockMarketAdapter implements MarketAdapter {
  async getGoldSnapshot(): Promise<MarketSnapshot> {
    return {
      symbol: "XAUUSD",
      price: 2364.2,
      change24hPct: 0.72,
      volatility: 0.45,
      timestamp: new Date().toISOString(),
    };
  }

  async getIntradayHistoryFromBrokers(symbol: "XAUUSD" = "XAUUSD"): Promise<IntradayBrokerHistory> {
    const now = new Date();
    const start = new Date(now);
    start.setUTCHours(0, 0, 0, 0);

    const brokers = ["BrokerA", "BrokerB", "BrokerC"];
    const minuteStep = 5;
    const pointsPerBroker: Record<string, BrokerPricePoint[]> = {};

    const basePrice = 2362.0;
    const totalSteps = Math.max(1, Math.floor((now.getTime() - start.getTime()) / (minuteStep * 60_000)));

    for (let b = 0; b < brokers.length; b++) {
      const broker = brokers[b];
      const spreadShift = (b - 1) * 0.15;
      const series: BrokerPricePoint[] = [];

      for (let i = 0; i <= totalSteps; i++) {
        const ts = new Date(start.getTime() + i * minuteStep * 60_000);
        if (ts > now) break;

        const trend = i * 0.01;
        const wave = Math.sin(i / 6) * 0.35;
        const micro = Math.cos(i / 3) * 0.08;
        const price = round(basePrice + trend + wave + micro + spreadShift, 2);

        series.push({ broker, timestamp: ts.toISOString(), price });
      }

      pointsPerBroker[broker] = series;
    }

    const timeMap = new Map<string, number[]>();
    for (const broker of brokers) {
      for (const p of pointsPerBroker[broker]) {
        const row = timeMap.get(p.timestamp) || [];
        row.push(p.price);
        timeMap.set(p.timestamp, row);
      }
    }

    const merged: MergedPricePoint[] = Array.from(timeMap.entries())
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([timestamp, prices]) => ({
        timestamp,
        averagePrice: round(prices.reduce((s, x) => s + x, 0) / prices.length, 4),
        sampleCount: prices.length,
      }));

    return { symbol, day: isoDay(now), brokers: pointsPerBroker, merged };
  }
}

type YahooChartResult = {
  chart?: {
    result?: Array<{
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          close?: Array<number | null>;
        }>;
      };
    }>;
  };
};

export class HttpMarketAdapter implements MarketAdapter {
  private readonly baseUrl = (process.env.MARKET_API_BASE_URL || "").replace(/\/$/, "");
  private readonly source = (process.env.MARKET_HTTP_SOURCE || (this.baseUrl ? "api" : "yahoo")).toLowerCase();
  private readonly yahooBaseUrl = (process.env.YAHOO_API_BASE_URL || "https://query1.finance.yahoo.com").replace(/\/$/, "");
  private readonly yahooGoldSymbol = process.env.YAHOO_GOLD_SYMBOL || "GC=F";

  private ensureApiConfig() {
    if (!this.baseUrl) {
      throw new Error("MARKET_API_BASE_URL is missing for HttpMarketAdapter(api source)");
    }
  }

  private async fetchYahooChart(interval: string, range: string): Promise<{ closes: number[]; timestamps: number[] }> {
    const url = `${this.yahooBaseUrl}/v8/finance/chart/${encodeURIComponent(this.yahooGoldSymbol)}?interval=${interval}&range=${range}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Yahoo market HTTP ${res.status}`);

    const json = (await res.json()) as YahooChartResult;
    const result = json?.chart?.result?.[0];
    const rawClose = result?.indicators?.quote?.[0]?.close || [];
    const rawTs = result?.timestamp || [];

    const closes: number[] = [];
    const timestamps: number[] = [];

    const n = Math.min(rawClose.length, rawTs.length);
    for (let i = 0; i < n; i++) {
      const close = rawClose[i];
      const ts = rawTs[i];
      if (!Number.isFinite(close) || !Number.isFinite(ts)) continue;
      closes.push(Number(close));
      timestamps.push(Number(ts));
    }

    return { closes, timestamps };
  }

  private async getGoldSnapshotFromYahoo(): Promise<MarketSnapshot> {
    const { closes, timestamps } = await this.fetchYahooChart("5m", "1d");
    if (closes.length < 2 || timestamps.length < 2) {
      throw new Error("Yahoo chart response has insufficient data for snapshot");
    }

    const first = closes[0];
    const last = closes[closes.length - 1];
    const returns: number[] = [];

    for (let i = 1; i < closes.length; i++) {
      const prev = closes[i - 1];
      const cur = closes[i];
      if (prev === 0) continue;
      returns.push((cur - prev) / prev);
    }

    return {
      symbol: "XAUUSD",
      price: round(last, 4),
      change24hPct: round(((last - first) / first) * 100, 4),
      volatility: round(stdDev(returns) * 100, 4),
      timestamp: new Date(timestamps[timestamps.length - 1] * 1000).toISOString(),
    };
  }

  private async getIntradayFromYahoo(symbol: "XAUUSD" = "XAUUSD"): Promise<IntradayBrokerHistory> {
    const { closes, timestamps } = await this.fetchYahooChart("5m", "1d");
    if (!closes.length || !timestamps.length) {
      throw new Error("Yahoo chart response has insufficient data for intraday");
    }

    const broker = "Yahoo";
    const series: BrokerPricePoint[] = [];

    const n = Math.min(closes.length, timestamps.length);
    for (let i = 0; i < n; i++) {
      series.push({
        broker,
        timestamp: new Date(timestamps[i] * 1000).toISOString(),
        price: round(closes[i], 4),
      });
    }

    const merged: MergedPricePoint[] = series.map((p) => ({
      timestamp: p.timestamp,
      averagePrice: p.price,
      sampleCount: 1,
    }));

    return {
      symbol,
      day: isoDay(new Date()),
      brokers: { [broker]: series },
      merged,
    };
  }

  async getGoldSnapshot(): Promise<MarketSnapshot> {
    if (this.source === "yahoo") {
      return this.getGoldSnapshotFromYahoo();
    }

    this.ensureApiConfig();
    const res = await fetch(`${this.baseUrl}/gold/snapshot`);
    if (!res.ok) throw new Error(`Market snapshot HTTP ${res.status}`);
    return (await res.json()) as MarketSnapshot;
  }

  async getIntradayHistoryFromBrokers(symbol: "XAUUSD" = "XAUUSD"): Promise<IntradayBrokerHistory> {
    if (this.source === "yahoo") {
      return this.getIntradayFromYahoo(symbol);
    }

    this.ensureApiConfig();
    const res = await fetch(`${this.baseUrl}/gold/intraday?symbol=${symbol}`);
    if (!res.ok) throw new Error(`Market intraday HTTP ${res.status}`);
    return (await res.json()) as IntradayBrokerHistory;
  }
}
