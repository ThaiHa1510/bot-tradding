import { AnalysisSignal } from "./analysis.agent";
import { GeminiTradeDecision } from "../services/gemini.service";
import { RiskAssessment } from "./risk.agent";
import { GuardrailDecision, TrailingUpdate } from "../services/execution-guardrail.service";
import { HumanReviewResult } from "../services/human-review.service";

function computeOrderSize(confidence: number): number {
  if (confidence >= 0.85) return 1.0;
  if (confidence >= 0.7) return 0.5;
  return 0.2;
}

function computeInitialStops(
  side: "BUY" | "SELL",
  entryPrice: number,
  policy?: { initialSlPrice?: number; targetPrice?: number },
) {
  const slDistance =
    Number.isFinite(Number(policy?.initialSlPrice))
      ? Number(policy?.initialSlPrice)
      : Number(process.env.TRADING_INITIAL_SL_PRICE || 1.0);
  const tpDistance =
    Number.isFinite(Number(policy?.targetPrice))
      ? Number(policy?.targetPrice)
      : Number(process.env.TRADING_TARGET_PRICE || 2.0);

  if (side === "BUY") {
    return {
      stopLoss: entryPrice - slDistance,
      takeProfit: entryPrice + tpDistance,
    };
  }

  return {
    stopLoss: entryPrice + slDistance,
    takeProfit: entryPrice - tpDistance,
  };
}

type EnsembleVote = {
  source: string;
  action: "BUY" | "SELL" | "HOLD";
  confidence: number;
  reason: string;
  weight: number;
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.max(0, Math.min(1, value));
}

function buildForecastVote(forecast: any): EnsembleVote {
  const direction = forecast?.direction;
  const action =
    direction === "up" ? "BUY" : direction === "down" ? "SELL" : "HOLD";
  return {
    source: "forecast15m",
    action,
    confidence: clamp01(Number(forecast?.confidence)),
    reason: forecast?.reason || "no forecast reason",
    weight: 0.9,
  };
}

function aggregateVotes(votes: EnsembleVote[]): GeminiTradeDecision & { trace: EnsembleVote[] } {
  const score = { BUY: 0, SELL: 0, HOLD: 0 };
  for (const v of votes) {
    const s = v.confidence * v.weight;
    score[v.action] += s;
  }

  const entries: Array<["BUY" | "SELL" | "HOLD", number]> = [
    ["BUY", score.BUY],
    ["SELL", score.SELL],
    ["HOLD", score.HOLD],
  ];
  entries.sort((a, b) => b[1] - a[1]);

  const best = entries[0][0];
  const total = score.BUY + score.SELL + score.HOLD;
  const confidence = total > 0 ? score[best] / total : 0.5;

  return {
    action: best,
    confidence: clamp01(confidence),
    reason: `ensemble(${votes.map((v) => `${v.source}:${v.action}@${v.confidence.toFixed(2)}`).join(", ")})`,
    trace: votes,
  };
}

export const tradingAgent = {
  name: "trading-agent",

  async run(ctx: any) {
    const signal = ctx.state?.analysis?.signal as AnalysisSignal;
    const market = ctx.state?.analysis?.market;
    const forecast15m = ctx.state?.analysis?.forecast15m;
    const risk = ctx.state?.risk as RiskAssessment | undefined;
    const runId = ctx.state?.meta?.runId || "n/a";

    const strategyId = ctx.state?.strategyId || "gold_v2";
    const expectedEntryPrice = Number(market?.price);
    let todayRealizedProfit = 0;

    let currentMarketPrice = expectedEntryPrice;
    if (ctx.services?.market?.getGoldSnapshot) {
      try {
        const latest = await ctx.services.market.getGoldSnapshot();
        const latestPrice = Number(latest?.price);
        if (Number.isFinite(latestPrice)) {
          currentMarketPrice = latestPrice;
        }
      } catch {
        // keep expectedEntryPrice when live refresh fails
      }
    }

    let trailingUpdates: TrailingUpdate[] = [];
    if (
      ctx.services?.guardrail?.updateTrailingStops &&
      Number.isFinite(currentMarketPrice)
    ) {
      trailingUpdates = ctx.services.guardrail.updateTrailingStops({
        symbol: "XAUUSD",
        currentPrice: currentMarketPrice,
      });
    }

    if (ctx.services?.orderManager?.monitor) {
      try {
        const monitor = await ctx.services.orderManager.monitor();
        todayRealizedProfit = Number(monitor?.summary?.realizedPnl || 0);
      } catch {
        todayRealizedProfit = 0;
      }
    }

    if (!signal || signal.action === "HOLD") {
      return {
        trading: {
          executed: false,
          reason: signal?.reason || "No actionable signal.",
          trailingUpdates,
          modelDecision: {
            action: "HOLD",
            confidence: signal?.confidence ?? 0.5,
            reason: signal?.reason || "No actionable signal.",
          },
        },
      };
    }

    const votes: EnsembleVote[] = [
      {
        source: "analysis",
        action: signal.action,
        confidence: clamp01(signal.confidence),
        reason: signal.reason,
        weight: 1,
      },
      buildForecastVote(forecast15m),
    ];

    let geminiDecision: GeminiTradeDecision = {
      action: signal.action,
      confidence: signal.confidence,
      reason: `fallback-from-analysis: ${signal.reason}`,
    };

    if (ctx.services?.tradeModel?.decideTrade) {
      try {
        const modelOut = await ctx.services.tradeModel.decideTrade({
          signal,
          market,
          symbol: "XAUUSD",
        });
        geminiDecision = {
          action: modelOut.action,
          confidence: modelOut.confidence,
          reason: modelOut.reason,
        };
        votes.push({
          source: modelOut.source || "trade-model",
          action: geminiDecision.action,
          confidence: clamp01(geminiDecision.confidence),
          reason: geminiDecision.reason,
          weight: 1.2,
        });
      } catch (error: any) {
        geminiDecision = {
          action: signal.action,
          confidence: signal.confidence,
          reason: `trade-model-error-fallback: ${error?.message || "unknown error"}`,
        };
        votes.push({
          source: "trade-model-fallback",
          action: geminiDecision.action,
          confidence: clamp01(geminiDecision.confidence),
          reason: geminiDecision.reason,
          weight: 0.7,
        });
      }
    } else if (ctx.services?.gemini?.decideTrade) {
      try {
        geminiDecision = await ctx.services.gemini.decideTrade({
          signal,
          market,
          symbol: "XAUUSD",
        });
        votes.push({
          source: "gemini",
          action: geminiDecision.action,
          confidence: clamp01(geminiDecision.confidence),
          reason: geminiDecision.reason,
          weight: 1.2,
        });
      } catch (error: any) {
        geminiDecision = {
          action: signal.action,
          confidence: signal.confidence,
          reason: `gemini-error-fallback: ${error?.message || "unknown error"}`,
        };
        votes.push({
          source: "gemini-fallback",
          action: geminiDecision.action,
          confidence: clamp01(geminiDecision.confidence),
          reason: geminiDecision.reason,
          weight: 0.7,
        });
      }
    }

    const modelDecision = aggregateVotes(votes);

    if (modelDecision.action === "HOLD") {
      return {
        trading: {
          executed: false,
          reason: modelDecision.reason,
          trailingUpdates,
          modelDecision,
        },
      };
    }

    if (risk?.blocked) {
      return {
        trading: {
          executed: false,
          reason: `Blocked by risk gate: ${risk.reasons.join(" | ")}`,
          trailingUpdates,
          modelDecision,
          risk,
        },
      };
    }

    const baseSize =
      computeOrderSize(modelDecision.confidence) * (risk?.maxSizeMultiplier ?? 1);
    const guardrail: GuardrailDecision | undefined = ctx.services?.guardrail?.evaluate
      ? ctx.services.guardrail.evaluate({
          symbol: "XAUUSD",
          side: modelDecision.action,
          requestedSize: baseSize,
          confidence: modelDecision.confidence,
          strategyId,
          expectedEntryPrice: Number.isFinite(expectedEntryPrice) ? expectedEntryPrice : undefined,
          currentMarketPrice: Number.isFinite(currentMarketPrice) ? currentMarketPrice : undefined,
          todayRealizedProfit,
        })
      : undefined;

    if (guardrail && !guardrail.allowed) {
      return {
        trading: {
          executed: false,
          reason: `Blocked by execution guardrail: ${guardrail.reasons.join(" | ")}`,
          trailingUpdates,
          modelDecision,
          risk,
          guardrail,
        },
      };
    }

    let review: HumanReviewResult | undefined;
    if (guardrail?.requireHumanReview && !ctx.services?.humanReview?.review) {
      return {
        trading: {
          executed: false,
          reason: `Blocked: human review is required by policy but human review service is unavailable (${guardrail.reviewReason || "daily profit threshold hit"})`,
          trailingUpdates,
          modelDecision,
          risk,
          guardrail,
        },
      };
    }

    if (ctx.services?.humanReview?.review) {
      review = await ctx.services.humanReview.review({
        runId,
        symbol: "XAUUSD",
        action: modelDecision.action,
        confidence: modelDecision.confidence,
        reason: modelDecision.reason,
        riskLevel: risk?.level,
        forceRequired: guardrail?.requireHumanReview === true,
        forceReason: guardrail?.reviewReason,
      });
      if (review.required && !review.approved) {
        return {
          trading: {
            executed: false,
            reason: `Blocked by human review: ${review.reason}`,
            trailingUpdates,
            modelDecision,
            risk,
            guardrail,
            review,
          },
        };
      }
    }

    const finalSize = guardrail?.adjustedSize ?? baseSize;
    const minOrderConfidence = Number(process.env.ORDER_MIN_CONFIDENCE || 0.8);
    if (modelDecision.confidence < minOrderConfidence) {
      return {
        trading: {
          executed: false,
          reason: `Blocked by order confidence gate: ${modelDecision.confidence.toFixed(3)} < ${minOrderConfidence.toFixed(3)}`,
          trailingUpdates,
          modelDecision,
          risk,
          guardrail,
          review,
        },
      };
    }

    const sltp = computeInitialStops(
      modelDecision.action,
      currentMarketPrice,
      guardrail?.policy,
    );
    let order: any;

    let managedOrder: any;
    if (ctx.services?.orderManager?.placeOrder) {
      managedOrder = await ctx.services.orderManager.placeOrder({
        symbol: "XAUUSD",
        type: modelDecision.action,
        lot: finalSize,
        sl: sltp.stopLoss,
        tp: sltp.takeProfit,
        confidence: modelDecision.confidence,
        reason: modelDecision.reason,
        runId,
        strategyId,
      });

      const status = managedOrder?.status;
      if (status === "REJECTED" || status === "CANCELLED" || status === "CLOSED") {
        return {
          trading: {
            executed: false,
            reason: `Blocked by order manager: ${managedOrder?.review?.reason || managedOrder?.status || "unknown"}`,
            trailingUpdates,
            modelDecision,
            risk,
            guardrail,
            review,
            managedOrder,
          },
        };
      }

      if (managedOrder?.brokerOrder) {
        order = managedOrder.brokerOrder;
      } else {
        order = {
          id: managedOrder?.commandId || managedOrder?.id || `ord_${Date.now()}`,
          symbol: "XAUUSD",
          side: modelDecision.action,
          size: finalSize,
          status: status || "SENT",
          executedAt: new Date().toISOString(),
        };
      }
    } else {
      order = await ctx.services.broker.placeOrder({
        symbol: "XAUUSD",
        side: modelDecision.action,
        size: finalSize,
        reason: modelDecision.reason,
      });
    }

    if (
      ctx.services?.guardrail?.commit &&
      (!managedOrder || managedOrder?.status === "FILLED")
    ) {
      const entryPrice = Number.isFinite(currentMarketPrice)
        ? currentMarketPrice
        : Number.isFinite(expectedEntryPrice)
        ? expectedEntryPrice
        : undefined;

      ctx.services.guardrail.commit({
        symbol: "XAUUSD",
        side: modelDecision.action,
        strategyId,
        size: finalSize,
        entryPrice,
        stopLoss: sltp.stopLoss,
        takeProfit: sltp.takeProfit,
        executedAt: order.executedAt,
      });
    }

    return {
      trading: {
        executed: true,
        order,
        trailingUpdates,
        modelDecision,
        risk,
        guardrail,
        review,
        managedOrder,
        reason: modelDecision.reason,
      },
    };
  },
};
