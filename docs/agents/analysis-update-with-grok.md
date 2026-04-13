# Analysis Layer Update With Grok v2

## Overview

This document describes how the analysis layer was updated to support the new Grok output schema (`grok.signal.v2`) while keeping backward compatibility with legacy `state.grok` payloads.

## What Changed

- Updated [analysis.agent.v2.ts](/Users/admin/Documents/Docker-setup/openclaw-gold-trading/src/agents/analysis.agent.v2.ts)
- Updated [analysis.agent.ts](/Users/admin/Documents/Docker-setup/openclaw-gold-trading/src/agents/analysis.agent.ts)

Both agents now resolve sentiment input in this priority order:

1. `state.grokSignal` (single v2 payload)
2. `state.grokSignals` (array of v2 payloads, latest by `publishedAt`)
3. `state.grok` (legacy payload)
4. fallback neutral sentiment

## Input Adaptation Rules

### 1) v2 Signal -> Legacy Sentiment Mapping

`grok.signal.v2` is converted to `GrokSentiment` for internal compatibility:

- `signal.direction` -> `trend`
  - `BULLISH_GOLD` -> `up`
  - `BEARISH_GOLD` -> `down`
  - `NEUTRAL` -> `sideway`
- `scores.confidence` -> `confidence`
- `event.summary` -> `reason`
- `event.topic` -> `keyDrivers[0]`
- `signal.riskFlags` -> `riskFlags`

### 2) Multiple Signals Handling

When `grokSignals` is provided, the latest signal by `publishedAt` is selected.

## New Risk Behavior in Analysis V2

In addition to existing calendar-based news gating (`NEWS_RISK_*`), analysis now applies Grok-driven news risk:

- If Grok signal is stale (`lifecycle.staleAfter < now`) -> ignored.
- If `urgency=CRITICAL` and `conflictLevel >= 0.65` -> **block** signal (`HOLD`).
- If `urgency=CRITICAL` or (`urgency=HIGH` + event risk flags) -> **reduce confidence** (factor `0.8`).

This gate runs before final action confirmation and can downgrade `BUY/SELL` to `HOLD`.

## Diagnostics Added

`analysis.diagnostics.grokIntegration` now includes:

- `source` (`grokSignal | grokSignals | grok | fallback`)
- `hasSignal`
- `signalId`
- `direction`
- `urgency`
- `netBias`
- `conflictLevel`
- `grokNewsRisk` decision (`active/mode/factor/reason`)

## Compatibility

- Existing flows that still write `state.grok` continue to work.
- New flows using `grokSignal` or `grokSignals` are supported without changing downstream interfaces.
- `gold.flow` validation remains valid because Grok agent still emits legacy `grok` fields.

## Operational Notes

- For stronger Grok influence, tune:
  - `ANALYSIS_V2_MIN_CONFIDENCE`
  - `ANALYSIS_V2_MIN_EV`
- Calendar news gate remains controlled by:
  - `NEWS_RISK_MODE`
  - `NEWS_RISK_CONF_FACTOR`
  - `NEWS_RISK_BEFORE_MIN`
  - `NEWS_RISK_AFTER_MIN`
  - `NEWS_RISK_EVENTS_UTC`

## Suggested Next Step

If needed, add weighted fusion from `grokSignal.signal.netBias` directly into confidence and expected value so the EV gate explicitly reflects news strength.
