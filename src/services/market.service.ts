import {
  HttpMarketAdapter,
  IntradayBrokerHistory,
  MarketAdapter,
  MarketSnapshot,
  MockMarketAdapter,
} from "../adapters/market.adapter";

export type {
  BrokerPricePoint,
  IntradayBrokerHistory,
  MarketSnapshot,
  MergedPricePoint,
} from "../adapters/market.adapter";

type CacheEntry<T> = {
  data: T;
  updatedAt: number;
};

function toPositiveInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.floor(n);
}

function toBool(value: string | undefined, fallback: boolean): boolean {
  if (value == null) return fallback;
  const v = String(value).trim().toLowerCase();
  if (v === "true" || v === "1" || v === "yes") return true;
  if (v === "false" || v === "0" || v === "no") return false;
  return fallback;
}

export class MarketService {
  private snapshotCache: CacheEntry<MarketSnapshot> | null = null;
  private intradayCache: CacheEntry<IntradayBrokerHistory> | null = null;
  private refreshInFlight: Promise<void> | null = null;
  private pollingTimer: NodeJS.Timeout | null = null;

  private readonly cacheTtlMs: number;
  private readonly pollIntervalMs: number;
  private readonly pollingEnabledByDefault: boolean;

  constructor(private readonly adapter: MarketAdapter = new MockMarketAdapter()) {
    this.cacheTtlMs = toPositiveInt(process.env.MARKET_CACHE_TTL_MS, 15_000);
    this.pollIntervalMs = toPositiveInt(process.env.MARKET_POLL_INTERVAL_MS, 10_000);
    this.pollingEnabledByDefault = toBool(process.env.MARKET_POLLING_ENABLED, true);
  }

  static fromEnv(): MarketService {
    const kind = (process.env.MARKET_ADAPTER || "mock").toLowerCase();
    const service = kind === "http" ? new MarketService(new HttpMarketAdapter()) : new MarketService(new MockMarketAdapter());

    if (service.pollingEnabledByDefault) {
      service.startPolling();
    }

    return service;
  }

  private isFresh(entry: CacheEntry<any> | null): boolean {
    if (!entry) return false;
    return Date.now() - entry.updatedAt <= this.cacheTtlMs;
  }

  private async fetchParallel(symbol: "XAUUSD" = "XAUUSD"): Promise<void> {
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }

    this.refreshInFlight = (async () => {
      const [snapshot, intraday] = await Promise.all([
        this.adapter.getGoldSnapshot(),
        this.adapter.getIntradayHistoryFromBrokers(symbol),
      ]);

      const now = Date.now();
      this.snapshotCache = {
        data: snapshot,
        updatedAt: now,
      };
      this.intradayCache = {
        data: intraday,
        updatedAt: now,
      };
    })().finally(() => {
      this.refreshInFlight = null;
    });

    return this.refreshInFlight;
  }

  async refreshNow(symbol: "XAUUSD" = "XAUUSD"): Promise<void> {
    await this.fetchParallel(symbol);
  }

  startPolling(symbol: "XAUUSD" = "XAUUSD", intervalMs?: number): void {
    if (this.pollingTimer) return;

    const tickMs = intervalMs && intervalMs > 0 ? Math.floor(intervalMs) : this.pollIntervalMs;

    const tick = async () => {
      try {
        await this.fetchParallel(symbol);
      } catch (error) {
        console.error("[MarketService] polling refresh failed", error);
      }
    };

    void tick();
    this.pollingTimer = setInterval(() => {
      void tick();
    }, tickMs);

    if (typeof this.pollingTimer.unref === "function") {
      this.pollingTimer.unref();
    }
  }

  stopPolling(): void {
    if (!this.pollingTimer) return;
    clearInterval(this.pollingTimer);
    this.pollingTimer = null;
  }

  getCacheState() {
    return {
      snapshotUpdatedAt: this.snapshotCache?.updatedAt || 0,
      intradayUpdatedAt: this.intradayCache?.updatedAt || 0,
      cacheTtlMs: this.cacheTtlMs,
      pollIntervalMs: this.pollIntervalMs,
      polling: !!this.pollingTimer,
      refreshInFlight: !!this.refreshInFlight,
    };
  }

  async getGoldSnapshot(): Promise<MarketSnapshot> {
    if (!this.isFresh(this.snapshotCache)) {
      await this.fetchParallel("XAUUSD");
    }

    if (this.snapshotCache?.data) {
      return this.snapshotCache.data;
    }

    // Hard fallback if parallel refresh failed before cache assignment.
    return this.adapter.getGoldSnapshot();
  }

  async getIntradayHistoryFromBrokers(symbol: "XAUUSD" = "XAUUSD"): Promise<IntradayBrokerHistory> {
    if (!this.isFresh(this.intradayCache)) {
      await this.fetchParallel(symbol);
    }

    if (this.intradayCache?.data) {
      return this.intradayCache.data;
    }

    // Hard fallback if parallel refresh failed before cache assignment.
    return this.adapter.getIntradayHistoryFromBrokers(symbol);
  }
}
