# Grok + Aggregation Flow Guide

## 1. Mục tiêu tài liệu
Tài liệu này mô tả:
- Flow dữ liệu từ `grok` sang `aggregation` trong runtime hiện tại.
- Chức năng của từng stage trong `gold.flow`.
- Giải thích các hàm chính trong:
  - `src/agents/grok.agent.ts`
  - `src/services/aggregation.service.ts`

## 2. Flow tổng thể
Luồng hiện tại trong `gold.flow`:

```txt
Grok Agent -> Aggregation Stage -> Analysis Agent V2 -> Risk Agent -> Trading Agent
```

Chi tiết runtime:
1. `grokAgent` tạo sentiment + `grokSignal v2` (`schemaVersion = grok.signal.v2`).
2. Aggregation stage đọc:
   - market snapshot (`market.getGoldSnapshot()`)
   - `state.grokSignal` (hoặc fallback `state.grok`)
   - correlation snapshot (`correlation.getSnapshot("M15")`)
3. `AggregationService.evaluate()` trả về `aggregation.signal.v1` và lưu vào `state.aggregation`.
4. `analysis/risk/trading` chạy tiếp như cũ (non-breaking).

## 3. Grok Agent: chức năng và hàm chính
File: `src/agents/grok.agent.ts`

### 3.1 Vai trò
- Chuẩn hóa dữ liệu tin tức/sentiment thành dạng machine-readable.
- Tạo signal phiên bản v2 để downstream dùng ổn định qua schema.

### 3.2 Các hàm quan trọng
- `parseSentiment(raw)`
  - Parse JSON trả về từ provider Grok.
  - Validate/normalize các field: `trend`, `confidence`, `reason`, `xSignals`, `riskFlags`.
  - Nếu parse fail, fallback về sentiment trung tính.

- `safeParseSentiment(raw)`
  - Wrapper an toàn cho parse, luôn trả về `GrokSentiment` hợp lệ.

- `inferEventType(text)`
  - Rule-based classify loại sự kiện: `MONETARY_POLICY`, `INFLATION`, `LABOR`, `GEOPOLITICS`, ...

- `buildGrokSignalV2(input)`
  - Hàm lõi xây dựng payload chuẩn `grok.signal.v2`.
  - Tạo các phần:
    - `event`
    - `scores` (impact/confidence/relevance/urgency/conflict)
    - `signal` (direction/netBias/riskFlags)
    - `lifecycle` (effective/stale)
    - `diagnostics`

### 3.3 Output chính
- `state.grok`: legacy sentiment (giữ tương thích cũ)
- `state.grokSignal`: signal chuẩn mới `grok.signal.v2`

## 4. Aggregation Service: chức năng và hàm chính
File: `src/services/aggregation.service.ts`

### 4.1 Vai trò
- Hợp nhất tín hiệu market + macro/news + correlation.
- Trả về 1 signal duy nhất cho quyết định downstream:
  - `bias`
  - `finalScore`
  - `confidence`
  - `consensus`
  - `conflictIndex`

### 4.2 Hàm utility
- `clamp`, `clamp01`
  - Chuẩn hóa giá trị về miền hợp lệ.

- `toPositive`, `toBool`
  - Parse config từ env.

- `trendToDirection`
  - Map trend `up/down/sideway` -> `+1/-1/0`.

- `ageMs`
  - Tính tuổi dữ liệu theo timestamp.

- `applyDecay`
  - Freshness decay theo hàm mũ:
  - `effective = raw * exp(-age / halfLife)`

- `computeVariance`
  - Dùng để suy ra conflict giữa component scores.

- `mapCorrelationToGoldBias`
  - Map tương quan sang bias vàng (đang dùng `-correlation`).

### 4.3 Hàm lõi
- `AggregationService.fromEnv()`
  - Nạp cấu hình `AGG_*`:
    - weight, threshold, conflict, half-life, degraded mode.

- `evaluate(input)`
  - Pipeline:
    1. Tính `marketScore`.
    2. Tính `macroScore` từ `grokSignal` hoặc fallback `grok`.
    3. Tính `corrScore` từ correlation snapshot.
    4. Nếu thiếu market -> trả ngay `NO_TRADE`.
    5. Gộp weighted score -> `finalScore`.
    6. Tính `conflictIndex`, `consensus`, `freshnessScore`.
    7. Tính `confidence` + penalty conflict.
    8. Nếu degraded mode -> cap confidence.
    9. Quy đổi `bias` + confidence gate.
    10. Trả output `aggregation.signal.v1`.

## 5. Output schema của Aggregation
`AggregationService.evaluate()` trả:

```json
{
  "schemaVersion": "aggregation.signal.v1",
  "runId": "run_...",
  "symbol": "XAUUSD",
  "generatedAt": "2026-03-27T09:00:00.000Z",
  "bias": "BUY_BIAS|SELL_BIAS|NEUTRAL|NO_TRADE",
  "finalScore": 0.31,
  "confidence": 0.79,
  "consensus": 0.67,
  "conflictIndex": 0.24,
  "components": {
    "market": { "score": 0.4, "weight": 0.45, "ageMs": 800 },
    "macro": { "score": 0.3, "weight": 0.3, "ageMs": 1200 },
    "correlation": { "score": 0.2, "weight": 0.25, "ageMs": 2000 }
  },
  "riskFlags": ["EVENT_RISK"],
  "diagnostics": {
    "activeComponents": 3,
    "degradedMode": false,
    "dropReasons": []
  }
}
```

## 6. Tích hợp trong gold.flow
File: `src/flows/gold.flow.ts`

Aggregation stage hiện chạy ngay sau Grok:
- lấy market + correlation snapshot
- xây input cho aggregation
- `mergeAgentOut({ aggregation: aggregationOut })`

Design hiện tại là non-blocking:
- Nếu aggregation lỗi: log warn `aggregation_stage_failed`
- Flow vẫn tiếp tục sang `analysis/risk/trading`

## 7. Env cần quan tâm
Trong `example.env`:
- `AGG_MARKET_WEIGHT`
- `AGG_MACRO_WEIGHT`
- `AGG_CORR_WEIGHT`
- `AGG_BUY_THRESHOLD`
- `AGG_SELL_THRESHOLD`
- `AGG_CONFLICT_SOFT`
- `AGG_CONFLICT_HARD`
- `AGG_CONFIDENCE_MIN`
- `AGG_MARKET_HALFLIFE_MS`
- `AGG_MACRO_HALFLIFE_MS`
- `AGG_CORR_HALFLIFE_MS`
- `AGG_ENABLE_DEGRADED_MODE`

## 8. Checklist review nhanh
1. `grokSignal` có đúng `schemaVersion = grok.signal.v2` không?
2. `state.aggregation` có xuất hiện sau stage aggregation không?
3. `dropReasons` có phản ánh đúng missing/stale component không?
4. `bias` và `confidence` có ổn định khi data thiếu (degraded mode)?
5. `AGG_*` đã được set đúng profile môi trường chưa?

