# XAU Aggregation Dynamic Weighting Plan

## 1. Ý nghĩa vấn đề
Aggregation hiện tại là **deterministic baseline** nghĩa là:
- Dùng công thức cố định và weight cố định (market/macro/correlation).
- Cùng một input pattern luôn cho cùng cách phân bổ trọng số.

Điểm yếu:
- Thị trường thay đổi theo regime (trend/range/high-vol/news-event/session).
- Weight cố định không phản ánh độ tin cậy từng component ở từng bối cảnh.

Ví dụ:
- Trong `high-vol + major news`, macro có thể đáng tin hơn market micro move.
- Trong `range + no-event`, market structure có thể quan trọng hơn macro noise.

Nếu vẫn giữ weight tĩnh, bot dễ:
- overreact ở regime này,
- underreact ở regime khác,
- confidence thiếu calibration theo bối cảnh.

## 2. Mục tiêu dynamic weighting
- Điều chỉnh `market/macro/correlation weights` theo context runtime.
- Tăng quality của `finalScore` và `confidence`.
- Giảm false positives khi component nào đó mất ổn định.

## 3. Context features dùng để điều chỉnh weight

## 3.1 Regime features
- `marketRegime`: TREND_UP, TREND_DOWN, RANGE, HIGH_VOL_SPIKE
- `eventRegime`: NORMAL, PRE_EVENT, POST_EVENT, SHOCK
- `sessionRegime`: ASIA, LONDON, NY, OVERLAP

## 3.2 Component quality features
- `marketQualityScore` (microstructure quality)
- `macroFreshnessScore` + `sourceReliability`
- `corrStabilityScore` + `driftFlag`

## 3.3 Execution context features
- spread/slippage proxies
- liquidity tag

## 4. Cơ chế weight adaptation đề xuất

## 4.1 Soft rule-based weighting (Phase 1)
Áp dụng trước vì dễ kiểm soát:

```txt
baseWeights = { market: 0.45, macro: 0.30, corr: 0.25 }

if PRE_EVENT or POST_EVENT: macro += 0.10, market -= 0.05, corr -= 0.05
if RANGE and no-event: market += 0.10, macro -= 0.05, corr -= 0.05
if corr driftFlag: corr -= 0.10, redistribute to market/macro by quality
```

Sau đó normalize tổng weight = 1.

## 4.2 Score-quality gating (Phase 1.5)
Scale weight theo quality:

```txt
effectiveWeight_i = baseWeight_i * quality_i
weights = normalize(effectiveWeight)
```

Với `quality_i` nằm trong `[0,1]`.

## 4.3 Learned meta-weighting (Phase 2)
- Train model nhẹ dự đoán weight vector theo regime + quality features.
- Giữ guardrails để tránh weight nhảy sốc.

## 5. Guardrails cho dynamic weighting
- Min/max per component:
  - market: [0.20, 0.60]
  - macro: [0.15, 0.55]
  - corr: [0.10, 0.45]
- Max delta mỗi lần update (smooth transition):
  - `|w_t - w_{t-1}| <= 0.10`
- Nếu context thiếu dữ liệu -> fallback về baseline deterministic.

## 6. Schema output mở rộng đề xuất
```json
{
  "schemaVersion": "aggregation.signal.v2",
  "weights": {
    "market": { "base": 0.45, "effective": 0.50, "reason": "range_regime" },
    "macro": { "base": 0.30, "effective": 0.25, "reason": "low_macro_freshness" },
    "correlation": { "base": 0.25, "effective": 0.25, "reason": "stable_corr" }
  },
  "context": {
    "marketRegime": "RANGE",
    "eventRegime": "NORMAL",
    "sessionRegime": "LONDON"
  },
  "scores": {
    "finalScore": 0.29,
    "confidence": 0.77
  }
}
```

## 7. Đo lường hiệu quả
- PnL/expectancy theo regime trước vs sau dynamic weighting.
- False-signal rate theo session/event window.
- Stability của confidence calibration.
- Tỷ lệ fallback về baseline (để theo dõi độ chín của hệ mới).

## 8. Lộ trình triển khai

## Phase 1 (nhanh, an toàn)
- Rule-based dynamic weighting + quality scaling.
- Shadow mode, không ảnh hưởng lệnh thật.

## Phase 2
- A/B test baseline vs dynamic theo runId cohorts.
- Promote nếu KPI cải thiện ổn định.

## Phase 3
- Meta-model weighting + online recalibration có guardrail.

## 9. Kết luận
Deterministic baseline là bước tốt để khởi động, nhưng không đủ cho thị trường thay đổi liên tục như XAU.
Dynamic weighting giúp aggregation phản ứng đúng bối cảnh hơn, từ đó tăng chất lượng signal và độ ổn định vận hành.
