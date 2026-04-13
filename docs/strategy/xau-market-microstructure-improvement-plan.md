# XAU Market Microstructure Improvement Plan

## 1. Mục tiêu
Nâng chất lượng signal ngắn hạn cho XAUUSD bằng cách bổ sung feature microstructure thay vì chỉ dùng các chỉ báo tổng quát (trend/change/volatility cơ bản).

Kỳ vọng:
- Giảm false entry trong giai đoạn nhiễu.
- Cải thiện timing vào lệnh (đặc biệt M1/M5/M15).
- Tăng chất lượng confidence và expected value estimation.

## 2. Hạn chế hiện tại
Feature market đang thiên về macro/meso-level:
- Trend direction đơn giản.
- Change percentage theo snapshot.
- Volatility tổng quát.

Thiếu lớp microstructure:
- Không đo quality của breakout/reversal tức thời.
- Không tách được momentum thật vs spike nhiễu.
- Không có execution context (spread/slippage regime) trong signal.

## 3. Bộ feature microstructure đề xuất

## 3.1 Price Dynamics
- `slope_short`: độ dốc gần nhất (3-8 nến).
- `acceleration_short`: gia tốc thay đổi slope.
- `return_dispersion`: độ phân tán return trong cửa sổ ngắn.
- `velocity_shock`: biên độ biến động tức thời so với baseline.

## 3.2 Candle Anatomy
- `wick_ratio_up`, `wick_ratio_down`: tỷ lệ râu nến trên/dưới.
- `body_efficiency`: thân nến / tổng biên độ nến.
- `close_location_value`: vị trí close trong biên độ nến.

## 3.3 Structure Quality
- `breakout_failure_count`: số lần breakout thất bại trong N nến.
- `retest_success_rate`: tỷ lệ retest thành công.
- `range_compression_score`: mức nén biên độ trước breakout.

## 3.4 Execution Context Proxies
- `spread_proxy`: proxy spread từ bid/ask hoặc nguồn broker.
- `slippage_proxy`: sai lệch entry expected vs fill gần nhất.
- `session_liquidity_tag`: phân loại phiên (Asia/London/NY/overlap).

## 4. Thiết kế pipeline feature

```txt
Raw ticks / merged broker points
  -> resample (M1/M5/M15)
  -> feature extraction (rolling windows)
  -> outlier handling / winsorize
  -> feature store (db + cache)
  -> analysis/aggregation consume
```

Nguyên tắc:
- Feature phải deterministic và reproducible theo `runId` + timestamp.
- Mọi transform phải lưu metadata (window, source, version).

## 5. Tích hợp với kiến trúc hiện tại

## 5.1 Analysis Agent V2
- Dùng feature microstructure để điều chỉnh:
  - `signal.action`
  - `signal.confidence`
  - `forecast15m.confidence`

## 5.2 Aggregation Service
- Thêm `marketQualityScore` từ microstructure.
- Dùng score này để:
  - nâng/hạ trọng số market component,
  - phạt confidence khi quality thấp.

## 5.3 Risk + Execution Guardrail
- Nếu `execution_context` xấu (spread/slippage cao):
  - giảm size,
  - hoặc block setup ngắn hạn.

## 6. Schema đề xuất cho feature snapshot
```json
{
  "schemaVersion": "market.microstructure.v1",
  "symbol": "XAUUSD",
  "timeframe": "M1",
  "timestamp": "2026-04-07T09:00:00.000Z",
  "features": {
    "slopeShort": 0.032,
    "accelerationShort": 0.011,
    "wickRatioUp": 0.42,
    "wickRatioDown": 0.18,
    "bodyEfficiency": 0.61,
    "breakoutFailureCount": 2,
    "rangeCompressionScore": 0.74,
    "spreadProxy": 0.09,
    "slippageProxy": 0.13,
    "sessionLiquidityTag": "LONDON_NY_OVERLAP"
  },
  "quality": {
    "marketQualityScore": 0.68,
    "dataFresh": true,
    "featureCoverage": 0.93
  }
}
```

## 7. Lộ trình triển khai

## Phase 1 (1 sprint)
- Bổ sung feature extractor cơ bản trong `market.service`/layer riêng.
- Lưu feature snapshot vào DB (hoặc table riêng).
- Đo metric: coverage, latency, null-rate.

## Phase 2 (1-2 sprint)
- Tích hợp vào `analysis.agent.v2` để điều chỉnh confidence.
- Thêm rule giảm false breakout / fade signal nhiễu.
- Chạy shadow mode so với baseline hiện tại.

## Phase 3 (liên tục)
- Regime-aware feature weighting.
- Online calibration theo rolling outcomes.
- A/B testing feature sets theo tuần.

## 8. KPI đo hiệu quả cải thiện
- False-entry rate (M1/M5) giảm bao nhiêu %.
- Precision của BUY/SELL signal theo session.
- Win-rate theo confidence bucket sau calibration.
- Slippage-adjusted expectancy.
- Tỷ lệ lệnh bị guardrail chặn do execution-context xấu.

## 9. Rủi ro triển khai và kiểm soát
- Overfitting rule microstructure:
  - Kiểm soát bằng walk-forward + out-of-sample.
- Feature drift theo session/regime:
  - Theo dõi drift metrics + threshold alerts.
- Latency tăng do feature extraction:
  - Giới hạn feature set lõi cho online inference.

## 10. Kết luận
Đây là hướng nâng cấp trọng yếu để bot chuyển từ mức tín hiệu “khá tổng quát” sang “vào lệnh chính xác hơn theo nhịp thị trường”.

Khi triển khai đúng, microstructure layer thường cải thiện mạnh ở:
- timing entry,
- tránh fake breakout,
- ổn định quality của confidence/EV cho XAU intraday.
