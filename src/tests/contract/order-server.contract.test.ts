import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { OrderManagerService } from "../../services/order-manager.service";
import { buildOrderServer } from "../../server";

const originalEnv = { ...process.env };

beforeEach(() => {
  process.env = { ...originalEnv };
});

afterEach(() => {
  process.env = { ...originalEnv };
});

function createOrderManager(initialPrice: number = 2030) {
  const state = { price: initialPrice };

  const broker = {
    placeOrder: async (input: any) => ({
      id: "ord_test",
      symbol: input.symbol,
      side: input.side,
      size: input.size,
      status: "FILLED",
      executedAt: new Date().toISOString(),
    }),
  };

  const market = {
    getGoldSnapshot: async () => ({
      symbol: "XAUUSD",
      price: state.price,
      change24hPct: 0.1,
      volatility: 0.4,
      timestamp: new Date().toISOString(),
    }),
  };

  return {
    manager: new OrderManagerService(broker as any, market as any),
    setPrice: (price: number) => {
      state.price = price;
    },
  };
}

test("Order API Phase1: POST /order returns rejected when confidence below threshold", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";

  const { manager } = createOrderManager();
  const app = buildOrderServer({ orderManager: manager });
  const res = await app.inject({
    method: "POST",
    url: "/order",
    payload: {
      symbol: "XAUUSD",
      type: "BUY",
      lot: 0.1,
      confidence: 0.7,
    },
  });

  assert.equal(res.statusCode, 422);
  const body = res.json();
  assert.equal(body.ok, false);
  assert.equal(body.order.status, "REJECTED");
  await app.close();
});

test("Order API Phase1: MANUAL mode creates pending and approve transitions to OPEN", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "manual";

  const { manager } = createOrderManager(2042);
  const app = buildOrderServer({ orderManager: manager });

  const createRes = await app.inject({
    method: "POST",
    url: "/order",
    payload: {
      symbol: "XAUUSD",
      type: "SELL",
      lot: 0.2,
      confidence: 0.9,
    },
  });
  assert.equal(createRes.statusCode, 200);
  const created = createRes.json();
  assert.equal(created.ok, true);
  assert.equal(created.order.status, "PENDING");

  const approveRes = await app.inject({
    method: "POST",
    url: `/order/${created.order.id}/approve`,
  });
  assert.equal(approveRes.statusCode, 200);
  const approved = approveRes.json();
  assert.equal(approved.ok, true);
  assert.equal(approved.order.status, "SENT");

  await app.close();
});

test("MT5 bridge: GET /commands returns pending PLACE_ORDER and ACK hides it", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";

  const { manager } = createOrderManager(2038);
  const app = buildOrderServer({ orderManager: manager });

  const createRes = await app.inject({
    method: "POST",
    url: "/order",
    payload: {
      symbol: "XAUUSD",
      type: "BUY",
      lot: 0.1,
      confidence: 0.9,
    },
  });
  assert.equal(createRes.statusCode, 200);

  const commandsRes = await app.inject({ method: "GET", url: "/commands" });
  assert.equal(commandsRes.statusCode, 200);
  const commandsBody = commandsRes.json();
  assert.equal(commandsBody.ok, true);
  assert.equal(commandsBody.commands.length, 1);
  assert.equal(commandsBody.commands[0].type, "PLACE_ORDER");
  assert.equal(commandsBody.action, "OPEN");

  const commandId = commandsBody.commands[0].id;
  const ackRes = await app.inject({
    method: "POST",
    url: `/commands/${commandId}/ack`,
    payload: { bridgeId: "mt5-01", result: "ok" },
  });
  assert.equal(ackRes.statusCode, 200);
  const ackBody = ackRes.json();
  assert.equal(ackBody.ok, true);
  assert.equal(ackBody.command.status, "ACKED");

  const pendingAfterAck = await app.inject({ method: "GET", url: "/commands" });
  const pendingAfterAckBody = pendingAfterAck.json();
  assert.equal(pendingAfterAckBody.commands.length, 0);

  const includeAcked = await app.inject({ method: "GET", url: "/commands?includeAcked=true" });
  const includeAckedBody = includeAcked.json();
  assert.equal(includeAckedBody.commands.length, 1);
  assert.equal(includeAckedBody.commands[0].status, "ACKED");

  const aliasRes = await app.inject({ method: "GET", url: "/commnds" });
  assert.equal(aliasRes.statusCode, 200);

  await app.close();
});

test("MT5 legacy EA: POST /execution can ack first pending command", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";

  const { manager } = createOrderManager(2038);
  const app = buildOrderServer({ orderManager: manager });

  await app.inject({
    method: "POST",
    url: "/order",
    payload: {
      symbol: "XAUUSD",
      type: "BUY",
      lot: 0.1,
      confidence: 0.91,
    },
  });

  const execAck = await app.inject({
    method: "POST",
    url: "/execution",
    payload: {
      id: "cmd-1",
      status: "FILLED",
      message: "ok",
    },
  });
  assert.equal(execAck.statusCode, 200);
  const ackBody = execAck.json();
  assert.equal(ackBody.ok, true);
  assert.equal(ackBody.acked, false);

  const pendingAfter = await app.inject({ method: "GET", url: "/commands" });
  const pendingBody = pendingAfter.json();
  assert.equal(pendingBody.commands.length, 1);

  await app.close();
});

test("OMS Phase2: /execution with matched command id marks order FILLED", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";

  const { manager } = createOrderManager(2038);
  const app = buildOrderServer({ orderManager: manager });

  const create = await app.inject({
    method: "POST",
    url: "/order",
    payload: {
      symbol: "XAUUSD",
      type: "BUY",
      lot: 0.1,
      confidence: 0.9,
    },
  });
  const createdBody = create.json();
  assert.equal(createdBody.command.type, "PLACE_ORDER");

  const execAck = await app.inject({
    method: "POST",
    url: "/execution",
    payload: {
      id: createdBody.command.id,
      status: "FILLED",
      message: "ok",
    },
  });
  assert.equal(execAck.statusCode, 200);
  const execBody = execAck.json();
  assert.equal(execBody.ok, true);
  assert.equal(execBody.acked, true);
  assert.equal(execBody.reason, "matched_by_id");

  const orders = await app.inject({ method: "GET", url: "/orders?status=FILLED" });
  const ordersBody = orders.json();
  assert.equal(ordersBody.orders.length, 1);

  await app.close();
});

test("OMS Phase3 Risk API: reject when max open positions reached", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";
  process.env.RISK_MAX_OPEN_POSITIONS = "1";

  const { manager } = createOrderManager(2038);
  const app = buildOrderServer({ orderManager: manager });

  const first = await app.inject({
    method: "POST",
    url: "/order",
    payload: {
      symbol: "XAUUSD",
      type: "BUY",
      lot: 0.1,
      confidence: 0.9,
    },
  });
  assert.equal(first.statusCode, 200);

  const second = await app.inject({
    method: "POST",
    url: "/order",
    payload: {
      symbol: "XAUUSD",
      type: "SELL",
      lot: 0.1,
      confidence: 0.92,
    },
  });

  assert.equal(second.statusCode, 422);
  const body = second.json();
  assert.equal(body.ok, false);
  assert.equal(body.order.status, "REJECTED");
  assert.match(body.reason, /open_positions/i);

  await app.close();
});

test("OMS Phase3 Risk API: reject duplicate signal within window", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";
  process.env.RISK_DUPLICATE_WINDOW_SEC = "10";

  const { manager } = createOrderManager(2038);
  const app = buildOrderServer({ orderManager: manager });

  const first = await app.inject({
    method: "POST",
    url: "/order",
    payload: {
      symbol: "XAUUSD",
      type: "BUY",
      lot: 0.1,
      confidence: 0.9,
    },
  });
  assert.equal(first.statusCode, 200);

  const second = await app.inject({
    method: "POST",
    url: "/order",
    payload: {
      symbol: "XAUUSD",
      type: "BUY",
      lot: 0.1,
      confidence: 0.92,
    },
  });

  assert.equal(second.statusCode, 422);
  const body = second.json();
  assert.equal(body.ok, false);
  assert.equal(body.order.status, "REJECTED");
  assert.match(body.reason, /duplicate_signal/i);

  await app.close();
});

test("OMS Phase4 Monitoring API: /monitoring/oms returns monitor + command queue stats", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";
  process.env.RISK_DUPLICATE_WINDOW_SEC = "0";

  const { manager, setPrice } = createOrderManager(2000);
  const app = buildOrderServer({ orderManager: manager });

  const create = await app.inject({
    method: "POST",
    url: "/order",
    payload: {
      symbol: "XAUUSD",
      type: "BUY",
      lot: 0.2,
      confidence: 0.95,
    },
  });

  const created = create.json();
  await app.inject({
    method: "POST",
    url: "/execution",
    payload: {
      id: created.command.id,
      status: "FILLED",
      message: "ok",
    },
  });

  setPrice(2001.2);
  const monitor = await app.inject({ method: "GET", url: "/monitoring/oms" });
  assert.equal(monitor.statusCode, 200);
  const body = monitor.json();

  assert.equal(body.ok, true);
  assert.equal(typeof body.monitor.summary.exposureLots, "number");
  assert.equal(typeof body.monitor.summary.maxDrawdown, "number");
  assert.equal(typeof body.commands.pending, "number");
  assert.equal(typeof body.commands.queueUsagePct, "number");

  await app.close();
});

test("OMS Phase5 Advanced API: vote gate rejects low-vote order", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";
  process.env.ORDER_MULTI_AGENT_VOTING_ENABLED = "true";
  process.env.ORDER_MULTI_AGENT_MIN_VOTES = "2";
  process.env.RISK_DUPLICATE_WINDOW_SEC = "0";

  const { manager } = createOrderManager(2000);
  const app = buildOrderServer({ orderManager: manager });

  const rejected = await app.inject({
    method: "POST",
    url: "/order",
    payload: {
      symbol: "XAUUSD",
      type: "BUY",
      lot: 0.1,
      confidence: 0.9,
      votes: { buy: 1, sell: 0, hold: 0 },
    },
  });

  assert.equal(rejected.statusCode, 422);
  const body = rejected.json();
  assert.equal(body.order.status, "REJECTED");
  assert.match(body.reason, /vote_gate/i);

  await app.close();
});

test("Dashboard API: GET /dashboard returns HTML page", async () => {
  const { manager } = createOrderManager(2000);
  const app = buildOrderServer({ orderManager: manager });

  const res = await app.inject({ method: "GET", url: "/dashboard" });
  assert.equal(res.statusCode, 200);
  assert.match(res.headers["content-type"], /text\/html/i);
  assert.match(res.body, /OMS Dashboard/i);

  await app.close();
});

test("Dashboard Data API: /dashboard/data supports range and status filters", async () => {
  process.env.DB_ENABLED = "false";
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";
  process.env.RISK_DUPLICATE_WINDOW_SEC = "0";

  const { manager } = createOrderManager(2000);
  const app = buildOrderServer({ orderManager: manager });

  await app.inject({
    method: "POST",
    url: "/order",
    payload: {
      symbol: "XAUUSD",
      type: "BUY",
      lot: 0.1,
      confidence: 0.9,
    },
  });

  const res = await app.inject({
    method: "GET",
    url: "/dashboard/data?range=day&status=ALL&limit=100",
  });

  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.ok, true);
  assert.equal(body.range, "day");
  assert.equal(body.status, "ALL");
  assert.equal(Array.isArray(body.orders), true);
  assert.equal(typeof body.summary.totalOrders, "number");

  await app.close();
});

test("Dashboard Data API: /dashboard/data rejects invalid range", async () => {
  process.env.DB_ENABLED = "false";
  const { manager } = createOrderManager(2000);
  const app = buildOrderServer({ orderManager: manager });

  const res = await app.inject({
    method: "GET",
    url: "/dashboard/data?range=year",
  });

  assert.equal(res.statusCode, 400);
  const body = res.json();
  assert.equal(body.ok, false);

  await app.close();
});

test("Day4 Reliability API: freeze/unfreeze exposes circuit breaker state", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";
  process.env.BREAKER_ENABLED = "true";

  const { manager } = createOrderManager(2038);
  const app = buildOrderServer({ orderManager: manager });

  const freeze = await app.inject({
    method: "POST",
    url: "/reliability/freeze",
    payload: {
      reason: "ops freeze",
      ttlMs: 1000,
    },
  });
  assert.equal(freeze.statusCode, 200);
  const freezeBody = freeze.json();
  assert.equal(freezeBody.ok, true);
  assert.equal(freezeBody.breaker.mode, "PAUSED");

  const status = await app.inject({
    method: "GET",
    url: "/reliability/status",
  });
  assert.equal(status.statusCode, 200);
  const statusBody = status.json();
  assert.equal(statusBody.ok, true);
  assert.equal(statusBody.breaker.mode, "PAUSED");

  const unfreeze = await app.inject({
    method: "POST",
    url: "/reliability/unfreeze",
    payload: { reason: "ops resume" },
  });
  assert.equal(unfreeze.statusCode, 200);
  const unfreezeBody = unfreeze.json();
  assert.equal(unfreezeBody.ok, true);
  assert.equal(unfreezeBody.breaker.mode, "RUNNING");

  await app.close();
});

test("Day6 Freeze Policy API: auto freeze + health gate for auto unfreeze", async () => {
  process.env.ORDER_MIN_CONFIDENCE = "0.8";
  process.env.ORDER_REVIEW_MODE = "auto";
  process.env.ORDER_EXECUTION_MODE = "bridge";
  process.env.BREAKER_ENABLED = "true";
  process.env.FREEZE_REQUIRE_HEALTHY_FOR_AUTO_UNFREEZE = "true";

  const { manager } = createOrderManager(2040);
  const app = buildOrderServer({ orderManager: manager });

  const unhealthy = await app.inject({
    method: "POST",
    url: "/reliability/health",
    payload: {
      healthy: false,
      reason: "feed_stale",
    },
  });
  assert.equal(unhealthy.statusCode, 200);
  assert.equal(unhealthy.json().ok, true);

  const freeze = await app.inject({
    method: "POST",
    url: "/reliability/freeze",
    payload: {
      mode: "auto",
      reason: "policy_triggered",
      ttlMs: 10,
    },
  });
  assert.equal(freeze.statusCode, 200);
  assert.equal(freeze.json().breaker.mode, "PAUSED");
  assert.equal(freeze.json().breaker.freezeMode, "AUTO");
  assert.equal(freeze.json().breaker.freezeReason, "policy_triggered");

  await new Promise((r) => setTimeout(r, 20));
  const statusBlocked = await app.inject({
    method: "GET",
    url: "/reliability/status",
  });
  assert.equal(statusBlocked.statusCode, 200);
  assert.equal(statusBlocked.json().breaker.mode, "PAUSED");

  const healthy = await app.inject({
    method: "POST",
    url: "/reliability/health",
    payload: {
      healthy: true,
      reason: "feed_ok",
    },
  });
  assert.equal(healthy.statusCode, 200);
  assert.equal(healthy.json().breaker.health.healthy, true);

  const statusRecovered = await app.inject({
    method: "GET",
    url: "/reliability/status",
  });
  assert.equal(statusRecovered.statusCode, 200);
  assert.equal(statusRecovered.json().breaker.mode, "RUNNING");

  await app.close();
});

test("Day8 Reliability Dashboard API: returns panels + alerts + thresholds", async () => {
  process.env.BREAKER_ENABLED = "true";
  process.env.RELIABILITY_ALERT_WARN_ERROR_RATE = "0.01";
  process.env.RELIABILITY_ALERT_CRIT_ERROR_RATE = "0.5";

  const { manager } = createOrderManager(2040);
  const app = buildOrderServer({ orderManager: manager });

  await app.inject({
    method: "POST",
    url: "/reliability/health",
    payload: { healthy: false, reason: "feed_stale" },
  });

  const res = await app.inject({
    method: "GET",
    url: "/reliability/dashboard?windowMinutes=60",
  });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.ok, true);
  assert.equal(typeof body.panels.totalLogs, "number");
  assert.equal(Array.isArray(body.panels.errorRateByType), true);
  assert.equal(typeof body.panels.executionFailureRate.rate, "number");
  assert.equal(Array.isArray(body.panels.freezeEvents), true);
  assert.equal(typeof body.thresholds.warning.errorRate, "number");
  assert.equal(Array.isArray(body.alerts), true);

  await app.close();
});

test("Day8 Reliability Events API: exposes freeze timeline", async () => {
  process.env.BREAKER_ENABLED = "true";
  const { manager } = createOrderManager(2040);
  const app = buildOrderServer({ orderManager: manager });

  await app.inject({
    method: "POST",
    url: "/reliability/freeze",
    payload: {
      mode: "manual",
      reason: "ops_freeze",
      ttlMs: 1000,
    },
  });

  const res = await app.inject({
    method: "GET",
    url: "/reliability/events?limit=20",
  });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.ok, true);
  assert.equal(Array.isArray(body.items), true);
  assert.ok(body.items.length >= 1);

  await app.close();
});
