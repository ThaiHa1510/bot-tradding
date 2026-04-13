export type FreshnessFeed = "market" | "grok" | "correlation";

export type FreshnessFeedState = {
  feed: FreshnessFeed;
  maxAgeMs: number;
  lastTimestamp: string | null;
  ageMs: number | null;
  stale: boolean;
  reasons: string[];
};

export type FreshnessGuardResult = {
  checkedAt: string;
  hasStale: boolean;
  staleFeeds: FreshnessFeed[];
  blockNewOrders: boolean;
  degradeConfidenceFactor: number;
  feeds: Record<FreshnessFeed, FreshnessFeedState>;
};

type FreshnessInput = {
  marketTimestamp?: string;
  grokPublishedAt?: string;
  grokStaleAfter?: string;
  correlationTimestamp?: number | string;
};

type FreshnessConfig = {
  marketMaxAgeMs: number;
  grokMaxAgeMs: number;
  correlationMaxAgeMs: number;
  degradePerStaleFeed: number;
  minDegradeFactor: number;
  blockOnMarketStale: boolean;
  blockOnGrokStale: boolean;
  blockOnCorrelationStale: boolean;
};

function toPosInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.floor(n);
}

function toBool(value: string | undefined, fallback: boolean): boolean {
  if (value == null || value === "") return fallback;
  const v = String(value).trim().toLowerCase();
  if (v === "true" || v === "1" || v === "yes") return true;
  if (v === "false" || v === "0" || v === "no") return false;
  return fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function parseTimestamp(input: string | number | undefined): number | null {
  if (input == null) return null;
  if (typeof input === "number") {
    if (!Number.isFinite(input)) return null;
    return input > 10_000_000_000 ? input : input * 1000;
  }
  const ts = Date.parse(String(input));
  if (!Number.isFinite(ts)) return null;
  return ts;
}

function toIso(ts: number | null): string | null {
  if (!Number.isFinite(Number(ts))) return null;
  return new Date(Number(ts)).toISOString();
}

export class DataFreshnessGuardService {
  constructor(
    private readonly config: FreshnessConfig,
    private readonly nowFn: () => number = Date.now,
  ) {}

  static fromEnv(nowFn?: () => number): DataFreshnessGuardService {
    return new DataFreshnessGuardService(
      {
        marketMaxAgeMs: toPosInt(process.env.FRESHNESS_MARKET_MAX_AGE_MS, 20_000),
        grokMaxAgeMs: toPosInt(process.env.FRESHNESS_GROK_MAX_AGE_MS, 300_000),
        correlationMaxAgeMs: toPosInt(process.env.FRESHNESS_CORRELATION_MAX_AGE_MS, 120_000),
        degradePerStaleFeed: clamp(Number(process.env.FRESHNESS_DEGRADE_PER_STALE || 0.2), 0, 1),
        minDegradeFactor: clamp(Number(process.env.FRESHNESS_MIN_DEGRADE_FACTOR || 0.4), 0, 1),
        blockOnMarketStale: toBool(process.env.FRESHNESS_BLOCK_ON_MARKET_STALE, true),
        blockOnGrokStale: toBool(process.env.FRESHNESS_BLOCK_ON_GROK_STALE, true),
        blockOnCorrelationStale: toBool(process.env.FRESHNESS_BLOCK_ON_CORRELATION_STALE, true),
      },
      nowFn,
    );
  }

  evaluate(input: FreshnessInput): FreshnessGuardResult {
    const now = this.nowFn();

    const marketTs = parseTimestamp(input.marketTimestamp);
    const grokPublishedTs = parseTimestamp(input.grokPublishedAt);
    const grokStaleAfterTs = parseTimestamp(input.grokStaleAfter);
    const corrTs = parseTimestamp(input.correlationTimestamp);

    const marketReasons: string[] = [];
    const grokReasons: string[] = [];
    const corrReasons: string[] = [];

    const marketAge = marketTs == null ? null : Math.max(0, now - marketTs);
    const grokAge = grokPublishedTs == null ? null : Math.max(0, now - grokPublishedTs);
    const corrAge = corrTs == null ? null : Math.max(0, now - corrTs);

    let marketStale = false;
    if (marketTs == null) {
      marketStale = true;
      marketReasons.push("market_timestamp_missing");
    } else if ((marketAge || 0) > this.config.marketMaxAgeMs) {
      marketStale = true;
      marketReasons.push(`market_age_exceeded:${marketAge}`);
    }

    let grokStale = false;
    if (grokPublishedTs == null) {
      grokStale = true;
      grokReasons.push("grok_timestamp_missing");
    } else if ((grokAge || 0) > this.config.grokMaxAgeMs) {
      grokStale = true;
      grokReasons.push(`grok_age_exceeded:${grokAge}`);
    }
    if (grokStaleAfterTs != null && now > grokStaleAfterTs) {
      grokStale = true;
      grokReasons.push("grok_lifecycle_stale");
    }

    let correlationStale = false;
    if (corrTs == null) {
      correlationStale = true;
      corrReasons.push("correlation_timestamp_missing");
    } else if ((corrAge || 0) > this.config.correlationMaxAgeMs) {
      correlationStale = true;
      corrReasons.push(`correlation_age_exceeded:${corrAge}`);
    }

    const feeds: Record<FreshnessFeed, FreshnessFeedState> = {
      market: {
        feed: "market",
        maxAgeMs: this.config.marketMaxAgeMs,
        lastTimestamp: toIso(marketTs),
        ageMs: marketAge,
        stale: marketStale,
        reasons: marketReasons,
      },
      grok: {
        feed: "grok",
        maxAgeMs: this.config.grokMaxAgeMs,
        lastTimestamp: toIso(grokPublishedTs),
        ageMs: grokAge,
        stale: grokStale,
        reasons: grokReasons,
      },
      correlation: {
        feed: "correlation",
        maxAgeMs: this.config.correlationMaxAgeMs,
        lastTimestamp: toIso(corrTs),
        ageMs: corrAge,
        stale: correlationStale,
        reasons: corrReasons,
      },
    };

    const staleFeeds = (Object.keys(feeds) as FreshnessFeed[]).filter((k) => feeds[k].stale);
    const staleCount = staleFeeds.length;
    const hasStale = staleCount > 0;
    const degradeConfidenceFactor = hasStale
      ? clamp(1 - staleCount * this.config.degradePerStaleFeed, this.config.minDegradeFactor, 1)
      : 1;

    const blockNewOrders =
      (marketStale && this.config.blockOnMarketStale) ||
      (grokStale && this.config.blockOnGrokStale) ||
      (correlationStale && this.config.blockOnCorrelationStale);

    return {
      checkedAt: new Date(now).toISOString(),
      hasStale,
      staleFeeds,
      blockNewOrders,
      degradeConfidenceFactor,
      feeds,
    };
  }
}
