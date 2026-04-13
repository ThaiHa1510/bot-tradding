import assert from "node:assert/strict";
import test from "node:test";

import { riskAgent } from "../../agents/risk.agent";

test("riskAgent blocks when freshness guard requires block", async () => {
  const out = await riskAgent.run({
    state: {
      analysis: {
        signal: {
          action: "BUY",
          confidence: 0.82,
          riskLevel: "LOW",
        },
        forecast15m: {
          direction: "up",
          confidence: 0.7,
        },
        market: {
          volatility: 0.3,
        },
      },
      freshnessGuard: {
        hasStale: true,
        staleFeeds: ["market", "correlation"],
        blockNewOrders: true,
        degradeConfidenceFactor: 0.6,
      },
    },
  });

  assert.equal(out.risk.blocked, true);
  assert.equal(out.risk.level, "HIGH");
  assert.ok(out.risk.reasons.some((x: string) => x.includes("Freshness guard blocks new orders")));
});

test("riskAgent reduces size when stale but block is disabled", async () => {
  const out = await riskAgent.run({
    state: {
      analysis: {
        signal: {
          action: "BUY",
          confidence: 0.82,
          riskLevel: "LOW",
        },
        forecast15m: {
          direction: "up",
          confidence: 0.7,
        },
        market: {
          volatility: 0.3,
        },
      },
      freshnessGuard: {
        hasStale: true,
        staleFeeds: ["grok"],
        blockNewOrders: false,
        degradeConfidenceFactor: 0.8,
      },
    },
  });

  assert.equal(out.risk.blocked, false);
  assert.ok(out.risk.maxSizeMultiplier <= 0.5);
  assert.ok(out.risk.reasons.some((x: string) => x.includes("Data feed stale")));
});
