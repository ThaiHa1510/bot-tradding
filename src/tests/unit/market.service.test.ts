import assert from "node:assert/strict";
import test from "node:test";

import { MarketService } from "../../services/market.service";
import { IntradayBrokerHistory, MarketAdapter, MarketSnapshot } from "../../adapters/market.adapter";

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class CountingMarketAdapter implements MarketAdapter {
  public snapshotCalls = 0;
  public intradayCalls = 0;

  async getGoldSnapshot(): Promise<MarketSnapshot> {
    this.snapshotCalls += 1;
    return {
      symbol: "XAUUSD",
      price: 2360 + this.snapshotCalls,
      change24hPct: 0.2,
      volatility: 0.4,
      timestamp: new Date().toISOString(),
    };
  }

  async getIntradayHistoryFromBrokers(symbol: "XAUUSD" = "XAUUSD"): Promise<IntradayBrokerHistory> {
    this.intradayCalls += 1;
    return {
      symbol,
      day: new Date().toISOString().slice(0, 10),
      brokers: {},
      merged: [
        {
          timestamp: new Date().toISOString(),
          averagePrice: 2360,
          sampleCount: 1,
        },
      ],
    };
  }
}

test("MarketService fetches snapshot+intraday in parallel and shares in-flight refresh", async () => {
  process.env.MARKET_CACHE_TTL_MS = "60000";

  const adapter = new CountingMarketAdapter();
  const svc = new MarketService(adapter);

  const [snapshot, intraday] = await Promise.all([
    svc.getGoldSnapshot(),
    svc.getIntradayHistoryFromBrokers("XAUUSD"),
  ]);

  assert.equal(snapshot.symbol, "XAUUSD");
  assert.equal(intraday.symbol, "XAUUSD");
  assert.equal(adapter.snapshotCalls, 1);
  assert.equal(adapter.intradayCalls, 1);
});

test("MarketService polling refreshes cache every interval", async () => {
  process.env.MARKET_CACHE_TTL_MS = "10";

  const adapter = new CountingMarketAdapter();
  const svc = new MarketService(adapter);

  svc.startPolling("XAUUSD", 20);
  await sleep(75);
  svc.stopPolling();

  assert.ok(adapter.snapshotCalls >= 2);
  assert.ok(adapter.intradayCalls >= 2);

  const state = svc.getCacheState();
  assert.equal(state.polling, false);
});
