import assert from "node:assert/strict";
import test from "node:test";

import { DataFreshnessGuardService } from "../../services/data-freshness-guard.service";

test("freshness guard detects stale market feed by max age", () => {
  const now = Date.UTC(2026, 0, 1, 0, 0, 20, 0);
  const svc = new DataFreshnessGuardService(
    {
      marketMaxAgeMs: 10_000,
      grokMaxAgeMs: 300_000,
      correlationMaxAgeMs: 120_000,
      degradePerStaleFeed: 0.2,
      minDegradeFactor: 0.4,
      blockOnMarketStale: true,
      blockOnGrokStale: false,
      blockOnCorrelationStale: false,
    },
    () => now,
  );

  const out = svc.evaluate({
    marketTimestamp: new Date(now - 11_000).toISOString(),
    grokPublishedAt: new Date(now - 2_000).toISOString(),
    correlationTimestamp: now - 5_000,
  });

  assert.equal(out.hasStale, true);
  assert.equal(out.feeds.market.stale, true);
  assert.equal(out.blockNewOrders, true);
  assert.equal(out.degradeConfidenceFactor, 0.8);
});

test("freshness guard detects stale grok by lifecycle staleAfter", () => {
  const now = Date.UTC(2026, 0, 1, 0, 0, 40, 0);
  const svc = new DataFreshnessGuardService(
    {
      marketMaxAgeMs: 20_000,
      grokMaxAgeMs: 300_000,
      correlationMaxAgeMs: 120_000,
      degradePerStaleFeed: 0.2,
      minDegradeFactor: 0.4,
      blockOnMarketStale: false,
      blockOnGrokStale: true,
      blockOnCorrelationStale: false,
    },
    () => now,
  );

  const out = svc.evaluate({
    marketTimestamp: new Date(now - 2_000).toISOString(),
    grokPublishedAt: new Date(now - 10_000).toISOString(),
    grokStaleAfter: new Date(now - 1_000).toISOString(),
    correlationTimestamp: now - 2_000,
  });

  assert.equal(out.feeds.grok.stale, true);
  assert.equal(out.feeds.grok.reasons.includes("grok_lifecycle_stale"), true);
  assert.equal(out.blockNewOrders, true);
});

test("freshness guard enforces minimum degrade factor when many feeds stale", () => {
  const now = Date.UTC(2026, 0, 1, 0, 1, 0, 0);
  const svc = new DataFreshnessGuardService(
    {
      marketMaxAgeMs: 10_000,
      grokMaxAgeMs: 10_000,
      correlationMaxAgeMs: 10_000,
      degradePerStaleFeed: 0.5,
      minDegradeFactor: 0.35,
      blockOnMarketStale: false,
      blockOnGrokStale: false,
      blockOnCorrelationStale: false,
    },
    () => now,
  );

  const out = svc.evaluate({
    marketTimestamp: new Date(now - 40_000).toISOString(),
    grokPublishedAt: new Date(now - 40_000).toISOString(),
    correlationTimestamp: now - 40_000,
  });

  assert.equal(out.staleFeeds.length, 3);
  assert.equal(out.blockNewOrders, false);
  assert.equal(out.degradeConfidenceFactor, 0.35);
});
