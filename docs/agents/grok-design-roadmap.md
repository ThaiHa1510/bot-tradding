# 🧠 Grok Agent Roadmap (Updated)

## 1. Overview

- **Purpose**: Convert unstructured macro/news streams into deterministic, machine-readable trading intelligence for `XAUUSD`.
- **Role**: Grok Agent is the **news-intelligence layer**. It does not decide order execution directly; it emits scored event/sentiment signals consumed by Analysis/Risk/Execution stages.

## 2. Current Issues (Audit)

- Current output is too shallow: mainly `trend/confidence/reason` + optional `xSignals`, missing standardized event fields (`eventType`, `severity`, `horizon`, `relevance`).
- No explicit **gold relevance gate**: any parsed signal can pass even if weakly related to gold drivers (Fed, CPI, real yields, DXY, geopolitics).
- No deterministic **signal scoring contract** (importance, novelty, source quality, time decay are documented but not enforced in agent output).
- No **conflict resolution** across multiple signals (e.g., hawkish Fed vs risk-off geopolitics).
- Weak parser guarantees: fallback defaults exist, but no parse quality score / schema version / validation errors for downstream reliability control.
- Missing idempotency primitives (`eventId`, `dedupKey`) for event replay and multi-agent consistency.
- Missing direct integration fields required by downstream agents: `expectedVolatilityRegime`, `effectiveUntil`, `staleAfter`, typed `riskFlags`.
- Observability is partial: no standardized metrics on drop reasons, latency buckets, source hit rates, or signal-to-trade attribution.

## 3. Improved Grok Agent Design

### 3.1 Responsibilities

- Ingest real-time text/news feeds (X posts, macro headlines, scheduled events).
- Normalize and classify events into predefined taxonomy.
- Compute directional sentiment + event impact scores specific to `XAUUSD`.
- Emit deterministic JSON signal packets with schema versioning.
- Publish alerts for high-impact regime shifts.
- Persist raw + normalized records for audit, replay, and model calibration.

### 3.2 Processing Pipeline

1. **Ingestion**
- Pull from providers (X/news/calendar/internal feeds).
- Attach source metadata (`source`, `publisher`, `url`, `publishedAt`).

2. **Normalization**
- Clean text, language normalization, entity extraction (`Fed`, `CPI`, `NFP`, `Trump`, `UST10Y`, `DXY`).
- Map to taxonomy: `MONETARY_POLICY`, `INFLATION`, `LABOR`, `GEOPOLITICS`, `USD_FLOW`, `REAL_YIELD`.

3. **Relevance Gate (Gold-specific)**
- Compute `relevanceScore` in `[0..1]` using entity/topic match + historical response templates.
- Drop if `relevanceScore < minRelevance` (configurable).

4. **Signal Scoring**
- Calculate:
  - `direction`: `BULLISH_GOLD | BEARISH_GOLD | NEUTRAL`
  - `impactScore`: weighted directional strength
  - `confidence`: extraction/classification certainty
  - `urgency`: `LOW | MEDIUM | HIGH | CRITICAL`

5. **Conflict & Aggregation**
- Cluster concurrent events by topic/time.
- Resolve conflicts into `netBias` + `conflictLevel`.

6. **Decay & TTL**
- Apply time decay by event type.
- Set `effectiveUntil` and `staleAfter`.

7. **Publish + Persist**
- Emit structured payload to message bus/flow context.
- Save raw event, normalized signal, and scoring diagnostics.

### 3.3 Output Schema (JSON)

```json
{
  "schemaVersion": "grok.signal.v2",
  "runId": "run_1774000000000_ab12cd",
  "signalId": "sig_1774000000123_fed_cpi",
  "eventId": "evt_fed_2026-03-25_1",
  "dedupKey": "FED|RATE_GUIDANCE|2026-03-25T13:30:00Z",
  "symbol": "XAUUSD",
  "publishedAt": "2026-03-25T13:30:00.000Z",
  "ingestedAt": "2026-03-25T13:30:01.210Z",
  "event": {
    "type": "MONETARY_POLICY",
    "topic": "FED_FORWARD_GUIDANCE",
    "actors": ["FED", "POWELL"],
    "summary": "Fed statement remains hawkish, real yields expected to stay elevated.",
    "source": {
      "provider": "x_news",
      "publisher": "@reliable_macro_feed",
      "url": "https://x.com/...",
      "reliability": 0.86
    }
  },
  "scores": {
    "relevanceScore": 0.92,
    "impactScore": -0.74,
    "confidence": 0.81,
    "novelty": 0.63,
    "urgency": "HIGH",
    "conflictLevel": 0.22
  },
  "signal": {
    "direction": "BEARISH_GOLD",
    "horizon": "INTRADAY",
    "netBias": -0.68,
    "riskFlags": ["EVENT_RISK", "VOLATILITY_EXPANSION"],
    "expectedVolatilityRegime": "HIGH"
  },
  "lifecycle": {
    "effectiveFrom": "2026-03-25T13:30:00.000Z",
    "effectiveUntil": "2026-03-25T16:30:00.000Z",
    "staleAfter": "2026-03-25T18:30:00.000Z"
  },
  "diagnostics": {
    "parseQuality": 0.94,
    "dropped": false,
    "dropReasons": [],
    "latencyMs": 1210
  }
}
```

## 4. Integration with Multi-Agent System

- **Market Agent**
- Consumes `signal.direction`, `expectedVolatilityRegime`, `effectiveUntil` to adapt market regime assumptions.

- **Correlation Agent**
- Uses event tags (`USD_FLOW`, `REAL_YIELD`, `RISK_OFF`) to reweight correlation priors for `DXY`, `US10Y`, `SP500`, `USDJPY`.

- **Analysis Agent**
- Merges Grok `netBias` with technical/microstructure features.
- Computes EV-aware action: no trade if news bias conflicts with price structure and EV < threshold.

- **Risk/Execution Agents**
- Use `urgency`, `riskFlags`, `expectedVolatilityRegime` to reduce size, widen/avoid entry, or trigger temporary block.

## 5. Data Pipeline

- **Raw Event Store**: immutable input for replay/backtest.
- **Normalized Signal Store**: schema `grok.signal.v2` for downstream consumption.
- **Aggregation Windows**: 5m / 15m / 1h sentiment rollups with decay.
- **Replay Interface**: query by `runId`, `signalId`, `eventId` to reproduce decisions.
- **Contract Enforcement**: JSON schema validation at publish boundary; reject invalid packets.

## 6. Signal Logic

- **Directional mapping (gold)**
- Hawkish Fed / higher real yield / stronger DXY => bearish gold bias.
- Dovish Fed / weaker DXY / geopolitical risk-off => bullish gold bias.

- **Composite score**
- `netBias = directionalImpact * relevance * confidence * sourceReliability * decay`
- Trade-facing value should be bounded to `[-1, 1]`.

- **Gating**
- Drop or downgrade when:
- `relevanceScore < threshold`
- stale beyond `effectiveUntil`
- unresolved high conflict (`conflictLevel > maxConflict`)

- **Fallback**
- If no valid signals in window, emit explicit neutral packet with `reason: NO_FRESH_NEWS_SIGNAL`.

## 7. Alert System

- Trigger alert when:
- `urgency in {HIGH, CRITICAL}`
- `abs(netBias) >= alertBiasThreshold`
- `event.type in {MONETARY_POLICY, INFLATION, LABOR, GEOPOLITICS}`

- Alert payload includes:
- `signalId`, `event.type/topic`, `direction`, `netBias`, `effectiveUntil`, `recommendedRiskMode`.

- Severity mapping:
- `CRITICAL`: temporary execution block / human review mandatory.
- `HIGH`: reduced size mode + stricter slippage controls.

## 8. Monitoring & Metrics

- **Data quality**
- parse success rate, schema validation failure rate, dedup hit rate.

- **Latency**
- ingest-to-publish latency p50/p95/p99.

- **Signal quality**
- relevance pass rate, conflict rate, stale drop rate.

- **Trading attribution**
- signal-to-trade conversion, win rate by event type, PnL by signal direction bucket.

- **Operational**
- provider error rate, timeout rate, fallback activation count.

## 9. Future Improvements

- Multi-source cross-verification (X + calendar + wire) before high-impact promotion.
- Adaptive thresholds by volatility regime and session (Asia/London/NY).
- Online calibration for `confidence` and `sourceReliability` with rolling outcomes.
- Embedding-based novelty/dedup to reduce repeated narrative noise.
- Causal tagging between news shocks and realized move for better EV estimation.
- Prompt/version governance with A/B tracking and drift alarms.
