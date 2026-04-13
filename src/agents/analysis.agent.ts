import { GrokSentiment } from "../services/grok.service";
import type { GrokSignalV2 } from "./grok.agent";
import {
  IntradayBrokerHistory,
  MarketSnapshot,
  MergedPricePoint,
} from "../services/market.service";

export type AnalysisSignal = {
  action: "BUY" | "SELL" | "HOLD";
  confidence: number;
  reason: string;
  riskLevel: "LOW" | "MEDIUM" | "HIGH";
};

export type Forecast15m = {
  horizonMinutes: 15;
  expectedPrice: number;
  expectedMovePct: number;
  direction: "up" | "down" | "sideway";
  confidence: number;
  reason: string;
};

function round(value: number, digits: number = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.max(0, Math.min(1, value));
}

function isGrokSignalV2(input: any): input is GrokSignalV2 {
  return (
    !!input &&
    typeof input === "object" &&
    input.schemaVersion === "grok.signal.v2" &&
    input.symbol === "XAUUSD" &&
    !!input.signal &&
    !!input.scores
  );
}

function toLegacySentimentFromSignal(signal: GrokSignalV2): GrokSentiment {
  const trend: GrokSentiment["trend"] =
    signal.signal.direction === "BULLISH_GOLD"
      ? "up"
      : signal.signal.direction === "BEARISH_GOLD"
      ? "down"
      : "sideway";

  return {
    trend,
    confidence: clamp01(Number(signal.scores?.confidence)),
    reason: signal.event?.summary || "grokSignal",
    keyDrivers: [signal.event?.topic || "UNKNOWN_TOPIC"],
    riskFlags: Array.isArray(signal.signal?.riskFlags) ? signal.signal.riskFlags : [],
  };
}

function resolveSentimentInput(state: any): { sentiment: GrokSentiment; source: string } {
  const single = state?.grokSignal;
  if (isGrokSignalV2(single)) {
    return {
      sentiment: toLegacySentimentFromSignal(single),
      source: "grokSignal",
    };
  }

  const list = Array.isArray(state?.grokSignals)
    ? state.grokSignals.filter((x: any) => isGrokSignalV2(x))
    : [];
  if (list.length) {
    list.sort((a: GrokSignalV2, b: GrokSignalV2) => {
      const ta = Date.parse(a.publishedAt || "") || 0;
      const tb = Date.parse(b.publishedAt || "") || 0;
      return tb - ta;
    });
    return {
      sentiment: toLegacySentimentFromSignal(list[0]),
      source: "grokSignals",
    };
  }

  if (state?.grok) {
    return {
      sentiment: state.grok as GrokSentiment,
      source: "grok",
    };
  }

  return {
    sentiment: {
      trend: "sideway",
      confidence: 0.5,
      reason: "missing sentiment",
      xSignals: [],
      keyDrivers: [],
      riskFlags: [],
    },
    source: "fallback",
  };
}

export function buildSignal(sentiment: GrokSentiment, market: MarketSnapshot): AnalysisSignal {
  let action: AnalysisSignal["action"] = "HOLD";

  if (sentiment.trend === "up" && sentiment.confidence >= 0.65 && market.change24hPct >= 0) {
    action = "BUY";
  } else if (sentiment.trend === "down" && sentiment.confidence >= 0.65 && market.change24hPct <= 0) {
    action = "SELL";
  }

  const riskLevel: AnalysisSignal["riskLevel"] =
    market.volatility > 0.8 ? "HIGH" : market.volatility > 0.5 ? "MEDIUM" : "LOW";

  return {
    action,
    confidence: sentiment.confidence,
    reason: `${sentiment.reason} | market change=${market.change24hPct}% | vol=${market.volatility}`,
    riskLevel,
  };
}

export function estimateSlope(points: MergedPricePoint[]): number {
  if (points.length < 2) return 0;
  const recent = points.slice(-12);
  const n = recent.length;

  const ys = recent.map((p) => p.averagePrice);
  const xs = recent.map((_, i) => i);
  const xMean = xs.reduce((s, x) => s + x, 0) / n;
  const yMean = ys.reduce((s, y) => s + y, 0) / n;

  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - xMean;
    const dy = ys[i] - yMean;
    num += dx * dy;
    den += dx * dx;
  }
  if (den === 0) return 0;
  return num / den;
}

export function predictNext15m(
  sentiment: GrokSentiment,
  market: MarketSnapshot,
  history: IntradayBrokerHistory,
): Forecast15m {
  const merged = history.merged;
  const current = merged.length ? merged[merged.length - 1].averagePrice : market.price;

  const slopePer5m = estimateSlope(merged);
  const momentum15m = slopePer5m * 3;

  const sentimentBias =
    sentiment.trend === "up"
      ? 0.12 * sentiment.confidence
      : sentiment.trend === "down"
      ? -0.12 * sentiment.confidence
      : 0;

  const expectedPrice = round(current + momentum15m + sentimentBias, 4);
  const expectedMovePct = round(((expectedPrice - current) / current) * 100, 4);

  const direction: Forecast15m["direction"] =
    Math.abs(expectedMovePct) < 0.03 ? "sideway" : expectedMovePct > 0 ? "up" : "down";

  const confidence = clamp01(
    0.45 + Math.min(Math.abs(expectedMovePct) / 0.2, 0.25) + sentiment.confidence * 0.3,
  );

  return {
    horizonMinutes: 15,
    expectedPrice,
    expectedMovePct,
    direction,
    confidence,
    reason: `forecast15m from intraday broker history + sentiment; slope5m=${round(slopePer5m, 5)}, sentimentBias=${round(sentimentBias, 5)}`,
  };
}

export const analysisAgent = {
  name: "analysis-agent",

  async run(ctx: any) {
    const resolved = resolveSentimentInput(ctx.state);
    const sentiment = resolved.sentiment;

    const market = await ctx.services.market.getGoldSnapshot();
    const intraday = await ctx.services.market.getIntradayHistoryFromBrokers("XAUUSD");
    const signal = buildSignal(sentiment, market);
    const forecast15m = predictNext15m(sentiment, market, intraday);

    return {
      analysis: {
        market,
        intraday,
        forecast15m,
        signal: {
          ...signal,
          reason: `${signal.reason} | sentimentSource=${resolved.source}`,
        },
      },
    };
  },
};
