import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { MarketService } from "../../services/market.service";
import { BrokerService } from "../../services/broker.service";
import { HumanReviewService } from "../../services/human-review.service";

const originalFetch = global.fetch;
const originalEnv = { ...process.env };

afterEach(() => {
  global.fetch = originalFetch;
  process.env = { ...originalEnv };
});

beforeEach(() => {
  process.env = { ...originalEnv };
});

test("MarketService http adapter calls snapshot endpoint contract", async () => {
  process.env.MARKET_ADAPTER = "http";
  process.env.MARKET_API_BASE_URL = "https://market.local";
  process.env.MARKET_POLLING_ENABLED = "false";

  const calledUrls: string[] = [];
  global.fetch = (async (url: any) => {
    const u = String(url);
    calledUrls.push(u);

    if (u.includes("/gold/snapshot")) {
      return new Response(
        JSON.stringify({
          symbol: "XAUUSD",
          price: 2360,
          change24hPct: 0.2,
          volatility: 0.4,
          timestamp: "2026-03-17T00:00:00.000Z",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    return new Response(
      JSON.stringify({
        symbol: "XAUUSD",
        day: "2026-03-17",
        brokers: {
          BrokerA: [
            { broker: "BrokerA", timestamp: "2026-03-17T00:00:00.000Z", price: 2360 },
          ],
        },
        merged: [
          { timestamp: "2026-03-17T00:00:00.000Z", averagePrice: 2360, sampleCount: 1 },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as any;

  const svc = MarketService.fromEnv();
  const out = await svc.getGoldSnapshot();

  assert.ok(calledUrls.some((u) => u === "https://market.local/gold/snapshot"));
  assert.equal(out.symbol, "XAUUSD");
});

test("BrokerService http adapter sends POST /orders with auth header contract", async () => {
  process.env.BROKER_ADAPTER = "http";
  process.env.BROKER_API_BASE_URL = "https://broker.local";
  process.env.BROKER_API_KEY = "k1";

  let req: any;
  global.fetch = (async (url: any, init: any) => {
    req = { url: String(url), init };
    return new Response(
      JSON.stringify({
        id: "ord_1",
        symbol: "XAUUSD",
        side: "BUY",
        size: 0.5,
        status: "FILLED",
        executedAt: "2026-03-17T00:00:00.000Z",
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as any;

  const svc = BrokerService.fromEnv();
  const out = await svc.placeOrder({ symbol: "XAUUSD", side: "BUY", size: 0.5, reason: "r" });

  assert.equal(req.url, "https://broker.local/orders");
  assert.equal(req.init.method, "POST");
  assert.equal(req.init.headers.Authorization, "Bearer k1");
  assert.equal(out.status, "FILLED");
});

test("HumanReviewService http adapter sends POST /review contract", async () => {
  process.env.HUMAN_REVIEW_ADAPTER = "http";
  process.env.HUMAN_REVIEW_API_BASE_URL = "https://review.local";

  let req: any;
  global.fetch = (async (url: any, init: any) => {
    req = { url: String(url), init };
    return new Response(
      JSON.stringify({ required: true, approved: false, reason: "manual_reject" }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as any;

  const svc = HumanReviewService.fromEnv();
  const out = await svc.review({
    runId: "run_1",
    symbol: "XAUUSD",
    action: "BUY",
    confidence: 0.4,
    reason: "low confidence",
    riskLevel: "HIGH",
  });

  assert.equal(req.url, "https://review.local/review");
  assert.equal(req.init.method, "POST");
  assert.equal(out.required, true);
  assert.equal(out.approved, false);
});
