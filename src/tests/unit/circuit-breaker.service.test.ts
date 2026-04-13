import assert from "node:assert/strict";
import test from "node:test";

import { CircuitBreakerService } from "../../services/circuit-breaker.service";

test("CircuitBreaker: pauses on consecutive loss threshold and recovers after TTL", () => {
  let nowMs = 1_000_000;
  const breaker = new CircuitBreakerService(
    {
      enabled: true,
      pauseTtlMs: 200,
      consecutiveLossThreshold: 3,
    },
    () => nowMs,
  );

  breaker.recordTradeClosed(-1);
  breaker.recordTradeClosed(-2);
  assert.equal(breaker.canPlaceOrder().allowed, true);

  breaker.recordTradeClosed(-3);
  assert.equal(breaker.canPlaceOrder().allowed, false);
  const paused = breaker.getState();
  assert.equal(paused.freezeMode, "AUTO");
  assert.equal(typeof paused.freezeReason, "string");
  assert.equal(typeof paused.frozenAt, "string");
  assert.equal(typeof paused.expiresAt, "string");

  nowMs += 199;
  assert.equal(breaker.canPlaceOrder().allowed, false);

  nowMs += 2;
  assert.equal(breaker.canPlaceOrder().allowed, true);
});

test("CircuitBreaker: pauses on execution error burst", () => {
  let nowMs = 2_000_000;
  const breaker = new CircuitBreakerService(
    {
      enabled: true,
      pauseTtlMs: 300,
      executionErrorBurstThreshold: 3,
      executionErrorWindowMs: 1_000,
    },
    () => nowMs,
  );

  breaker.recordExecutionResult(false);
  nowMs += 100;
  breaker.recordExecutionResult(false);
  assert.equal(breaker.canPlaceOrder().allowed, true);

  nowMs += 100;
  breaker.recordExecutionResult(false);
  const state = breaker.getState();
  assert.equal(state.mode, "PAUSED");
  assert.equal(state.trigger, "EXECUTION_ERROR_BURST");
  assert.equal(breaker.canPlaceOrder().allowed, false);
});

test("CircuitBreaker: avoids sensitive trigger by requiring abnormal market burst", () => {
  let nowMs = 3_000_000;
  const breaker = new CircuitBreakerService(
    {
      enabled: true,
      pauseTtlMs: 300,
      slippageThreshold: 0.2,
      spreadThreshold: 0.5,
      marketAbnormalBurstThreshold: 2,
      marketAbnormalWindowMs: 1_000,
    },
    () => nowMs,
  );

  breaker.recordMarketQuality({ slippage: 0.25 });
  assert.equal(breaker.canPlaceOrder().allowed, true);

  nowMs += 50;
  breaker.recordMarketQuality({ spread: 0.6 });
  const state = breaker.getState();
  assert.equal(state.mode, "PAUSED");
  assert.equal(state.trigger, "SPREAD_SLIPPAGE_ABNORMAL");
  assert.equal(breaker.canPlaceOrder().allowed, false);
});

test("CircuitBreaker Day6: manual freeze requires manual unfreeze", () => {
  let nowMs = 4_000_000;
  const breaker = new CircuitBreakerService(
    {
      enabled: true,
      pauseTtlMs: 200,
    },
    () => nowMs,
  );

  breaker.freezeManual("operator_manual_freeze", 100);
  assert.equal(breaker.canPlaceOrder().allowed, false);
  let state = breaker.getState();
  assert.equal(state.freezeMode, "MANUAL");
  assert.equal(state.mode, "PAUSED");

  nowMs += 500;
  assert.equal(breaker.canPlaceOrder().allowed, false);

  breaker.resume("operator_manual_unfreeze");
  state = breaker.getState();
  assert.equal(state.mode, "RUNNING");
  assert.equal(state.freezeMode, null);
});

test("CircuitBreaker Day6: auto unfreeze requires healthy check", () => {
  let nowMs = 5_000_000;
  const breaker = new CircuitBreakerService(
    {
      enabled: true,
      pauseTtlMs: 100,
      requireHealthyForAutoUnfreeze: true,
      executionErrorBurstThreshold: 1,
    },
    () => nowMs,
  );

  breaker.setHealthStatus({ healthy: false, reason: "market_feed_stale" });
  breaker.recordExecutionResult(false);
  assert.equal(breaker.canPlaceOrder().allowed, false);

  nowMs += 101;
  assert.equal(breaker.canPlaceOrder().allowed, false);
  let state = breaker.getState();
  assert.equal(state.mode, "PAUSED");
  assert.equal(state.autoUnfreezeBlockedReason, "market_feed_stale");

  breaker.setHealthStatus({ healthy: true, reason: "health_recovered" });
  assert.equal(breaker.canPlaceOrder().allowed, true);
  state = breaker.getState();
  assert.equal(state.mode, "RUNNING");
});
