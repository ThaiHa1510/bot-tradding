import assert from "node:assert/strict";
import test from "node:test";

import { ExecutionGuardrailService } from "../../services/execution-guardrail.service";

function withEnv(vars: Record<string, string>, fn: () => void) {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    process.env[k] = v;
  }
  try {
    fn();
  } finally {
    for (const k of Object.keys(vars)) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

test("ExecutionGuardrailService resolves policy by strategy map", () => {
  withEnv(
    {
      TRADING_GUARDRAIL_POLICY: "default",
      TRADING_GUARDRAIL_STRATEGY_MAP: "gold_v2:conservative",
      TRADING_GUARDRAIL_POLICIES_JSON: JSON.stringify({
        conservative: {
          minConfidence: 0.9,
          maxTradesPerDay: 3,
          maxNotionalSizePerDay: 2,
        },
      }),
    },
    () => {
      const svc = new ExecutionGuardrailService();
      const out = svc.evaluate({
        symbol: "XAUUSD",
        side: "BUY",
        requestedSize: 1,
        confidence: 0.8,
        strategyId: "gold_v2",
      });

      assert.equal(out.policyName, "conservative");
      assert.equal(out.allowed, false);
      assert.match(out.reasons.join(" | "), /confidence/i);
    },
  );
});

test("ExecutionGuardrailService keeps backward-compatible default policy", () => {
  withEnv(
    {
      TRADING_GUARDRAIL_POLICY: "default",
      TRADING_MAX_ORDER_SIZE: "0.5",
      TRADING_MIN_CONFIDENCE: "0.6",
      TRADING_GUARDRAIL_STRATEGY_MAP: "",
      TRADING_GUARDRAIL_POLICIES_JSON: "",
    },
    () => {
      const svc = new ExecutionGuardrailService();
      const out = svc.evaluate({
        symbol: "XAUUSD",
        side: "BUY",
        requestedSize: 1,
        confidence: 0.7,
      });

      assert.equal(out.policyName, "default");
      assert.equal(out.allowed, true);
      assert.equal(out.adjustedSize, 0.5);
    },
  );
});

test("ExecutionGuardrailService forces human review when daily profit threshold is reached", () => {
  withEnv(
    {
      TRADING_GUARDRAIL_POLICY: "default",
      TRADING_MAX_DAILY_PROFIT_BEFORE_REVIEW: "100",
      TRADING_GUARDRAIL_STRATEGY_MAP: "",
      TRADING_GUARDRAIL_POLICIES_JSON: "",
    },
    () => {
      const svc = new ExecutionGuardrailService();
      const out = svc.evaluate({
        symbol: "XAUUSD",
        side: "BUY",
        requestedSize: 0.2,
        confidence: 0.9,
        todayRealizedProfit: 120,
      });

      assert.equal(out.allowed, true);
      assert.equal(out.requireHumanReview, true);
      assert.match(String(out.reviewReason || ""), /daily profit reached/i);
    },
  );
});

test("ExecutionGuardrailService supports TP/SL distance overrides in policy", () => {
  withEnv(
    {
      TRADING_GUARDRAIL_POLICY: "default",
      TRADING_GUARDRAIL_STRATEGY_MAP: "gold_v2:two_price_tp",
      TRADING_GUARDRAIL_POLICIES_JSON: JSON.stringify({
        two_price_tp: {
          targetPrice: 2.0,
          initialSlPrice: 1.0,
        },
      }),
    },
    () => {
      const svc = new ExecutionGuardrailService();
      const out = svc.evaluate({
        symbol: "XAUUSD",
        side: "BUY",
        requestedSize: 0.2,
        confidence: 0.9,
        strategyId: "gold_v2",
      });

      assert.equal(out.policyName, "two_price_tp");
      assert.equal(out.policy.targetPrice, 2);
      assert.equal(out.policy.initialSlPrice, 1);
    },
  );
});
