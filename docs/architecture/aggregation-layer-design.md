# Aggregation Layer Design (Reviewed & Updated)

## 1. Scope and Objective
Aggregation Layer is the deterministic fusion stage that converts multi-agent outputs into one machine-readable trading signal for downstream execution.

Primary goals:
- Standardize heterogeneous signals into a common score space.
- Produce stable `direction`, `confidence`, `consensus`, `conflict` with explicit audit trail.
- Enforce latency/freshness constraints for high-frequency decision loops.

Out of scope:
- Order sizing/execution (handled by Trading + Guardrail + OMS).
- Broker-level state transitions.

## 2. Current Design Audit
Strengths in current document:
- Clear concept of weighted scoring.
- Includes conflict and consensus notions.
- Has baseline output schema.

Gaps to fix for production:
- No freshness decay (stale macro/news can dominate short-term signal).
- No source reliability factor (official source vs noisy source treated equally).
- No schema-versioned contract for downstream compatibility.
- No deterministic tie-break/fallback rules.
- No latency budget/SLO and no degraded mode policy.
- No alignment with current code contracts (`grok.signal.v2`, correlation snapshot, analysis/risk pipeline).

## 3. Position in System
Recommended runtime placement:

```txt
Market/Grok/Correlation -> Aggregation Layer -> Analysis Agent V2 -> Risk -> Trading -> Execution
```

Current codebase reality:
- `gold.flow` currently runs `grok -> analysis -> risk -> trading`.
- Aggregation logic is partially embedded in Analysis V2.

Recommendation:
- Keep Analysis V2 as feature-engineering + forecast.
- Extract/finalize Aggregation Layer as independent deterministic stage to improve traceability and A/B testing.

## 4. Input Contracts (Canonical)
All inputs must include `timestamp` and pass schema validation.

### 4.1 Market Input
```json
{
  "symbol": "XAUUSD",
  "trend": "up|down|sideway",
  "structure": "HH_HL|LH_LL|range",
  "signalStrength": 0.0,
  "volatility": 0.0,
  "timestamp": "2026-03-27T09:00:00.000Z"
}
```

### 4.2 Macro/News Input (Grok v2)
```json
{
  "schemaVersion": "grok.signal.v2",
  "signal": {
    "direction": "BULLISH_GOLD|BEARISH_GOLD|NEUTRAL",
    "netBias": 0.12,
    "riskFlags": ["EVENT_RISK"]
  },
  "scores": {
    "confidence": 0.72,
    "impactScore": 0.66,
    "relevanceScore": 0.81,
    "conflictLevel": 0.21,
    "urgency": "HIGH"
  },
  "lifecycle": {
    "staleAfter": "2026-03-27T11:00:00.000Z"
  },
  "publishedAt": "2026-03-27T09:00:00.000Z"
}
```

### 4.3 Correlation Input
```json
{
  "timeframe": "M15",
  "correlations": [
    { "asset": "DXY", "value": -0.55 },
    { "asset": "US10Y", "value": -0.42 },
    { "asset": "SP500", "value": -0.18 },
    { "asset": "USDJPY", "value": -0.30 }
  ],
  "timestamp": 1774573200000
}
```

## 5. Normalization and Scoring Model
Common score space: `[-1, +1]`.

Directional mapping:
- Bullish = `+1`
- Neutral = `0`
- Bearish = `-1`

### 5.1 Component Scores
- `marketScore = dir(marketTrend) * signalStrength`
- `macroScore = dir(grokDirection) * impactScore * confidence * relevanceScore`
- `correlationScore = mean(mapped(DXY, US10Y, SP500, USDJPY)) * corrConfidence`

Where correlation mapping for gold:
- DXY up => bearish gold; DXY down => bullish gold.
- US10Y up => bearish gold; US10Y down => bullish gold.
- SP500 risk-on mildly bearish gold in this system setup.
- USDJPY up/down mapped by empirical calibration (must be configurable).

### 5.2 Freshness Decay
Each component has TTL and exponential decay:

```txt
effectiveScore = rawScore * exp(-ageMs / halfLifeMs)
```

Recommended defaults:
- Market half-life: 15s
- Correlation half-life: 60s
- Macro half-life: use `grok.lifecycle.staleAfter`; hard-drop after stale

### 5.3 Reliability Weight
Source reliability multiplier `r in [0.5, 1.0]` applied before aggregation.

Examples:
- Official/FED releases: `r=0.95`
- Major wire/news: `r=0.85`
- Unknown/noisy source: `r=0.65`

## 6. Weighted Aggregation
Base weights (configurable):
- market: `0.45`
- macro: `0.30`
- correlation: `0.25`

Final score:

```txt
finalScore = marketW*market + macroW*macro + corrW*corr
```

Direction thresholds:
- `finalScore >= +0.20` => `BUY_BIAS`
- `finalScore <= -0.20` => `SELL_BIAS`
- otherwise => `NEUTRAL`

## 7. Consensus and Conflict
Consensus:

```txt
consensus = agreeingComponents / activeComponents
```

Conflict:

```txt
conflictIndex = weightedVariance(componentScores)
```

Policy:
- `conflictIndex >= 0.60`: mark `high_conflict`, reduce confidence.
- `conflictIndex >= 0.80`: output `NO_TRADE` unless override policy enabled.

## 8. Confidence Model
```txt
confidence =
  0.50*abs(finalScore)
+ 0.25*consensus
+ 0.15*freshnessScore
+ 0.10*reliabilityScore
- conflictPenalty
```

Clamp to `[0,1]`.

Execution gate (aligned with system):
- If `confidence < ORDER_MIN_CONFIDENCE` (currently `0.8`) => no new order.

## 9. Output Contract (Versioned)
```json
{
  "schemaVersion": "aggregation.signal.v1",
  "runId": "run_1774573200123_ab12cd",
  "symbol": "XAUUSD",
  "generatedAt": "2026-03-27T09:00:00.123Z",
  "bias": "BUY_BIAS|SELL_BIAS|NEUTRAL|NO_TRADE",
  "finalScore": 0.41,
  "confidence": 0.83,
  "consensus": 0.67,
  "conflictIndex": 0.24,
  "components": {
    "market": { "score": 0.60, "weight": 0.45, "ageMs": 800 },
    "macro": { "score": 0.35, "weight": 0.30, "ageMs": 4200 },
    "correlation": { "score": 0.22, "weight": 0.25, "ageMs": 1800 }
  },
  "riskFlags": ["EVENT_RISK"],
  "diagnostics": {
    "activeComponents": 3,
    "degradedMode": false,
    "dropReasons": []
  }
}
```

## 10. Degraded Mode and Fallbacks
Rules:
- Missing market input => hard `NO_TRADE`.
- Missing macro OR correlation => continue with renormalized weights.
- All non-market components stale => market-only mode with confidence cap (`<=0.65`).
- Schema invalid input => reject component and emit metric/event.

## 11. Latency and Operational SLO
Target per aggregation call:
- p50 < 2ms
- p95 < 5ms
- p99 < 10ms

Operational requirements:
- Pure deterministic math, no external blocking I/O.
- Pre-validated input payloads.
- All thresholds/weights from config for hot tuning.

## 12. Monitoring and Metrics
Required metrics:
- `aggregation_latency_ms` (p50/p95/p99)
- `aggregation_confidence_histogram`
- `aggregation_conflict_histogram`
- `aggregation_bias_count{BUY,SELL,NEUTRAL,NO_TRADE}`
- `aggregation_component_drop_count{component,reason}`
- `aggregation_degraded_mode_count`

Quality metrics (offline):
- Win rate by confidence bucket.
- Calibration error (predicted confidence vs realized outcome).
- PnL attribution by component contribution.

## 13. Testing Strategy
Unit tests:
- normalization mapping
- freshness decay
- conflict/consensus math
- threshold and gate behavior

Contract tests:
- `grok.signal.v2 -> aggregation.signal.v1`
- correlation snapshot schema compatibility

Replay/backtest tests:
- deterministic replay by `runId`
- compare old vs new aggregation weights (A/B)

## 14. Rollout Plan
Phase 1:
- Implement aggregation as pure module in Analysis V2 path.
- Emit output + diagnostics, do not trade from it yet.

Phase 2:
- Enable confidence gate from aggregation output.
- Run shadow mode vs current logic for 1-2 weeks.

Phase 3:
- Promote aggregation output to primary decision input for Trading Agent.
- Keep rollback flag to previous logic.

## 15. Key Config Checklist
- `AGG_MARKET_WEIGHT`, `AGG_MACRO_WEIGHT`, `AGG_CORR_WEIGHT`
- `AGG_BUY_THRESHOLD`, `AGG_SELL_THRESHOLD`
- `AGG_CONFLICT_SOFT`, `AGG_CONFLICT_HARD`
- `AGG_CONFIDENCE_MIN`
- `AGG_MARKET_HALFLIFE_MS`, `AGG_MACRO_HALFLIFE_MS`, `AGG_CORR_HALFLIFE_MS`
- `AGG_ENABLE_DEGRADED_MODE`

This updated design keeps the current system architecture compatible while making Aggregation Layer deployable, measurable, and robust for HFT-style operation.
