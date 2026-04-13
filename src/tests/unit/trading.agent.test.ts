import assert from "node:assert/strict";
import test from "node:test";

import { tradingAgent } from "../../agents/trading.agent";

test("tradingAgent falls back when gemini fails and still executes via broker", async () => {
  const ctx = {
    state: {
      meta: { runId: "run-test" },
      analysis: {
        market: { price: 2360 },
        forecast15m: {
          direction: "up",
          confidence: 0.72,
          reason: "upward slope",
        },
        signal: {
          action: "BUY",
          confidence: 0.75,
          reason: "analysis says buy",
          riskLevel: "MEDIUM",
        },
      },
      risk: {
        blocked: false,
        level: "MEDIUM",
        reasons: [],
        maxSizeMultiplier: 1,
      },
    },
    services: {
      gemini: {
        decideTrade: async () => {
          throw new Error("gemini down");
        },
      },
      guardrail: {
        evaluate: () => ({ allowed: true, adjustedSize: 0.5, reasons: [] }),
        commit: () => undefined,
      },
      humanReview: {
        review: async () => ({ required: false, approved: true, reason: "not required" }),
      },
      broker: {
        placeOrder: async (input: any) => ({
          id: "ord_1",
          symbol: input.symbol,
          side: input.side,
          size: input.size,
          status: "FILLED",
          executedAt: new Date().toISOString(),
        }),
      },
    },
  };

  const result = await tradingAgent.run(ctx);

  assert.equal(result.trading.executed, true);
  assert.equal(result.trading.order.side, "BUY");
  assert.match(result.trading.modelDecision.reason, /gemini-fallback/);
});
