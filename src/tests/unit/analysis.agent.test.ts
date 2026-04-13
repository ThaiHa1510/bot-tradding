import assert from "node:assert/strict";
import test from "node:test";

import { analysisAgent, predictNext15m } from "../../agents/analysis.agent";
import { analysisAgentV2 } from "../../agents/analysis.agent.v2";
import { GrokSentiment } from "../../services/grok.service";
import { IntradayBrokerHistory, MarketSnapshot } from "../../services/market.service";

function makeIntradayHistory(): IntradayBrokerHistory {
  const base = Date.now() - 60 * 60 * 1000;
  const merged = Array.from({ length: 20 }).map((_, i) => ({
    timestamp: new Date(base + i * 5 * 60 * 1000).toISOString(),
    averagePrice: 2348 + i * 0.2,
    sampleCount: 3,
  }));

  return {
    symbol: "XAUUSD",
    day: new Date().toISOString().slice(0, 10),
    brokers: {},
    merged,
  };
}

test("predictNext15m keeps non-bearish forecast on positive slope + bullish sentiment", () => {
  const sentiment: GrokSentiment = {
    trend: "up",
    confidence: 0.8,
    reason: "Bullish macro",
  };

  const market: MarketSnapshot = {
    symbol: "XAUUSD",
    price: 2350,
    change24hPct: 0.6,
    volatility: 0.4,
    timestamp: new Date().toISOString(),
  };

  const history = makeIntradayHistory();

  const forecast = predictNext15m(sentiment, market, history);
  assert.equal(forecast.horizonMinutes, 15);
  assert.notEqual(forecast.direction, "down");
  assert.ok(forecast.expectedPrice >= history.merged[history.merged.length - 1].averagePrice);
  assert.ok(forecast.expectedMovePct >= 0);
  assert.ok(forecast.confidence >= 0 && forecast.confidence <= 1);
});

test("analysisAgent adapts from grokSignal when legacy grok is absent", async () => {
  const market: MarketSnapshot = {
    symbol: "XAUUSD",
    price: 2350,
    change24hPct: 0.5,
    volatility: 0.45,
    timestamp: new Date().toISOString(),
  };

  const out = await analysisAgent.run({
    state: {
      grokSignal: {
        schemaVersion: "grok.signal.v2",
        symbol: "XAUUSD",
        publishedAt: new Date().toISOString(),
        signal: { direction: "BULLISH_GOLD", riskFlags: ["EVENT_RISK"] },
        scores: { confidence: 0.81 },
        event: { summary: "Dovish tone", topic: "FED_FORWARD_GUIDANCE" },
      },
    },
    services: {
      market: {
        getGoldSnapshot: async () => market,
        getIntradayHistoryFromBrokers: async () => makeIntradayHistory(),
      },
    },
  });

  assert.ok(out.analysis);
  assert.ok(out.analysis.signal.reason.includes("sentimentSource=grokSignal"));
  assert.ok(["BUY", "SELL", "HOLD"].includes(out.analysis.signal.action));
});

test("analysisAgentV2 accepts grokSignal and emits grokIntegration diagnostics", async () => {
  const market: MarketSnapshot = {
    symbol: "XAUUSD",
    price: 2350,
    change24hPct: 0.5,
    volatility: 0.45,
    timestamp: new Date().toISOString(),
  };

  const out = await analysisAgentV2.run({
    state: {
      grokSignal: {
        schemaVersion: "grok.signal.v2",
        signalId: "sig_test_1",
        symbol: "XAUUSD",
        publishedAt: new Date().toISOString(),
        lifecycle: { staleAfter: new Date(Date.now() + 60_000).toISOString() },
        signal: {
          direction: "BULLISH_GOLD",
          netBias: 0.62,
          riskFlags: ["EVENT_RISK", "VOLATILITY_EXPANSION"],
        },
        scores: { confidence: 0.82, urgency: "HIGH", conflictLevel: 0.2 },
        event: { summary: "Risk-off supports gold", topic: "GEOPOLITICAL_RISK" },
      },
    },
    services: {
      market: {
        getGoldSnapshot: async () => market,
        getIntradayHistoryFromBrokers: async () => makeIntradayHistory(),
      },
      correlation: {
        getSnapshot: async () => ({
          timeframe: "M15",
          correlations: [
            { asset: "DXY", value: -0.2 },
            { asset: "SP500", value: -0.1 },
            { asset: "US10Y", value: -0.3 },
            { asset: "USDJPY", value: -0.15 },
          ],
          timestamp: Date.now(),
        }),
      },
    },
  });

  assert.ok(out.analysis);
  assert.ok(out.analysis.signal.reason.includes("grokDirection=BULLISH_GOLD"));
  assert.equal(out.analysis.diagnostics.grokIntegration.hasSignal, true);
  assert.equal(out.analysis.diagnostics.grokIntegration.source, "grokSignal");
});

test("analysisAgentV2 degrades confidence and blocks action when freshness guard requests", async () => {
  const prevMode = process.env.NEWS_RISK_MODE;
  const prevBefore = process.env.NEWS_RISK_BEFORE_MIN;
  const prevAfter = process.env.NEWS_RISK_AFTER_MIN;
  process.env.NEWS_RISK_MODE = "reduce";
  process.env.NEWS_RISK_BEFORE_MIN = "0";
  process.env.NEWS_RISK_AFTER_MIN = "0";

  try {
    const market: MarketSnapshot = {
      symbol: "XAUUSD",
      price: 2350,
      change24hPct: 0.7,
      volatility: 0.35,
      timestamp: new Date().toISOString(),
    };

    const baseCtx = {
      state: {
        grokSignal: {
          schemaVersion: "grok.signal.v2",
          signalId: "sig_freshness",
          symbol: "XAUUSD",
          publishedAt: new Date().toISOString(),
          lifecycle: { staleAfter: new Date(Date.now() + 60_000).toISOString() },
          signal: { direction: "BULLISH_GOLD", netBias: 0.62, riskFlags: [] },
          scores: { confidence: 0.85, urgency: "MEDIUM", conflictLevel: 0.15 },
          event: { summary: "supportive macro", topic: "FED_FORWARD_GUIDANCE" },
        },
      },
      services: {
        market: {
          getGoldSnapshot: async () => market,
          getIntradayHistoryFromBrokers: async () => makeIntradayHistory(),
        },
        correlation: {
          getSnapshot: async () => ({
            timeframe: "M15",
            correlations: [
              { asset: "DXY", value: -0.2 },
              { asset: "SP500", value: -0.1 },
              { asset: "US10Y", value: -0.2 },
              { asset: "USDJPY", value: -0.1 },
            ],
            timestamp: Date.now(),
          }),
        },
      },
    };

    const normal = await analysisAgentV2.run(baseCtx);
    const freshnessBlocked = await analysisAgentV2.run({
      ...baseCtx,
      state: {
        ...baseCtx.state,
        freshnessGuard: {
          hasStale: true,
          staleFeeds: ["market"],
          blockNewOrders: true,
          degradeConfidenceFactor: 0.6,
        },
      },
    });

    assert.ok(freshnessBlocked.analysis.signal.confidence <= normal.analysis.signal.confidence);
    assert.equal(freshnessBlocked.analysis.signal.action, "HOLD");
    assert.ok(freshnessBlocked.analysis.signal.reason.includes("freshnessBlockOrders=true"));
  } finally {
    process.env.NEWS_RISK_MODE = prevMode;
    process.env.NEWS_RISK_BEFORE_MIN = prevBefore;
    process.env.NEWS_RISK_AFTER_MIN = prevAfter;
  }
});
