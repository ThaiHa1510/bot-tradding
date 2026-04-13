import assert from "node:assert/strict";
import test from "node:test";

import { MarketDataService } from "../../services/market-data.service";
import { MarketDataWorker } from "../../workers/market-data.worker";

test("MarketDataService.symbolsFromEnv parses csv and uppercases", () => {
  process.env.MARKET_WORKER_SYMBOLS = "xauusd, dxy , us10y";
  const symbols = MarketDataService.symbolsFromEnv();
  assert.deepEqual(symbols, ["XAUUSD", "DXY", "US10Y"]);
});

test("MarketDataWorker runOnce delegates to ingestMany and returns summary", async () => {
  const fakeService = {
    ingestMany: async (symbols: string[]) =>
      symbols.map((symbol) => ({ symbol, ok: true, inserted: 3 })),
  } as unknown as MarketDataService;

  const worker = new MarketDataWorker(fakeService, ["XAUUSD", "DXY"], 1000);
  const res = await worker.runOnce();

  assert.equal(res.ok, true);
  assert.equal(res.summary.length, 2);
  assert.equal(res.summary[0].inserted, 3);
});
