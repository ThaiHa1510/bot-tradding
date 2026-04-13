import assert from "node:assert/strict";
import test from "node:test";

import { AggregationService } from "../../services/aggregation.service";

const originalEnv = { ...process.env };

test("AggregationService returns BUY_BIAS with strong aligned components", () => {
  process.env = {
    ...originalEnv,
    AGG_CONFIDENCE_MIN: "0.5",
    AGG_BUY_THRESHOLD: "0.2",
    AGG_SELL_THRESHOLD: "0.2",
  };

  const svc = AggregationService.fromEnv();
  const out = svc.evaluate({
    runId: "run_1",
    symbol: "XAUUSD",
    market: {
      trend: "up",
      signalStrength: 0.9,
      timestamp: new Date().toISOString(),
    },
    grokSignal: {
      signal: {
        direction: "BULLISH_GOLD",
        riskFlags: ["EVENT_RISK"],
      },
      scores: {
        impactScore: 0.9,
        confidence: 0.95,
        relevanceScore: 0.9,
      },
      lifecycle: {
        staleAfter: new Date(Date.now() + 5 * 60_000).toISOString(),
      },
      publishedAt: new Date().toISOString(),
    } as any,
    correlation: {
      timeframe: "M15",
      timestamp: Date.now(),
      correlations: [
        { asset: "DXY", value: -0.6 },
        { asset: "SP500", value: -0.2 },
        { asset: "US10Y", value: -0.4 },
        { asset: "USDJPY", value: -0.3 },
      ],
    },
  });

  assert.equal(out.schemaVersion, "aggregation.signal.v1");
  assert.equal(out.bias, "BUY_BIAS");
  assert.ok(out.finalScore > 0);
  assert.ok(out.confidence >= 0.5);
  assert.ok(Array.isArray(out.riskFlags));
});

test("AggregationService degrades and caps confidence when components missing", () => {
  process.env = {
    ...originalEnv,
    AGG_CONFIDENCE_MIN: "0.2",
    AGG_ENABLE_DEGRADED_MODE: "true",
  };

  const svc = AggregationService.fromEnv();
  const out = svc.evaluate({
    runId: "run_2",
    symbol: "XAUUSD",
    market: {
      trend: "up",
      signalStrength: 0.8,
      timestamp: new Date().toISOString(),
    },
  });

  assert.equal(out.diagnostics.degradedMode, true);
  assert.ok(out.confidence <= 0.65);
  assert.ok(out.diagnostics.dropReasons.includes("macro_missing"));
  assert.ok(out.diagnostics.dropReasons.includes("correlation_missing"));
});
