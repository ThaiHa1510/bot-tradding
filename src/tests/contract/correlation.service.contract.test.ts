import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import axios from "axios";
import { CorrelationService, evaluateCorrelation } from "../../services/correlation.service";

const originalEnv = { ...process.env };
const originalAxiosGet = axios.get;

beforeEach(() => {
  process.env = { ...originalEnv };
});

afterEach(() => {
  process.env = { ...originalEnv };
  axios.get = originalAxiosGet;
});

function yahooChart(close: number[]) {
  return {
    data: {
      chart: {
        result: [
          {
            indicators: {
              quote: [
                {
                  close,
                },
              ],
            },
          },
        ],
      },
    },
  };
}

test("CorrelationService yahoo provider fetches required symbols and returns Snapshot", async () => {
  process.env.CORRELATION_PROVIDER = "yahoo";
  process.env.YAHOO_API_BASE_URL = "https://yahoo.local";

  const urls: string[] = [];
  const payloadBySymbol: Record<string, any> = {
    "GC=F": yahooChart([2300, 2301, 2302, 2303]),
    "DX-Y.NYB": yahooChart([100, 100.2, 100.4, 100.6]),
    "^GSPC": yahooChart([5200, 5190, 5180, 5170]),
    "^TNX": yahooChart([4.1, 4.15, 4.2, 4.25]),
    "JPY=X": yahooChart([150, 150.2, 150.4, 150.6]),
  };

  axios.get = (async (url: string) => {
    urls.push(url);
    const symbol = decodeURIComponent(url.split("/chart/")[1].split("?")[0]);
    return payloadBySymbol[symbol] || yahooChart([1, 1, 1, 1]);
  }) as any;

  const svc = new CorrelationService();
  const snapshot = await svc.getSnapshot("M15");

  assert.equal(snapshot.timeframe, "M15");
  assert.equal(snapshot.correlations.length, 4);
  assert.ok(Number.isFinite(snapshot.timestamp));

  assert.ok(urls.some((u) => u.includes("/chart/GC%3DF")));
  assert.ok(urls.some((u) => u.includes("/chart/DX-Y.NYB")));
  assert.ok(urls.some((u) => u.includes("/chart/%5EGSPC")));
  assert.ok(urls.some((u) => u.includes("/chart/%5ETNX")));
  assert.ok(urls.some((u) => u.includes("/chart/JPY%3DX")));
});

test("CorrelationService uses broker USDJPY series override", async () => {
  process.env.CORRELATION_PROVIDER = "yahoo";
  process.env.YAHOO_API_BASE_URL = "https://yahoo.local";

  const urls: string[] = [];
  axios.get = (async (url: string) => {
    urls.push(url);
    return yahooChart([10, 11, 12, 13]);
  }) as any;

  const svc = new CorrelationService({
    getUsdJpyPrices: async () => [150, 149, 148, 147],
  });

  const snapshot = await svc.getSnapshot("M15");
  assert.equal(snapshot.correlations.some((x) => x.asset === "USDJPY"), true);
  assert.equal(urls.some((u) => u.includes("/chart/JPY%3DX")), false);
});

test("evaluateCorrelation scores inverse-correlation support for XAU", () => {
  const score = evaluateCorrelation({
    timeframe: "M15",
    timestamp: Date.now(),
    correlations: [
      { asset: "DXY", value: -0.8 },
      { asset: "SP500", value: -0.5 },
      { asset: "US10Y", value: -0.4 },
      { asset: "USDJPY", value: 0.2 },
    ],
  });

  assert.ok(score.bullishScore > score.bearishScore);
});
