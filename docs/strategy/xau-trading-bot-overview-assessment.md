# XAU Trading Bot Overview & Assessment

## 1. Mục tiêu tài liệu
Tài liệu này dùng để đánh giá nhanh hệ thống bot trading XAUUSD hiện tại:
- Flow thực thi end-to-end.
- Năng lực hiện có và giới hạn.
- Hướng phát triển theo phase để tăng độ ổn định, win-rate và khả năng vận hành production.

## 2. Flow hiện tại (as-is)

```txt
Data Inputs
  ├─ Market snapshot + intraday
  ├─ Grok news/sentiment (v2 signal)
  └─ Correlation snapshot (DXY, US10Y, SP500, USDJPY)

gold.flow
  1) Grok Agent
  2) Aggregation Stage
  3) Analysis Agent V2
  4) Risk Agent
  5) Trading Agent
  6) Execution Guardrail + OMS + Bridge/Execution
```

Thành phần vận hành đi kèm:
- OMS API + dashboard monitoring.
- DB persistence (orders/commands + market data).
- Worker market-data ingest độc lập.
- Human-review mode (auto/manual).

## 3. Năng lực hiện tại (điểm mạnh)

### 3.1 Kiến trúc
- Multi-agent pipeline rõ ràng, có stage tách biệt.
- Có schema version cho tín hiệu news (`grok.signal.v2`) và aggregation (`aggregation.signal.v1`).
- Có observability cơ bản theo run/stage.

### 3.2 Quản trị lệnh
- OMS đã có các action chính: place/approve/reject/close/update stops.
- Có queue bridge để tích hợp MT5 execution.
- Có monitoring endpoint và dashboard để theo dõi trạng thái lệnh.

### 3.3 Quản trị rủi ro
- Có risk gating trước khi vào lệnh.
- Có execution guardrail + confidence gate.
- Có degraded mode cho aggregation khi thiếu dữ liệu.

### 3.4 Dữ liệu
- Đã có persistence market tick/candle theo timeframe.
- Có ingest worker tách riêng giúp giảm phụ thuộc vào flow runtime.

## 4. Hạn chế chính (điểm cần cải thiện)

### 4.1 Chất lượng signal
- Market feature hiện còn đơn giản (chưa khai thác microstructure sâu).
- Xem tài liệu chi tiết: `docs/strategy/xau-market-microstructure-improvement-plan.md`.
- Correlation mapping đang khá heuristic, chưa có calibration theo regime.
- Xem tài liệu chi tiết: `docs/strategy/xau-correlation-regime-calibration-plan.md`.
- Aggregation mới ở mức deterministic baseline, chưa có dynamic weighting theo bối cảnh thị trường.
- Xem tài liệu chi tiết: `docs/strategy/xau-aggregation-dynamic-weighting-plan.md`.

### 4.2 Mô hình quyết định
- Chưa có lớp meta-model calibration chính thức (probability calibration cho confidence).
- Chưa có policy optimizer theo expected value theo từng setup regime.

### 4.3 Vận hành production
- Chưa có cơ chế canary/shadow mode đầy đủ cho từng thay đổi model/prompt.
- Chưa có circuit-breaker đa tầng dựa trên PnL intraday/latency/error burst.

### 4.4 Đánh giá hiệu suất
- Chưa có dashboard chuyên sâu cho quality metrics: calibration error, expectancy theo bucket, slippage attribution.

## 5. Đánh giá khả năng phục vụ trading XAU hiện tại
Mức độ hiện tại: **khá tốt cho giai đoạn pre-production / controlled live**.

Có thể dùng cho mục tiêu:
- Semi-auto trading với giám sát.
- Thu thập dataset chất lượng để nâng model.
- Tối ưu risk/execution framework.

Chưa nên coi là fully autonomous production ở quy mô lớn cho tới khi hoàn thiện:
- calibration + adaptive weighting,
- regime-aware policies,
- advanced risk/circuit-breaker,
- đầy đủ backtest/replay/forward test governance.

## 6. Roadmap phát triển đề xuất

## Phase A – Reliability First (ngắn hạn, 1-2 tuần)
- Kế hoạch triển khai chi tiết: `docs/reliability/phase-a-reliability-first-execution-plan.md`
- Core scope: error taxonomy, circuit breaker, freshness guard, freeze policy, runbook, reliability dashboard.

## Phase B – Signal Quality (2-4 tuần)
- Roadmap chi tiết: `docs/strategy/phase-b-signal-quality-roadmap.md`
- Nâng Analysis V2:
  - microstructure features (slope/accel/wick ratio/breakout failure),
  - regime tagging (trend/range/high-vol).
- Dynamic weighting cho aggregation theo regime/time window.
- Calibration confidence bằng rolling outcomes (Platt/isotonic).

## Phase C – Execution Quality (2-3 tuần)
- Slippage model theo session/vol regime.
- Smart order policy (entry tolerance, retry window, cancel rules).
- Tách signal quality score vs execution quality score và feedback loop vào sizing.

## Phase D – Research & Governance (liên tục)
- Replay framework theo `runId` để tái hiện quyết định.
- A/B test framework cho prompt/model/weight configs.
- KPI board chuẩn cho quant review hằng tuần.

## 7. KPI nên theo dõi định kỳ
- Win rate, payoff ratio, expectancy/trade.
- Max drawdown intraday/weekly.
- Confidence calibration error (ECE/Brier).
- Slippage mean/p95 theo session.
- Execution reject rate và time-to-fill.
- Tỷ lệ no-trade do risk/aggregation conflict.

## 8. Khuyến nghị vận hành thực tế
- Giữ `human-review` cho các tín hiệu confidence trung bình hoặc event-risk cao.
- Giới hạn số lệnh/ngày theo volatility regime.
- Ưu tiên ổn định execution + risk trước khi tăng tần suất vào lệnh.
- Mọi thay đổi model/weight/prompt phải qua shadow period trước khi promote.

## 9. Kết luận
Bot XAU hiện đã có nền tảng kỹ thuật tốt: kiến trúc multi-agent, OMS, persistence, và guardrail.
Để đạt mức production trading bền vững, trọng tâm tiếp theo cần là:
1. **calibration và adaptive signal quality**,
2. **execution robustness**,
3. **governance/replay/A-B discipline**.

Tài liệu này là baseline để review định kỳ mỗi sprint và cập nhật maturity của hệ thống.
