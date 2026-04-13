import { selectGrokPrompt } from "../prompts/grok";
import { GrokSentiment } from "../services/grok.service";

type GoldDirection = "BULLISH_GOLD" | "BEARISH_GOLD" | "NEUTRAL";
type Urgency = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
type EventType =
  | "MONETARY_POLICY"
  | "INFLATION"
  | "LABOR"
  | "GEOPOLITICS"
  | "USD_FLOW"
  | "REAL_YIELD"
  | "MARKET_COMMENTARY";

type ParsedSentimentResult = {
  sentiment: GrokSentiment;
  parseError: boolean;
};

export type GrokSignalV2 = {
  schemaVersion: "grok.signal.v2";
  runId: string;
  signalId: string;
  eventId: string;
  dedupKey: string;
  symbol: "XAUUSD";
  publishedAt: string;
  ingestedAt: string;
  event: {
    type: EventType;
    topic: string;
    actors: string[];
    summary: string;
    source: {
      provider: string;
      publisher: string;
      url?: string;
      reliability: number;
    };
  };
  scores: {
    relevanceScore: number;
    impactScore: number;
    confidence: number;
    novelty: number;
    urgency: Urgency;
    conflictLevel: number;
  };
  signal: {
    direction: GoldDirection;
    horizon: "INTRADAY";
    netBias: number;
    riskFlags: string[];
    expectedVolatilityRegime: "LOW" | "MEDIUM" | "HIGH";
  };
  lifecycle: {
    effectiveFrom: string;
    effectiveUntil: string;
    staleAfter: string;
  };
  diagnostics: {
    parseQuality: number;
    dropped: boolean;
    dropReasons: string[];
    latencyMs: number;
  };
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return clamp(value, 0, 1);
}

function toImpact(value: unknown): "bullish" | "bearish" | "neutral" {
  if (value === "bullish" || value === "bearish" || value === "neutral") return value;
  return "neutral";
}

function toSignalList(value: unknown): NonNullable<GrokSentiment["xSignals"]> {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const row = item as any;
      return {
        actor: typeof row.actor === "string" ? row.actor : "unknown",
        topic: typeof row.topic === "string" ? row.topic : "unknown",
        summary: typeof row.summary === "string" ? row.summary : "",
        impact: toImpact(row.impact),
        confidence: Number.isFinite(Number(row.confidence))
          ? Math.min(Math.max(Number(row.confidence), 0), 1)
          : 0.5,
        sourceHint: typeof row.sourceHint === "string" ? row.sourceHint : undefined,
      };
    })
    .filter((v): v is NonNullable<typeof v> => !!v);
}

function toStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((x): x is string => typeof x === "string");
}

function parseSentiment(raw: string): ParsedSentimentResult {
  try {
    const parsed = JSON.parse(raw);
    const trend =
      parsed?.trend === "up" || parsed?.trend === "down" || parsed?.trend === "sideway"
        ? parsed.trend
        : "sideway";
    const confidence = Number(parsed?.confidence);

    return {
      parseError: false,
      sentiment: {
        trend,
        confidence: Number.isFinite(confidence) ? Math.min(Math.max(confidence, 0), 1) : 0.5,
        reason: typeof parsed?.reason === "string" ? parsed.reason : "No reason provided.",
        xSignals: toSignalList(parsed?.xSignals),
        keyDrivers: toStringList(parsed?.keyDrivers),
        riskFlags: toStringList(parsed?.riskFlags),
      },
    };
  } catch {
    return {
      parseError: true,
      sentiment: {
        trend: "sideway",
        confidence: 0.5,
        reason: "Failed to parse Grok response.",
        xSignals: [],
        keyDrivers: [],
        riskFlags: [],
      },
    };
  }
}

export function safeParseSentiment(raw: string): GrokSentiment {
  return parseSentiment(raw).sentiment;
}

function toFlagToken(input: string): string {
  return input
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
}

function normalizeRiskFlags(flags: string[]): string[] {
  const set = new Set<string>();
  for (const flag of flags) {
    const token = toFlagToken(flag);
    if (token) set.add(token);
  }
  return Array.from(set);
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function inferEventType(text: string): EventType {
  if (/(fomc|fed|powell|rate\s*hike|rate\s*cut|monetary)/.test(text)) return "MONETARY_POLICY";
  if (/(cpi|inflation|pce)/.test(text)) return "INFLATION";
  if (/(nfp|payroll|unemployment|jobless|labor)/.test(text)) return "LABOR";
  if (/(trump|war|geopolitic|sanction|conflict|attack)/.test(text)) return "GEOPOLITICS";
  if (/(dxy|usd|dollar)/.test(text)) return "USD_FLOW";
  if (/(yield|tnx|real\s*yield|treasury)/.test(text)) return "REAL_YIELD";
  return "MARKET_COMMENTARY";
}

function inferTopic(eventType: EventType): string {
  switch (eventType) {
    case "MONETARY_POLICY":
      return "FED_FORWARD_GUIDANCE";
    case "INFLATION":
      return "US_INFLATION_RELEASE";
    case "LABOR":
      return "US_LABOR_DATA";
    case "GEOPOLITICS":
      return "GEOPOLITICAL_RISK";
    case "USD_FLOW":
      return "USD_STRENGTH";
    case "REAL_YIELD":
      return "REAL_YIELD_SHIFT";
    default:
      return "MARKET_NEWS";
  }
}

function scoreSourceReliability(sourceHint: string | undefined): number {
  if (!sourceHint) return 0.7;
  const s = sourceHint.toLowerCase();
  if (s.includes("official") || s.includes("fed") || s.includes("gov")) return 0.9;
  if (s.includes("news") || s.includes("wire")) return 0.82;
  if (s.includes("mock")) return 0.45;
  return 0.72;
}

function toDirection(impactScore: number): GoldDirection {
  if (impactScore > 0.12) return "BULLISH_GOLD";
  if (impactScore < -0.12) return "BEARISH_GOLD";
  return "NEUTRAL";
}

function getUrgency(absImpact: number, flags: string[]): Urgency {
  const majorEventFlag = flags.some((f) =>
    /FOMC|CPI|NFP|GEOPOLITIC|WAR|EVENT_RISK|VOLATILITY/.test(f),
  );
  if (majorEventFlag && absImpact >= 0.45) return "CRITICAL";
  if (absImpact >= 0.7) return "CRITICAL";
  if (absImpact >= 0.52) return "HIGH";
  if (absImpact >= 0.3) return "MEDIUM";
  return "LOW";
}

function computeLifecycle(baseTime: Date, urgency: Urgency) {
  const now = baseTime.getTime();
  const config = {
    LOW: { effectiveMin: 60, staleMin: 120 },
    MEDIUM: { effectiveMin: 90, staleMin: 180 },
    HIGH: { effectiveMin: 120, staleMin: 240 },
    CRITICAL: { effectiveMin: 180, staleMin: 360 },
  } as const;
  const row = config[urgency];

  return {
    effectiveFrom: new Date(now).toISOString(),
    effectiveUntil: new Date(now + row.effectiveMin * 60_000).toISOString(),
    staleAfter: new Date(now + row.staleMin * 60_000).toISOString(),
  };
}

export function buildGrokSignalV2(input: {
  runId: string;
  sentiment: GrokSentiment;
  parseError: boolean;
  promptVersion: string;
  fetchedAt: string;
  latencyMs: number;
}): GrokSignalV2 {
  const { runId, sentiment, parseError, fetchedAt, latencyMs } = input;

  const xSignals = sentiment.xSignals || [];
  const keyDrivers = sentiment.keyDrivers || [];
  const riskFlags = sentiment.riskFlags || [];
  const firstSignal = xSignals[0];

  const composedText = [
    sentiment.reason,
    ...keyDrivers,
    ...xSignals.map((x) => `${x.actor} ${x.topic} ${x.summary}`),
  ]
    .join(" ")
    .toLowerCase();

  const eventType = inferEventType(composedText);
  const topic = inferTopic(eventType);

  const actorSet = new Set<string>();
  for (const s of xSignals) {
    if (s.actor && s.actor !== "unknown") actorSet.add(s.actor);
  }
  if (!actorSet.size) {
    if (eventType === "MONETARY_POLICY") actorSet.add("FED");
    else if (eventType === "INFLATION") actorSet.add("BLS");
    else if (eventType === "LABOR") actorSet.add("BLS");
    else actorSet.add("MARKET");
  }

  const trendImpact = sentiment.trend === "up" ? 1 : sentiment.trend === "down" ? -1 : 0;
  const xImpact = xSignals.length
    ? xSignals.reduce((sum, s) => {
        const sign = s.impact === "bullish" ? 1 : s.impact === "bearish" ? -1 : 0;
        return sum + sign * s.confidence;
      }, 0) / xSignals.length
    : 0;

  const impactScore = clamp(trendImpact * sentiment.confidence * 0.65 + xImpact * 0.35, -1, 1);

  const bull = xSignals
    .filter((s) => s.impact === "bullish")
    .reduce((sum, s) => sum + s.confidence, 0);
  const bear = xSignals
    .filter((s) => s.impact === "bearish")
    .reduce((sum, s) => sum + s.confidence, 0);
  const directionalTotal = bull + bear;
  const conflictLevel =
    directionalTotal > 0 ? clamp01(1 - Math.abs(bull - bear) / directionalTotal) : 0;

  const macroKeywordHit = /(fed|fomc|cpi|nfp|yield|dxy|usd|geopolitic|war|trump)/.test(composedText)
    ? 1
    : 0;
  const relevanceScore = clamp01(
    0.35 +
      macroKeywordHit * 0.28 +
      Math.min(xSignals.length, 3) * 0.08 +
      Math.min(keyDrivers.length, 3) * 0.06 +
      Math.abs(impactScore) * 0.2,
  );

  const avgSignalConfidence = xSignals.length
    ? xSignals.reduce((sum, s) => sum + s.confidence, 0) / xSignals.length
    : sentiment.confidence;
  const confidence = clamp01(sentiment.confidence * 0.75 + avgSignalConfidence * 0.25);

  const novelty = clamp01(0.45 + Math.min(keyDrivers.length, 4) * 0.08 + (xSignals.length > 0 ? 0.1 : 0));

  const normalizedFlags = normalizeRiskFlags(riskFlags);
  const derivedFlags: string[] = [];
  if (eventType === "MONETARY_POLICY" || eventType === "INFLATION" || eventType === "LABOR") {
    derivedFlags.push("EVENT_RISK");
  }
  if (Math.abs(impactScore) >= 0.52) derivedFlags.push("VOLATILITY_EXPANSION");

  const allFlags = normalizeRiskFlags([...normalizedFlags, ...derivedFlags]);
  const urgency = getUrgency(Math.abs(impactScore), allFlags);
  const direction = toDirection(impactScore);
  const netBias = clamp(
    impactScore * (0.6 + relevanceScore * 0.4) * (1 - Math.min(conflictLevel, 0.9) * 0.25),
    -1,
    1,
  );

  const expectedVolatilityRegime =
    urgency === "CRITICAL" || urgency === "HIGH"
      ? "HIGH"
      : urgency === "MEDIUM"
      ? "MEDIUM"
      : "LOW";

  const baseTime = new Date(fetchedAt);
  const lifecycle = computeLifecycle(baseTime, urgency);

  const sourceHint = firstSignal?.sourceHint || "grok";
  const sourceReliability = scoreSourceReliability(sourceHint);
  const minuteBucket = fetchedAt.slice(0, 16);

  return {
    schemaVersion: "grok.signal.v2",
    runId,
    signalId: makeId("sig"),
    eventId: makeId("evt"),
    dedupKey: `${eventType}|${topic}|${minuteBucket}`,
    symbol: "XAUUSD",
    publishedAt: fetchedAt,
    ingestedAt: new Date().toISOString(),
    event: {
      type: eventType,
      topic,
      actors: Array.from(actorSet),
      summary: firstSignal?.summary || sentiment.reason,
      source: {
        provider: "grok",
        publisher: sourceHint,
        reliability: sourceReliability,
      },
    },
    scores: {
      relevanceScore,
      impactScore,
      confidence,
      novelty,
      urgency,
      conflictLevel,
    },
    signal: {
      direction,
      horizon: "INTRADAY",
      netBias,
      riskFlags: allFlags,
      expectedVolatilityRegime,
    },
    lifecycle,
    diagnostics: {
      parseQuality: parseError ? 0.35 : 0.94,
      dropped: false,
      dropReasons: [],
      latencyMs: Math.max(0, Math.round(latencyMs)),
    },
  };
}

export const grokAgent = {
  name: "grok-agent",

  async run(ctx: any) {
    const runId = ctx.state?.meta?.runId || "grok-default";
    const selectedPrompt = selectGrokPrompt(runId);

    const startedAt = Date.now();
    const raw = await ctx.services.grok.ask(selectedPrompt.prompt);
    const fetchedAt = new Date().toISOString();

    const parsed = parseSentiment(raw);
    const sentiment = parsed.sentiment;
    const grokSignal = buildGrokSignalV2({
      runId,
      sentiment,
      parseError: parsed.parseError,
      promptVersion: selectedPrompt.version,
      fetchedAt,
      latencyMs: Date.now() - startedAt,
    });

    return {
      grok: sentiment,
      grokSignal,
      grokSignals: [grokSignal],
      meta: {
        source: "grok",
        fetchedAt,
        promptVersion: selectedPrompt.version,
        promptExperiment: selectedPrompt.experiment,
        schemaVersion: grokSignal.schemaVersion,
      },
    };
  },
};
