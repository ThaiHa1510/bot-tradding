import assert from "node:assert/strict";
import test from "node:test";

import { AggregationService } from "../../services/aggregation.service";

test("AggregationService contract: output matches aggregation.signal.v1 shape", () => {
  process.env.AGG_CONFIDENCE_MIN = "0.3";

  const svc = AggregationService.fromEnv();
  const out = svc.evaluate({
    runId: "run_contract_1",
    symbol: "XAUUSD",
    market: {
      trend: "sideway",
      signalStrength: 0.2,
      timestamp: new Date().toISOString(),
    },
    grok: {
      trend: "up",
      confidence: 0.7,
    },
  });

  assert.equal(out.schemaVersion, "aggregation.signal.v1");
  assert.equal(out.symbol, "XAUUSD");
  assert.ok(typeof out.generatedAt === "string");
  assert.ok(typeof out.finalScore === "number");
  assert.ok(typeof out.confidence === "number");
  assert.ok(typeof out.consensus === "number");
  assert.ok(typeof out.conflictIndex === "number");
  assert.ok(typeof out.diagnostics.activeComponents === "number");
  assert.ok(Array.isArray(out.diagnostics.dropReasons));
});
