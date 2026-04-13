# Agents Reference

Tài liệu tham chiếu cho 4 agent trong flow:
`grok-agent -> analysis-agent -> risk-agent -> trading-agent`

## 1) grok-agent

Source: `src/agents/grok.agent.ts`

### Mục tiêu
- Thu thập và chuẩn hóa sentiment thị trường vàng (XAUUSD) từ dữ liệu tin tức/X qua Grok.

### Input chính
- `ctx.services.grok.ask(prompt)`
- `ctx.state.meta.runId` (dùng seed cho A/B prompt)

### Output chính
- `state.grok`
  - `trend`: `up | down | sideway`
  - `confidence`: `0..1`
  - `reason`: tóm tắt nhận định
  - `xSignals[]`, `keyDrivers[]`, `riskFlags[]`
- `state.meta`
  - `promptVersion`
  - `promptExperiment` (A/B variant)

### Rule quan trọng
- Dùng prompt versioning/A-B qua `selectGrokPrompt(runId)`.
- Parse JSON an toàn bằng `safeParseSentiment`.
- Nếu parse lỗi: fallback `trend=sideway`, `confidence=0.5`.

## 2) analysis-agent

Source: `src/agents/analysis.agent.ts`

### Mục tiêu
- Kết hợp sentiment + market snapshot + intraday history để sinh signal và forecast 15 phút.

### Input chính
- `state.grok`
- `market.getGoldSnapshot()`
- `market.getIntradayHistoryFromBrokers("XAUUSD")`

### Output chính
- `state.analysis.market`
- `state.analysis.signal`
  - `action`: `BUY | SELL | HOLD`
  - `confidence`
  - `riskLevel`: `LOW | MEDIUM | HIGH`
- `state.analysis.forecast15m`
  - `expectedPrice`, `expectedMovePct`, `direction`, `confidence`

### Rule quan trọng
- BUY khi `trend=up`, `sentiment.confidence >= 0.65`, `change24hPct >= 0`.
- SELL khi `trend=down`, `sentiment.confidence >= 0.65`, `change24hPct <= 0`.
- `riskLevel` theo volatility:
  - `> 0.8` -> `HIGH`
  - `> 0.5` -> `MEDIUM`
  - còn lại -> `LOW`
- Forecast 15m dùng slope lịch sử + sentiment bias.

## 3) risk-agent

Source: `src/agents/risk.agent.ts`

### Mục tiêu
- Đánh giá rủi ro trước execution: có block lệnh hay giảm size hay không.

### Input chính
- `state.analysis.signal`
- `state.analysis.forecast15m`
- `state.analysis.market.volatility`

### Output chính
- `state.risk`
  - `blocked`: `boolean`
  - `level`: `LOW | MEDIUM | HIGH`
  - `reasons[]`
  - `maxSizeMultiplier`: `0.1..1`

### Rule quan trọng
- `volatility > 0.9` -> block.
- `volatility > 0.6` -> giảm size.
- Forecast confidence `< 0.45` -> giảm size.
- Signal xung đột forecast (BUY nhưng forecast down, SELL nhưng forecast up) -> block.
- Signal confidence thấp `< 0.55` -> giảm size.

## 4) trading-agent

Source: `src/agents/trading.agent.ts`

### Mục tiêu
- Tổng hợp quyết định cuối, áp guardrail + human review, rồi đặt lệnh broker.

### Input chính
- `state.analysis.signal`
- `state.analysis.forecast15m`
- `state.risk`
- Optional services: `gemini`, `guardrail`, `humanReview`, `broker`

### Output chính
- `state.trading`
  - `executed`
  - `reason`
  - `modelDecision` (kết quả ensemble)
  - `order` (nếu executed)
  - `guardrail`, `review`, `risk`

### Rule quan trọng
- Ensemble vote từ:
  - analysis signal
  - forecast15m
  - gemini (nếu có)
- Nếu gemini lỗi -> fallback vote `gemini-fallback` (không dừng flow).
- Nếu `risk.blocked` -> dừng.
- Guardrail có thể chặn hoặc điều chỉnh size.
- Human review có thể chặn ở bước cuối.
- Chỉ place order khi qua toàn bộ gate.

## 5) Flow orchestration

Source: `src/flows/gold.flow.ts`

- Thứ tự chạy: `grok -> analysis -> risk -> trading`
- Có schema validation ở mỗi stage.
- Có observability:
  - `flow_start`, `flow_end`, `flow_error`
  - `stage_start`, `stage_end`
  - `state.meta.stageTimings[]`

## 6) Dữ liệu rút gọn theo stage

```json
{
  "grok": { "trend": "up", "confidence": 0.78 },
  "analysis": {
    "signal": { "action": "BUY", "confidence": 0.78, "riskLevel": "LOW" },
    "forecast15m": { "direction": "up", "confidence": 0.69 }
  },
  "risk": { "blocked": false, "maxSizeMultiplier": 1 },
  "trading": { "executed": true, "modelDecision": { "action": "BUY", "confidence": 0.74 } }
}
```
