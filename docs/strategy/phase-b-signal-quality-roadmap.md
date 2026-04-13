# Phase B - Signal Quality Roadmap (2-4 Weeks)

## 1. Goal
Phase B tập trung nâng chất lượng tín hiệu để tăng expectancy và độ ổn định quyết định lệnh trong các regime thị trường khác nhau, nhưng vẫn giữ nguyên nguyên tắc reliability từ Phase A.

Mục tiêu định lượng:
- Giảm false-positive signal trong regime sideway/high-vol.
- Cải thiện calibration của confidence để confidence phản ánh đúng xác suất thắng thực tế.
- Tăng chất lượng aggregation bằng dynamic weighting theo regime + time window.

## 2. Scope
1. Nâng `Analysis Agent V2` với microstructure features.
2. Bổ sung regime tagging (trend/range/high-vol).
3. Triển khai dynamic weighting cho aggregation.
4. Thêm confidence calibration bằng rolling outcomes (Platt/isotonic).

Ngoài phạm vi Phase B:
- Smart execution policy nâng cao (Phase C).
- Full A/B governance platform (Phase D).

## 3. Workstreams

### 3.1 Analysis V2 - Microstructure Features
Feature set tối thiểu:
- `slope`: độ dốc giá ngắn hạn.
- `accel`: thay đổi độ dốc (gia tốc).
- `wickRatio`: tỷ lệ râu nến / thân nến.
- `breakoutFailureCount`: số lần phá vỡ thất bại trong lookback window.

Yêu cầu kỹ thuật:
- Chuẩn hóa feature theo timeframe (`M1`, `M5`, `M15`).
- Có fallback khi thiếu data (đánh cờ degraded, không crash flow).
- Ghi log feature snapshot với `runId`, `symbol`, `stage=analysis`.

Deliverables:
- `analysis.agent.v2` cập nhật schema output.
- Unit tests cho từng feature extractor.
- Tài liệu feature definitions + edge cases.

### 3.2 Regime Tagging
Regime bắt buộc:
- `trend`
- `range`
- `high_vol`

Cách phân loại baseline:
- `trend`: directional move + slope đồng pha nhiều timeframe.
- `range`: biên độ hẹp, breakout thất bại lặp lại.
- `high_vol`: realized volatility và wick ratio tăng đột biến.

Deliverables:
- `regimeTag` + `regimeConfidence` trong analysis output.
- Backtest report theo từng regime.

### 3.3 Aggregation Dynamic Weighting
Nguồn tín hiệu đầu vào:
- Grok/news signal.
- Market microstructure signal.
- Correlation signal.

Cơ chế:
- Weight theo regime (`trend/range/high_vol`).
- Weight theo freshness/time window.
- Weight decay cho source có sai số gần đây cao.

Deliverables:
- Weight config versioned theo file (`config/weights/*.json`).
- Aggregation output có trường `weightsApplied` và `qualityFlags`.
- Contract tests cho schema output.

### 3.4 Confidence Calibration (Rolling)
Mô hình calibration:
- Baseline: Platt scaling.
- Option: Isotonic regression (khi đủ sample).

Cửa sổ rolling:
- `50-100` lệnh gần nhất theo setup/regime.

Yêu cầu:
- Tách `rawConfidence` và `calibratedConfidence`.
- Log calibration metrics: `ECE`, `Brier`, bucket accuracy.
- Nếu sample chưa đủ: fallback conservative (`calibratedConfidence <= rawConfidence`).

Deliverables:
- Calibration module/service.
- Calibration report endpoint cho dashboard.
- Unit tests + regression tests.

## 4. Timeline (2-4 Weeks)

### Week 1
- Implement microstructure feature extractors.
- Thêm regime tagging baseline.
- Unit tests cho feature/regime.

### Week 2
- Dynamic weighting trong aggregation.
- Contract tests + integration tests flow.
- Shadow run với logging đầy đủ.

### Week 3
- Platt calibration rolling.
- Dashboard metrics cho calibration.
- Backtest + forward test small size.

### Week 4 (optional hardening)
- Isotonic calibration path.
- Tối ưu threshold theo regime.
- Chốt release candidate + runbook.

## 5. Data, Logging, Metrics
Log fields bắt buộc bổ sung:
- `runId`, `symbol`, `stage`, `regimeTag`, `rawConfidence`, `calibratedConfidence`, `weightsApplied`, `latencyMs`.

Metrics theo dõi:
- Win rate theo regime.
- Expectancy theo regime.
- ECE/Brier theo tuần.
- False-breakout rate trước/sau rollout.
- No-trade rate do conflict/degraded quality.

## 6. Test Plan
1. Unit tests
- Feature extractor tests (slope/accel/wick/breakout-failure).
- Regime classifier tests.
- Calibration math tests (Platt/isotonic).

2. Contract tests
- Schema `analysis output` và `aggregation output`.
- Backward compatibility cho downstream agents.

3. Integration tests
- End-to-end flow: Grok -> Aggregation -> Analysis -> Risk -> Trading.
- Cases stale data / missing feed / degraded mode.

4. Replay/Backtest
- Replay theo `runId` để so sánh before/after.
- Backtest split theo regime + session.

## 7. Rollout Strategy
- Step 1: Shadow mode (không vào lệnh thật).
- Step 2: Canary với small size + strict guardrail.
- Step 3: Progressive rollout theo symbol/session.

Rollback criteria:
- ECE tăng vượt ngưỡng cảnh báo.
- Execution failure hoặc drawdown vượt policy.
- Regime classifier drift bất thường.

## 8. Definition of Done
- Analysis V2 có microstructure + regime output ổn định.
- Aggregation dùng dynamic weights và log đầy đủ `weightsApplied`.
- Confidence đã calibrated với rolling outcomes.
- Test suite pass (unit/contract/integration).
- Dashboard hiển thị được signal quality + calibration KPIs.
- Có runbook rollout/rollback cho production.

## 9. Dependencies
- Phase A reliability controls đã active (breaker/freeze/freshness guard).
- Dataset outcomes đủ chất lượng cho calibration rolling.
- OMS/Monitoring API sẵn sàng để theo dõi KPI rollout.
