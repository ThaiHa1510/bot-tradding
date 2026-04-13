import { applyCorrelation } from "../utls/helper";
import { Snapshot, evaluateCorrelation } from "../services/correlation.service";
import { GrokSentiment } from "../services/grok.service";
import type { GrokSignalV2 } from "./grok.agent";
import {
  IntradayBrokerHistory,
  MarketSnapshot,
  MergedPricePoint,
} from "../services/market.service";

type Trend = "up" | "down" | "sideway";

type NewsRisk = {
  active: boolean;
  mode: "block" | "reduce";
  factor: number;
  event?: string;
  minutesToOrFrom?: number;
};

export type AnalysisSignalV2 = {
  action: "BUY" | "SELL" | "HOLD";
  confidence: number;
  reason: string;
  riskLevel: "LOW" | "MEDIUM" | "HIGH";
};

export type Forecast15mV2 = {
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

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return clamp(value, 0, 1);
}

function estimateSlope(points: MergedPricePoint[]): number {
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

function detectTrend(points: MergedPricePoint[]): Trend {
  if (points.length < 10) return "sideway";
  const slope = estimateSlope(points);
  if (slope > 0.03) return "up";
  if (slope < -0.03) return "down";
  return "sideway";
}

function getSlice(points: MergedPricePoint[], n: number): MergedPricePoint[] {
  if (!points.length) return [];
  return points.slice(-Math.max(2, Math.min(points.length, n)));
}

function estimateRiskLevel(volatility: number): AnalysisSignalV2["riskLevel"] {
  if (volatility > 0.8) return "HIGH";
  if (volatility > 0.5) return "MEDIUM";
  return "LOW";
}

function computeExpectedValue(confidence: number, target: number, stop: number): number {
  const p = clamp01(confidence);
  const reward = Math.max(0.01, target);
  const risk = Math.max(0.01, stop);
  return round(p * reward - (1 - p) * risk, 4);
}

function buildForecast15m(
  sentiment: GrokSentiment,
  market: MarketSnapshot,
  merged: MergedPricePoint[],
): Forecast15mV2 {
  const current = merged.length ? merged[merged.length - 1].averagePrice : market.price;
  const slopePer5m = estimateSlope(getSlice(merged, 12));
  const momentum15m = slopePer5m * 3;

  const sentimentBias =
    sentiment.trend === "up"
      ? 0.12 * sentiment.confidence
      : sentiment.trend === "down"
      ? -0.12 * sentiment.confidence
      : 0;

  const expectedPrice = round(current + momentum15m + sentimentBias, 4);
  const expectedMovePct = round(((expectedPrice - current) / current) * 100, 4);
  const direction: Forecast15mV2["direction"] =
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
    reason: `v2 forecast; slope5m=${round(slopePer5m, 5)}, sentimentBias=${round(sentimentBias, 5)}`,
  };
}

function parseNewsEvents(): Array<{ name: string; hour: number; minute: number }> {
  const raw = process.env.NEWS_RISK_EVENTS_UTC || "CPI:13:30,NFP:13:30,FOMC:18:00";
  return raw
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)
    .map((row) => {
      const [name] = row.split(":", 1);
      const timePart = row.substring(name.length + 1);
      const [hh, mm] = timePart.split(":");
      return {
        name: name || "event",
        hour: Number(hh),
        minute: Number(mm),
      };
    })
    .filter((x) => Number.isFinite(x.hour) && Number.isFinite(x.minute));
}

function buildEventTime(baseNow: Date, hour: number, minute: number, dayOffset: number): Date {
  const d = new Date(baseNow);
  d.setUTCDate(baseNow.getUTCDate() + dayOffset);
  d.setUTCHours(hour, minute, 0, 0);
  return d;
}

function getNewsRiskWindow(now: Date): NewsRisk {
  const mode = ((process.env.NEWS_RISK_MODE || "reduce").toLowerCase() === "block" ? "block" : "reduce") as
    | "block"
    | "reduce";
  const factor = clamp01(Number(process.env.NEWS_RISK_CONF_FACTOR || 0.7));
  const beforeMin = Number(process.env.NEWS_RISK_BEFORE_MIN || 20);
  const afterMin = Number(process.env.NEWS_RISK_AFTER_MIN || 20);

  const events = parseNewsEvents();
  for (const e of events) {
    for (const offset of [-1, 0, 1]) {
      const t = buildEventTime(now, e.hour, e.minute, offset);
      const diffMin = (now.getTime() - t.getTime()) / 60000;
      if (diffMin >= -beforeMin && diffMin <= afterMin) {
        return {
          active: true,
          mode,
          factor,
          event: e.name,
          minutesToOrFrom: round(Math.abs(diffMin), 2),
        };
      }
    }
  }

  return {
    active: false,
    mode,
    factor,
  };
}

function isGrokSignalV2(input: any): input is GrokSignalV2 {
  return (
    !!input &&
    typeof input === "object" &&
    input.schemaVersion === "grok.signal.v2" &&
    input.symbol === "XAUUSD" &&
    !!input.signal &&
    !!input.scores &&
    !!input.lifecycle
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
    xSignals: [
      {
        actor: Array.isArray(signal.event?.actors) && signal.event.actors[0] ? signal.event.actors[0] : "grok",
        topic: signal.event?.topic || "news",
        summary: signal.event?.summary || "",
        impact:
          signal.signal.direction === "BULLISH_GOLD"
            ? "bullish"
            : signal.signal.direction === "BEARISH_GOLD"
            ? "bearish"
            : "neutral",
        confidence: clamp01(Number(signal.scores?.confidence)),
        sourceHint: signal.event?.source?.publisher || signal.event?.source?.provider || "grok",
      },
    ],
  };
}

function resolveSentimentInput(state: any): {
  sentiment: GrokSentiment;
  source: "grokSignal" | "grokSignals" | "grok" | "fallback";
  grokSignal?: GrokSignalV2;
} {
  const single = state?.grokSignal;
  if (isGrokSignalV2(single)) {
    return {
      sentiment: toLegacySentimentFromSignal(single),
      source: "grokSignal",
      grokSignal: single,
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

    const latest = list[0];
    return {
      sentiment: toLegacySentimentFromSignal(latest),
      source: "grokSignals",
      grokSignal: latest,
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

function getGrokNewsRisk(signal: GrokSignalV2 | undefined, now: Date): {
  active: boolean;
  mode: "block" | "reduce";
  factor: number;
  reason?: string;
} {
  if (!signal) {
    return {
      active: false,
      mode: "reduce",
      factor: 1,
    };
  }

  const staleAfterTs = Date.parse(signal.lifecycle?.staleAfter || "");
  if (Number.isFinite(staleAfterTs) && staleAfterTs < now.getTime()) {
    return {
      active: false,
      mode: "reduce",
      factor: 1,
      reason: "grok_signal_stale",
    };
  }

  const urgency = signal.scores?.urgency;
  const conflict = clamp01(Number(signal.scores?.conflictLevel));
  const flags = Array.isArray(signal.signal?.riskFlags) ? signal.signal.riskFlags : [];
  const hasEventRisk = flags.includes("EVENT_RISK") || flags.includes("VOLATILITY_EXPANSION");

  if (urgency === "CRITICAL" && conflict >= 0.65) {
    return {
      active: true,
      mode: "block",
      factor: 0,
      reason: "grok_critical_conflict",
    };
  }

  if (urgency === "CRITICAL" || (urgency === "HIGH" && hasEventRisk)) {
    return {
      active: true,
      mode: "reduce",
      factor: 0.8,
      reason: "grok_high_urgency",
    };
  }

  return {
    active: false,
    mode: "reduce",
    factor: 1,
  };
}

async function getCorrelationSnapshot(ctx: any): Promise<Snapshot> {
  const fromSvc = ctx.services?.correlation?.getSnapshot;
  if (typeof fromSvc === "function") {
    try {
      const snapshot = await fromSvc("M15");
      if (snapshot) return snapshot as Snapshot;
    } catch {
      // fall back to neutral snapshot
    }
  }

  return {
    timeframe: "M15",
    correlations: [
      { asset: "DXY", value: 0 },
      { asset: "SP500", value: 0 },
      { asset: "US10Y", value: 0 },
      { asset: "USDJPY", value: 0 },
    ],
    timestamp: Date.now(),
  };
}

export const analysisAgentV2 = {
  name: "analysis-agent-v2",

  async run(ctx: any) {
    const now = new Date();
    const resolved = resolveSentimentInput(ctx.state);
    const sentiment = resolved.sentiment;
    const activeGrokSignal = resolved.grokSignal;

    const market = (await ctx.services.market.getGoldSnapshot()) as MarketSnapshot;
    const intraday = (await ctx.services.market.getIntradayHistoryFromBrokers(
      "XAUUSD",
    )) as IntradayBrokerHistory;

    const merged = intraday.merged || [];
    const trend = detectTrend(getSlice(merged, 24));
    const m1Trend = detectTrend(getSlice(merged, 10));
    const slope = estimateSlope(getSlice(merged, 12));

    const tentativeAction: "BUY" | "SELL" | "HOLD" =
      trend === "up" ? "BUY" : trend === "down" ? "SELL" : "HOLD";

    const correlation = evaluateCorrelation(await getCorrelationSnapshot(ctx));
    const corrResult =
      tentativeAction === "HOLD"
        ? { valid: true, boost: 0 }
        : applyCorrelation(tentativeAction, correlation);

    const baseConfidence = clamp01(
      0.32 +
        Math.min(Math.abs(slope) * 8, 0.28) +
        sentiment.confidence * 0.28 +
        (corrResult.valid ? 0.08 : -0.08) +
        corrResult.boost,
    );

    const forecast15m = buildForecast15m(sentiment, market, merged);

    let advisorAction: "BUY" | "SELL" | "HOLD" = "HOLD";
    let advisorConfidence = 0.5;
    let analysisAdvice: any;

    if (ctx.services?.analysisModel?.advise) {
      try {
        analysisAdvice = await ctx.services.analysisModel.advise({
          symbol: "XAUUSD",
          grok: sentiment,
          market,
          forecast15m,
          signal: {
            action: tentativeAction,
            confidence: baseConfidence,
            riskLevel: estimateRiskLevel(Number(market.volatility || 0)),
          },
        });

        if (
          analysisAdvice?.action === "BUY" ||
          analysisAdvice?.action === "SELL" ||
          analysisAdvice?.action === "HOLD"
        ) {
          advisorAction = analysisAdvice.action;
        }
        if (Number.isFinite(Number(analysisAdvice?.confidence))) {
          advisorConfidence = clamp01(Number(analysisAdvice.confidence));
        }
      } catch {
        // keep defaults
      }
    }

    const voteScore = { BUY: 0, SELL: 0, HOLD: 0 };
    voteScore[tentativeAction] += baseConfidence * 0.7;
    voteScore[forecast15m.direction === "up" ? "BUY" : forecast15m.direction === "down" ? "SELL" : "HOLD"] +=
      forecast15m.confidence * 0.6;
    voteScore[advisorAction] += advisorConfidence * (analysisAdvice ? 0.8 : 0);

    const action: AnalysisSignalV2["action"] =
      voteScore.BUY > voteScore.SELL && voteScore.BUY > voteScore.HOLD
        ? "BUY"
        : voteScore.SELL > voteScore.BUY && voteScore.SELL > voteScore.HOLD
        ? "SELL"
        : "HOLD";

    let confidence = clamp01(
      action === "BUY"
        ? voteScore.BUY / Math.max(0.0001, voteScore.BUY + voteScore.SELL + voteScore.HOLD)
        : action === "SELL"
        ? voteScore.SELL / Math.max(0.0001, voteScore.BUY + voteScore.SELL + voteScore.HOLD)
        : voteScore.HOLD / Math.max(0.0001, voteScore.BUY + voteScore.SELL + voteScore.HOLD),
    );

    const minConfidence = clamp01(Number(process.env.ANALYSIS_V2_MIN_CONFIDENCE || 0.6));
    const targetPrice = Number(process.env.TRADING_TARGET_PRICE || 2.0);
    const stopPrice = Number(process.env.TRADING_INITIAL_SL_PRICE || 1.0);
    let ev = computeExpectedValue(confidence, targetPrice, stopPrice);
    const minEv = Number(process.env.ANALYSIS_V2_MIN_EV || 0.15);
    const freshness = ctx.state?.freshnessGuard;

    let finalAction = action;
    if (finalAction !== "HOLD") {
      const trendAligned =
        (finalAction === "BUY" && trend === "up" && m1Trend !== "down") ||
        (finalAction === "SELL" && trend === "down" && m1Trend !== "up");
      const qualityGate = confidence >= minConfidence && ev >= minEv;
      if (!trendAligned || !corrResult.valid || !qualityGate) {
        finalAction = "HOLD";
      }
    }

    const newsRisk = getNewsRiskWindow(now);
    if (newsRisk.active && finalAction !== "HOLD") {
      if (newsRisk.mode === "block") {
        finalAction = "HOLD";
      } else {
        confidence = clamp01(confidence * newsRisk.factor);
        ev = computeExpectedValue(confidence, targetPrice, stopPrice);
        if (confidence < minConfidence || ev < minEv) {
          finalAction = "HOLD";
        }
      }
    }

    const grokNewsRisk = getGrokNewsRisk(activeGrokSignal, now);
    if (grokNewsRisk.active && finalAction !== "HOLD") {
      if (grokNewsRisk.mode === "block") {
        finalAction = "HOLD";
      } else {
        confidence = clamp01(confidence * grokNewsRisk.factor);
        ev = computeExpectedValue(confidence, targetPrice, stopPrice);
        if (confidence < minConfidence || ev < minEv) {
          finalAction = "HOLD";
        }
      }
    }

    if (freshness?.hasStale) {
      const factor = clamp01(Number(freshness.degradeConfidenceFactor ?? 1));
      confidence = clamp01(confidence * factor);
      ev = computeExpectedValue(confidence, targetPrice, stopPrice);
      if (freshness.blockNewOrders) {
        finalAction = "HOLD";
      } else if (finalAction !== "HOLD" && (confidence < minConfidence || ev < minEv)) {
        finalAction = "HOLD";
      }
    }

    const reasonParts = [
      `trend=${trend}`,
      `m1=${m1Trend}`,
      `slope=${round(slope, 5)}`,
      `corrValid=${corrResult.valid}`,
      `corrBoost=${round(corrResult.boost, 3)}`,
      `minConf=${minConfidence}`,
      `ev=${ev}`,
      `minEv=${minEv}`,
      newsRisk.active ? `newsRisk=${newsRisk.mode}:${newsRisk.event}@${newsRisk.minutesToOrFrom}m` : undefined,
      grokNewsRisk.active ? `grokNewsRisk=${grokNewsRisk.mode}:${grokNewsRisk.reason}` : undefined,
      freshness?.hasStale ? `freshnessStale=${(freshness.staleFeeds || []).join(",")}` : undefined,
      freshness?.hasStale ? `freshnessDegrade=${round(Number(freshness.degradeConfidenceFactor || 1), 3)}` : undefined,
      freshness?.blockNewOrders ? "freshnessBlockOrders=true" : undefined,
      activeGrokSignal ? `grokDirection=${activeGrokSignal.signal.direction}` : undefined,
      activeGrokSignal ? `grokUrgency=${activeGrokSignal.scores.urgency}` : undefined,
      analysisAdvice?.reasonAppend ? `advisor=${analysisAdvice.reasonAppend}` : undefined,
      `market24h=${market.change24hPct}`,
    ];

    return {
      analysis: {
        market,
        intraday,
        forecast15m,
        signal: {
          action: finalAction,
          confidence,
          reason: reasonParts.filter(Boolean).join(" | "),
          riskLevel: estimateRiskLevel(Number(market.volatility || 0)),
        } as AnalysisSignalV2,
        diagnostics: {
          engine: "analysis-v2.2-grok-adapted",
          trend,
          m1Trend,
          slope,
          correlation,
          correlationDecision: corrResult,
          minConfidence,
          expectedValue: ev,
          minExpectedValue: minEv,
          newsRisk,
          freshness,
          grokIntegration: {
            source: resolved.source,
            hasSignal: !!activeGrokSignal,
            signalId: activeGrokSignal?.signalId,
            direction: activeGrokSignal?.signal.direction,
            urgency: activeGrokSignal?.scores.urgency,
            netBias: activeGrokSignal?.signal.netBias,
            conflictLevel: activeGrokSignal?.scores.conflictLevel,
            grokNewsRisk,
          },
          analysisAdvice,
        },
      },
    };
  },
};
