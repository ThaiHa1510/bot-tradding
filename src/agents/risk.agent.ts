import { AnalysisSignal, Forecast15m } from "./analysis.agent";

export type RiskAssessment = {
  blocked: boolean;
  level: "LOW" | "MEDIUM" | "HIGH";
  reasons: string[];
  maxSizeMultiplier: number;
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export const riskAgent = {
  name: "risk-agent",

  async run(ctx: any) {
    const signal = ctx.state?.analysis?.signal as AnalysisSignal | undefined;
    const forecast15m = ctx.state?.analysis?.forecast15m as Forecast15m | undefined;
    const market = ctx.state?.analysis?.market;
    const freshness = ctx.state?.freshnessGuard;

    const reasons: string[] = [];
    let level: RiskAssessment["level"] = signal?.riskLevel || "MEDIUM";
    let blocked = false;
    let maxSizeMultiplier = 1;

    if (!signal) {
      blocked = true;
      level = "HIGH";
      reasons.push("Missing analysis signal.");
    }

    const vol = Number(market?.volatility ?? 1);
    if (vol > 0.9) {
      level = "HIGH";
      blocked = true;
      reasons.push(`Volatility too high (${vol}).`);
    } else if (vol > 0.6) {
      level = level === "HIGH" ? "HIGH" : "MEDIUM";
      maxSizeMultiplier = Math.min(maxSizeMultiplier, 0.5);
      reasons.push(`Volatility elevated (${vol}), reducing size.`);
    }

    const forecastConf = Number(forecast15m?.confidence ?? 0.5);
    if (forecast15m && forecastConf < 0.45) {
      maxSizeMultiplier = Math.min(maxSizeMultiplier, 0.4);
      reasons.push(`Forecast confidence is low (${forecastConf}).`);
    }

    if (
      signal &&
      forecast15m &&
      signal.action !== "HOLD" &&
      ((signal.action === "BUY" && forecast15m.direction === "down") ||
        (signal.action === "SELL" && forecast15m.direction === "up"))
    ) {
      blocked = true;
      level = "HIGH";
      reasons.push("Signal direction conflicts with 15m forecast.");
    }

    if (signal?.confidence !== undefined && signal.confidence < 0.55) {
      maxSizeMultiplier = Math.min(maxSizeMultiplier, 0.5);
      reasons.push(`Signal confidence is modest (${signal.confidence}).`);
    }

    if (freshness?.hasStale) {
      const staleFeeds = Array.isArray(freshness.staleFeeds) ? freshness.staleFeeds.join(",") : "unknown";
      reasons.push(`Data feed stale (${staleFeeds}).`);
      if (freshness.blockNewOrders) {
        blocked = true;
        level = "HIGH";
        reasons.push("Freshness guard blocks new orders.");
      } else {
        maxSizeMultiplier = Math.min(maxSizeMultiplier, 0.5);
        reasons.push(
          `Freshness guard degrade factor=${Number(freshness.degradeConfidenceFactor ?? 1).toFixed(2)}.`,
        );
      }
    }

    if (!reasons.length) {
      reasons.push("Risk checks passed.");
    }

    const risk: RiskAssessment = {
      blocked,
      level,
      reasons,
      maxSizeMultiplier: clamp(maxSizeMultiplier, 0.1, 1),
    };

    return { risk };
  },
};
