import assert from "node:assert/strict";
import test from "node:test";

import { buildGrokSignalV2, grokAgent, safeParseSentiment } from "../../agents/grok.agent";

test("safeParseSentiment parses valid JSON and normalizes ranges", () => {
  const raw = JSON.stringify({
    trend: "up",
    confidence: 2,
    reason: "Fed dovish and risk-off",
    xSignals: [{ actor: "Fed", topic: "Rates", summary: "Pause", impact: "bullish", confidence: -1 }],
    keyDrivers: ["real yields down"],
    riskFlags: ["geopolitics"],
  });

  const result = safeParseSentiment(raw);
  assert.equal(result.trend, "up");
  assert.equal(result.confidence, 1);
  assert.equal(result.xSignals?.[0].confidence, 0);
  assert.deepEqual(result.keyDrivers, ["real yields down"]);
});

test("safeParseSentiment falls back on invalid JSON", () => {
  const result = safeParseSentiment("not-json");
  assert.equal(result.trend, "sideway");
  assert.equal(result.confidence, 0.5);
  assert.equal(result.reason, "Failed to parse Grok response.");
  assert.deepEqual(result.xSignals, []);
});

test("buildGrokSignalV2 returns schema-compliant machine-readable payload", () => {
  const sentiment = safeParseSentiment(
    JSON.stringify({
      trend: "down",
      confidence: 0.82,
      reason: "Fed hawkish tone supports stronger USD and yields",
      xSignals: [
        {
          actor: "Fed",
          topic: "forward guidance",
          summary: "Potentially fewer cuts",
          impact: "bearish",
          confidence: 0.78,
          sourceHint: "official_fed",
        },
      ],
      keyDrivers: ["dxy up", "real yields up"],
      riskFlags: ["event risk"],
    }),
  );

  const signal = buildGrokSignalV2({
    runId: "run_test_1",
    sentiment,
    parseError: false,
    promptVersion: "v2",
    fetchedAt: "2026-03-25T10:00:00.000Z",
    latencyMs: 120,
  });

  assert.equal(signal.schemaVersion, "grok.signal.v2");
  assert.equal(signal.symbol, "XAUUSD");
  assert.ok(signal.event.type.length > 0);
  assert.ok(signal.scores.relevanceScore >= 0 && signal.scores.relevanceScore <= 1);
  assert.ok(signal.scores.confidence >= 0 && signal.scores.confidence <= 1);
  assert.ok(signal.signal.netBias >= -1 && signal.signal.netBias <= 1);
  assert.ok(signal.signal.riskFlags.includes("EVENT_RISK"));
  assert.ok(["LOW", "MEDIUM", "HIGH"].includes(signal.signal.expectedVolatilityRegime));
});

test("grokAgent.run keeps backward compatibility and adds v2 signal payload", async () => {
  const out = await grokAgent.run({
    state: { meta: { runId: "run_test_compat" } },
    services: {
      grok: {
        ask: async () =>
          JSON.stringify({
            trend: "up",
            confidence: 0.7,
            reason: "Risk-off and weaker USD support gold",
            xSignals: [
              {
                actor: "Market",
                topic: "risk sentiment",
                summary: "safe haven bid",
                impact: "bullish",
                confidence: 0.65,
                sourceHint: "news_feed",
              },
            ],
          }),
      },
    },
  });

  assert.ok(out.grok);
  assert.ok(out.grokSignal);
  assert.ok(Array.isArray(out.grokSignals));
  assert.equal(out.grokSignals.length, 1);
  assert.equal(out.grokSignal.schemaVersion, "grok.signal.v2");
  assert.equal(out.meta.schemaVersion, "grok.signal.v2");
});
