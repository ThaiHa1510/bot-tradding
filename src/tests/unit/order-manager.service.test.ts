import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { OrderManagerService } from "../../services/order-manager.service";

const originalEnv = { ...process.env };

beforeEach(() => {
  process.env = { ...originalEnv };
});

afterEach(() => {
  process.env = { ...originalEnv };
});

function createDeps(initialPrice: number = 2030) {
  const brokerCalls: any[] = [];
  const state = { price: initialPrice };

  const broker = {
    placeOrder: async (input: any) => {
      brokerCalls.push(input);
      return {
        id: `ord_${brokerCalls.length}`,
        symbol: input.symbol,
        side: input.side,
        size: input.size,
        status: "FILLED",
        executedAt: new Date().toISOString(),
      };
    },
  };

  const market = {
    getGoldSnapshot: async () => ({
      symbol: "XAUUSD",
      price: state.price,
      change24hPct: 0.2,
      volatility: 0.4,
      timestamp: new Date().toISOString(),
    }),
  };

  return {
    broker,
    market,
    brokerCalls,
    setPrice: (price: number) => {
      state.price = price;
    },
  };
}

test("OMS Phase1: reject when confidence < 0.8", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  const { broker, market } = createDeps();
  const oms = new OrderManagerService(broker as any, market as any);

  const out = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.1,
    confidence: 0.79,
  });

  assert.equal(out.status, "REJECTED");
  assert.match(out.review.reason, /< 0.800/);
});

test("OMS Phase1: auto mode executes directly", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "direct";
  const { broker, market, brokerCalls } = createDeps(2035);
  const oms = new OrderManagerService(broker as any, market as any);

  const out = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.1,
    confidence: 0.9,
    tp: 2050,
    sl: 2020,
  });

  assert.equal(out.status, "FILLED");
  assert.equal(out.entryPrice, 2035);
  assert.equal(brokerCalls.length, 1);
});

test("OMS Phase1: manual mode creates pending then approve executes", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "manual";
  process.env.ORDER_EXECUTION_MODE = "direct";
  const { broker, market, brokerCalls } = createDeps(2040);
  const oms = new OrderManagerService(broker as any, market as any);

  const pending = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "SELL",
    lot: 0.2,
    confidence: 0.9,
  });
  assert.equal(pending.status, "PENDING");
  assert.equal(brokerCalls.length, 0);

  const approved = await oms.approveOrder(pending.id);
  assert.equal(approved.status, "FILLED");
  assert.equal(approved.entryPrice, 2040);
  assert.equal(brokerCalls.length, 1);
});

test("OMS Phase1: manual mode reject pending", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "manual";
  const { broker, market } = createDeps();
  const oms = new OrderManagerService(broker as any, market as any);

  const pending = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.1,
    confidence: 0.88,
  });

  const rejected = oms.rejectOrder(pending.id, "manual reject");
  assert.equal(rejected.status, "REJECTED");
  assert.equal(rejected.closeReason, "manual reject");
});

test("OMS bridge mode: does not call broker adapter on place order", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";
  const { broker, market, brokerCalls } = createDeps(2033);
  const oms = new OrderManagerService(broker as any, market as any);

  const out = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.1,
    confidence: 0.9,
  });

  assert.equal(out.status, "APPROVED");
  assert.equal(brokerCalls.length, 0);
  assert.equal(out.brokerOrder, undefined);
});

test("OMS Phase2: bridge lifecycle APPROVED -> SENT -> FILLED -> CLOSED", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";
  const { broker, market, brokerCalls } = createDeps(2044);
  const oms = new OrderManagerService(broker as any, market as any);

  const created = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "SELL",
    lot: 0.2,
    confidence: 0.92,
  });
  assert.equal(created.status, "APPROVED");
  assert.equal(brokerCalls.length, 0);

  const sent = oms.markSent(created.id, "cmd_1");
  assert.equal(sent.status, "SENT");
  assert.equal(sent.commandId, "cmd_1");

  const filled = oms.markFilled(created.id, { fillPrice: 2044.2, brokerOrderId: "ord_1" });
  assert.equal(filled.status, "FILLED");
  assert.equal(filled.entryPrice, 2044.2);

  const closed = oms.closeOrder(created.id, 2043.2, "manual close");
  assert.equal(closed.status, "CLOSED");
  assert.equal(typeof closed.realizedPnl, "number");
});

test("OMS Phase2: preserves runId for persistence", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";
  const { broker, market } = createDeps(2044);
  const oms = new OrderManagerService(broker as any, market as any);

  const out = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.1,
    confidence: 0.9,
    runId: "run_20260321_001",
  });

  assert.equal(out.runId, "run_20260321_001");
});

test("OMS Phase3 Risk: reject when max open positions is reached", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";
  process.env.RISK_MAX_OPEN_POSITIONS = "1";
  const { broker, market } = createDeps(2040);
  const oms = new OrderManagerService(broker as any, market as any);

  const first = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.1,
    confidence: 0.9,
  });
  assert.equal(first.status, "APPROVED");

  const second = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "SELL",
    lot: 0.1,
    confidence: 0.9,
  });
  assert.equal(second.status, "REJECTED");
  assert.match(second.review.reason, /risk_block: open_positions/i);
});

test("OMS Phase3 Risk: reject duplicate signal within window", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";
  process.env.RISK_DUPLICATE_WINDOW_SEC = "10";
  const { broker, market } = createDeps(2040);
  const oms = new OrderManagerService(broker as any, market as any);

  const first = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.1,
    confidence: 0.9,
  });
  assert.equal(first.status, "APPROVED");

  const second = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.1,
    confidence: 0.92,
  });
  assert.equal(second.status, "REJECTED");
  assert.match(second.review.reason, /risk_block: duplicate_signal/i);
});

test("OMS Phase3 Risk: allow same signal after duplicate window passes", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";
  process.env.RISK_DUPLICATE_WINDOW_SEC = "0.01";
  const { broker, market } = createDeps(2040);
  const oms = new OrderManagerService(broker as any, market as any);

  const first = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.1,
    confidence: 0.9,
  });
  assert.equal(first.status, "APPROVED");

  await new Promise((resolve) => setTimeout(resolve, 25));

  const second = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.1,
    confidence: 0.9,
  });
  assert.equal(second.status, "APPROVED");
});

test("OMS Phase3 Risk: reject when daily realized loss exceeds max", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";
  process.env.RISK_DAILY_MAX_LOSS = "5";
  process.env.RISK_DUPLICATE_WINDOW_SEC = "0";
  const { broker, market } = createDeps(2040);
  const oms = new OrderManagerService(broker as any, market as any);

  const first = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.1,
    confidence: 0.95,
  });
  assert.equal(first.status, "APPROVED");

  oms.markSent(first.id, "cmd_loss");
  oms.markFilled(first.id, { fillPrice: 2040 });
  const closed = oms.closeOrder(first.id, 2039, "force loss");
  assert.equal(closed.status, "CLOSED");
  assert.ok((closed.realizedPnl || 0) < 0);

  const second = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "SELL",
    lot: 0.1,
    confidence: 0.95,
  });
  assert.equal(second.status, "REJECTED");
  assert.match(second.review.reason, /risk_block: daily_loss/i);
});

test("OMS Phase4 Monitoring: summary includes advanced metrics", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";
  process.env.RISK_DUPLICATE_WINDOW_SEC = "0";
  const { broker, market, setPrice } = createDeps(2000);
  const oms = new OrderManagerService(broker as any, market as any);

  const order = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.2,
    confidence: 0.9,
  });
  oms.markSent(order.id, "cmd_10");
  oms.markFilled(order.id, { fillPrice: 2000 });

  setPrice(2001);
  const monitor = await oms.monitor();

  assert.equal(monitor.summary.openOrders, 1);
  assert.ok(monitor.summary.exposureLots > 0);
  assert.equal(typeof monitor.summary.maxDrawdown, "number");
  assert.equal(typeof monitor.summary.equityPeak, "number");
  assert.equal(typeof monitor.summary.profitFactor, "number");
});

test("OMS Phase5 Advanced: partial close and trailing stop are applied", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";
  process.env.RISK_DUPLICATE_WINDOW_SEC = "0";
  process.env.ORDER_PARTIAL_CLOSE_TRIGGER_PRICE = "1.0";
  process.env.ORDER_PARTIAL_CLOSE_RATIO = "0.5";
  process.env.ORDER_TRAILING_TRIGGER_PRICE = "1.5";
  const { broker, market, setPrice } = createDeps(2000);
  const oms = new OrderManagerService(broker as any, market as any);

  const order = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.2,
    confidence: 0.95,
  });
  oms.markSent(order.id, "cmd_adv_1");
  oms.markFilled(order.id, { fillPrice: 2000 });

  setPrice(2001.6);
  await oms.monitor();

  const afterManage = oms.getOrder(order.id)!;
  assert.equal(afterManage.partialCloseDone, true);
  assert.equal(afterManage.trailingStopActivated, true);
  assert.equal(afterManage.sl, 2000);
  assert.ok((afterManage.partialClosedLot || 0) > 0);
  assert.ok(afterManage.lot < 0.2);
  assert.ok((afterManage.realizedPnl || 0) > 0);

  setPrice(2000);
  await oms.monitor();
  const closed = oms.getOrder(order.id)!;
  assert.equal(closed.status, "CLOSED");
});

test("OMS Phase5 Advanced: voting gate rejects low-vote signals", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";
  process.env.RISK_DUPLICATE_WINDOW_SEC = "0";
  process.env.ORDER_MULTI_AGENT_VOTING_ENABLED = "true";
  process.env.ORDER_MULTI_AGENT_MIN_VOTES = "2";
  const { broker, market } = createDeps(2000);
  const oms = new OrderManagerService(broker as any, market as any);

  const rejected = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.1,
    confidence: 0.92,
    votes: { buy: 1, sell: 0, hold: 0 },
  });
  assert.equal(rejected.status, "REJECTED");
  assert.match(rejected.review.reason, /vote_gate/i);

  const approved = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.1,
    confidence: 0.92,
    votes: { buy: 2, sell: 0, hold: 1 },
  });
  assert.equal(approved.status, "APPROVED");
});

test("Day4 CircuitBreaker: pauses new orders after consecutive loss streak and recovers", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";
  process.env.RISK_DUPLICATE_WINDOW_SEC = "0";
  process.env.BREAKER_ENABLED = "true";
  process.env.BREAKER_CONSECUTIVE_LOSS_THRESHOLD = "2";
  process.env.BREAKER_PAUSE_TTL_MS = "40";
  const { broker, market } = createDeps(2000);
  const oms = new OrderManagerService(broker as any, market as any);

  const first = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.1,
    confidence: 0.95,
  });
  oms.markSent(first.id, "cmd_loss_1");
  oms.markFilled(first.id, { fillPrice: 2000 });
  oms.closeOrder(first.id, 1999, "loss_1");

  const second = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.1,
    confidence: 0.95,
  });
  oms.markSent(second.id, "cmd_loss_2");
  oms.markFilled(second.id, { fillPrice: 2000 });
  oms.closeOrder(second.id, 1999, "loss_2");

  const blocked = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "SELL",
    lot: 0.1,
    confidence: 0.95,
  });
  assert.equal(blocked.status, "REJECTED");
  assert.match(blocked.review.reason, /circuit_breaker/i);

  await new Promise((resolve) => setTimeout(resolve, 60));

  const recovered = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "SELL",
    lot: 0.1,
    confidence: 0.95,
  });
  assert.equal(recovered.status, "APPROVED");
});

test("Day4 CircuitBreaker: pauses on execution error burst and blocks broker-error trading", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";
  process.env.RISK_DUPLICATE_WINDOW_SEC = "0";
  process.env.BREAKER_ENABLED = "true";
  process.env.BREAKER_EXEC_ERROR_BURST_THRESHOLD = "2";
  process.env.BREAKER_EXEC_ERROR_WINDOW_MS = "1000";
  process.env.BREAKER_PAUSE_TTL_MS = "80";
  const { broker, market } = createDeps(2000);
  const oms = new OrderManagerService(broker as any, market as any);

  const first = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.1,
    confidence: 0.95,
  });
  oms.markSent(first.id, "cmd_fail_1");
  oms.markExecutionFailed(first.id, "broker timeout");

  const second = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "SELL",
    lot: 0.1,
    confidence: 0.95,
  });
  oms.markSent(second.id, "cmd_fail_2");
  oms.markExecutionFailed(second.id, "broker reject");

  const blocked = await oms.placeOrder({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.1,
    confidence: 0.95,
  });

  assert.equal(blocked.status, "REJECTED");
  assert.match(blocked.review.reason, /circuit_breaker/i);
});
