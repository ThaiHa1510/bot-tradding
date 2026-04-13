import type { GrokSignalV2 } from "../agents/grok.agent";
import type { Snapshot } from "./correlation.service";

export type AggregationBias = "BUY_BIAS" | "SELL_BIAS" | "NEUTRAL" | "NO_TRADE";

export type AggregationSignalV1 = {
  schemaVersion: "aggregation.signal.v1";
  runId: string;
  symbol: "XAUUSD";
  generatedAt: string;
  bias: AggregationBias;
  finalScore: number;
  confidence: number;
  consensus: number;
  conflictIndex: number;
  components: {
    market?: { score: number; weight: number; ageMs: number };
    macro?: { score: number; weight: number; ageMs: number };
    correlation?: { score: number; weight: number; ageMs: number };
  };
  riskFlags: string[];
  diagnostics: {
    activeComponents: number;
    degradedMode: boolean;
    dropReasons: string[];
  };
};

type MarketInput = {
  trend: "up" | "down" | "sideway";
  signalStrength: number;
  timestamp?: string;
};

type GrokLike = {
  trend?: "up" | "down" | "sideway";
  confidence?: number;
};

type AggregationInput = {
  runId: string;
  symbol: "XAUUSD";
  market?: MarketInput;
  grokSignal?: GrokSignalV2;
  grok?: GrokLike;
  correlation?: Snapshot;
  now?: Date;
};

type AggregationConfig = {
  marketWeight: number;
  macroWeight: number;
  corrWeight: number;
  buyThreshold: number;
  sellThreshold: number;
  conflictSoft: number;
  conflictHard: number;
  confidenceMin: number;
  marketHalfLifeMs: number;
  macroHalfLifeMs: number;
  corrHalfLifeMs: number;
  enableDegradedMode: boolean;
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return clamp(value, 0, 1);
}

function toPositive(value: string | undefined, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return n;
}

function toBool(value: string | undefined, fallback: boolean): boolean {
  if (value == null) return fallback;
  const v = String(value).trim().toLowerCase();
  if (v === "true" || v === "1" || v === "yes") return true;
  if (v === "false" || v === "0" || v === "no") return false;
  return fallback;
}

function trendToDirection(value: "up" | "down" | "sideway" | undefined): number {
  if (value === "up") return 1;
  if (value === "down") return -1;
  return 0;
}

function ageMs(ts: string | undefined, now: Date): number {
  if (!ts) return 0;
  const t = Date.parse(ts);
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, now.getTime() - t);
}

function applyDecay(rawScore: number, age: number, halfLifeMs: number): number {
  if (!Number.isFinite(rawScore)) return 0;
  if (!Number.isFinite(age) || age <= 0 || halfLifeMs <= 0) return rawScore;
  return rawScore * Math.exp(-age / halfLifeMs);
}

function computeVariance(values: number[]): number {
  if (!values.length) return 0;
  const mean = values.reduce((s, x) => s + x, 0) / values.length;
  const variance = values.reduce((s, x) => s + (x - mean) ** 2, 0) / values.length;
  return variance;
}

function mapCorrelationToGoldBias(value: number | undefined): number {
  if (!Number.isFinite(value)) return 0;
  return -Number(value);
}

function toRounded(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Number(value.toFixed(6));
}

export class AggregationService {
  constructor(private readonly config: AggregationConfig) {}

  static fromEnv(): AggregationService {
    return new AggregationService({
      marketWeight: toPositive(process.env.AGG_MARKET_WEIGHT, 0.45),
      macroWeight: toPositive(process.env.AGG_MACRO_WEIGHT, 0.3),
      corrWeight: toPositive(process.env.AGG_CORR_WEIGHT, 0.25),
      buyThreshold: toPositive(process.env.AGG_BUY_THRESHOLD, 0.2),
      sellThreshold: -toPositive(process.env.AGG_SELL_THRESHOLD, 0.2),
      conflictSoft: toPositive(process.env.AGG_CONFLICT_SOFT, 0.6),
      conflictHard: toPositive(process.env.AGG_CONFLICT_HARD, 0.8),
      confidenceMin: toPositive(process.env.AGG_CONFIDENCE_MIN, 0.8),
      marketHalfLifeMs: toPositive(process.env.AGG_MARKET_HALFLIFE_MS, 15000),
      macroHalfLifeMs: toPositive(process.env.AGG_MACRO_HALFLIFE_MS, 90000),
      corrHalfLifeMs: toPositive(process.env.AGG_CORR_HALFLIFE_MS, 60000),
      enableDegradedMode: toBool(process.env.AGG_ENABLE_DEGRADED_MODE, true),
    });
  }

  evaluate(input: AggregationInput): AggregationSignalV1 {
    const now = input.now || new Date();
    const dropReasons: string[] = [];

    let marketScore: number | undefined;
    let marketAge = 0;
    if (input.market) {
      marketAge = ageMs(input.market.timestamp, now);
      const raw = trendToDirection(input.market.trend) * clamp01(input.market.signalStrength);
      marketScore = applyDecay(raw, marketAge, this.config.marketHalfLifeMs);
    } else {
      dropReasons.push("market_missing");
    }

    let macroScore: number | undefined;
    let macroAge = 0;
    const riskFlags: string[] = [];

    if (input.grokSignal) {
      const staleAfter = Date.parse(input.grokSignal.lifecycle?.staleAfter || "");
      if (Number.isFinite(staleAfter) && staleAfter < now.getTime()) {
        dropReasons.push("macro_stale");
      } else {
        const dir =
          input.grokSignal.signal?.direction === "BULLISH_GOLD"
            ? 1
            : input.grokSignal.signal?.direction === "BEARISH_GOLD"
              ? -1
              : 0;
        const impact = clamp01(Number(input.grokSignal.scores?.impactScore));
        const confidence = clamp01(Number(input.grokSignal.scores?.confidence));
        const relevance = clamp01(Number(input.grokSignal.scores?.relevanceScore));
        macroAge = ageMs(input.grokSignal.publishedAt, now);
        macroScore = applyDecay(dir * impact * confidence * relevance, macroAge, this.config.macroHalfLifeMs);
        riskFlags.push(...(input.grokSignal.signal?.riskFlags || []));
      }
    } else if (input.grok) {
      const dir = trendToDirection(input.grok.trend);
      macroScore = dir * clamp01(Number(input.grok.confidence || 0.5));
    } else {
      dropReasons.push("macro_missing");
    }

    let corrScore: number | undefined;
    let corrAge = 0;
    if (input.correlation && Array.isArray(input.correlation.correlations) && input.correlation.correlations.length) {
      const values = input.correlation.correlations.map((x) => mapCorrelationToGoldBias(x?.value));
      const mean = values.reduce((s, x) => s + x, 0) / values.length;
      const corrConfidence = clamp01(values.reduce((s, x) => s + Math.abs(x), 0) / values.length);
      corrAge = Math.max(0, now.getTime() - Number(input.correlation.timestamp || now.getTime()));
      corrScore = applyDecay(mean * corrConfidence, corrAge, this.config.corrHalfLifeMs);
    } else {
      dropReasons.push("correlation_missing");
    }

    if (typeof marketScore !== "number") {
      return {
        schemaVersion: "aggregation.signal.v1",
        runId: input.runId,
        symbol: input.symbol,
        generatedAt: now.toISOString(),
        bias: "NO_TRADE",
        finalScore: 0,
        confidence: 0,
        consensus: 0,
        conflictIndex: 1,
        components: {},
        riskFlags,
        diagnostics: {
          activeComponents: 0,
          degradedMode: false,
          dropReasons,
        },
      };
    }

    const entries: Array<{ key: "market" | "macro" | "correlation"; score: number; weight: number; ageMs: number }> = [];
    entries.push({ key: "market", score: marketScore, weight: this.config.marketWeight, ageMs: marketAge });
    if (typeof macroScore === "number") entries.push({ key: "macro", score: macroScore, weight: this.config.macroWeight, ageMs: macroAge });
    if (typeof corrScore === "number") entries.push({ key: "correlation", score: corrScore, weight: this.config.corrWeight, ageMs: corrAge });

    const weightSum = entries.reduce((s, x) => s + x.weight, 0);
    const finalScoreRaw = weightSum > 0 ? entries.reduce((s, x) => s + x.score * x.weight, 0) / weightSum : 0;
    const finalScore = clamp(finalScoreRaw, -1, 1);

    const activeScores = entries.map((x) => x.score);
    const variance = computeVariance(activeScores);
    const conflictIndex = clamp(Math.sqrt(Math.max(variance, 0)), 0, 1);

    const sign = finalScore > 0 ? 1 : finalScore < 0 ? -1 : 0;
    const agreeing = sign === 0 ? 0 : activeScores.filter((x) => (x > 0 ? 1 : x < 0 ? -1 : 0) === sign).length;
    const consensus = activeScores.length > 0 ? agreeing / activeScores.length : 0;

    const freshnessScore = clamp01(
      entries.reduce((s, x) => s + Math.exp(-x.ageMs / 60000), 0) / Math.max(entries.length, 1),
    );
    const reliabilityScore = 0.8;

    let confidence =
      0.5 * Math.abs(finalScore) +
      0.25 * consensus +
      0.15 * freshnessScore +
      0.1 * reliabilityScore;

    if (conflictIndex >= this.config.conflictSoft) {
      confidence -= 0.15;
    }
    if (conflictIndex >= this.config.conflictHard) {
      confidence -= 0.3;
    }
    confidence = clamp01(confidence);

    const degradedMode = entries.length < 3;
    if (degradedMode && this.config.enableDegradedMode) {
      confidence = Math.min(confidence, 0.65);
    }

    let bias: AggregationBias = "NEUTRAL";
    if (conflictIndex >= this.config.conflictHard) {
      bias = "NO_TRADE";
    } else if (finalScore >= this.config.buyThreshold) {
      bias = "BUY_BIAS";
    } else if (finalScore <= this.config.sellThreshold) {
      bias = "SELL_BIAS";
    }

    if (confidence < this.config.confidenceMin && bias !== "NO_TRADE") {
      bias = "NEUTRAL";
    }

    const components: AggregationSignalV1["components"] = {};
    for (const row of entries) {
      components[row.key] = {
        score: toRounded(row.score),
        weight: toRounded(row.weight),
        ageMs: Math.max(0, Math.floor(row.ageMs)),
      };
    }

    return {
      schemaVersion: "aggregation.signal.v1",
      runId: input.runId,
      symbol: input.symbol,
      generatedAt: now.toISOString(),
      bias,
      finalScore: toRounded(finalScore),
      confidence: toRounded(confidence),
      consensus: toRounded(consensus),
      conflictIndex: toRounded(conflictIndex),
      components,
      riskFlags: Array.from(new Set(riskFlags)),
      diagnostics: {
        activeComponents: entries.length,
        degradedMode,
        dropReasons,
      },
    };
  }
}
