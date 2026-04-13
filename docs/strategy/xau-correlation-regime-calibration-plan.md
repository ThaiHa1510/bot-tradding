# XAU Correlation Regime Calibration Plan

## 1. Mục tiêu
Cải thiện chất lượng component correlation trong signal bằng cách thay thế mapping heuristic tĩnh bằng calibration theo regime thị trường.

Kỳ vọng:
- Giảm tín hiệu sai khi mối quan hệ XAU với DXY/US10Y/SP500/USDJPY thay đổi theo bối cảnh.
- Tăng độ ổn định của `aggregation.finalScore` và `confidence`.
- Cải thiện expected value của setup intraday.

## 2. Hạn chế hiện tại
Hiện tại correlation component dùng rule đơn giản (gần như cố định dấu ảnh hưởng):
- Map tương quan thành bias vàng theo heuristic.
- Chưa có trọng số theo regime/time-of-day/session.
- Chưa có kiểm định drift mối quan hệ theo thời gian.

Hệ quả:
- Correlation signal có lúc đúng hướng dài hạn nhưng sai ở regime cụ thể.
- Dễ over-penalize hoặc over-boost signal market/news.

## 3. Regime cần phân loại

## 3.1 Market Structure Regime
- `TREND_UP`
- `TREND_DOWN`
- `RANGE`
- `HIGH_VOL_SPIKE`

## 3.2 Macro/Event Regime
- `NORMAL_NO_EVENT`
- `PRE_MAJOR_EVENT`
- `POST_MAJOR_EVENT`
- `RISK_OFF_SHOCK`

## 3.3 Session Regime
- `ASIA`
- `LONDON`
- `NY`
- `LONDON_NY_OVERLAP`

## 4. Hướng calibration correlation

## 4.1 Rolling Correlation Surface
Tính rolling correlation nhiều cửa sổ:
- short (15m-60m)
- medium (4h)
- session window

Theo từng asset:
- XAU-DXY
- XAU-US10Y
- XAU-SP500
- XAU-USDJPY

## 4.2 Regime-Conditional Mapping
Thay vì map cố định, dùng hàm theo regime:

```txt
goldBias(asset) = f(corr_value, regime, session, event_context)
```

Ví dụ:
- Regime `RISK_OFF_SHOCK`: weight DXY/US10Y tăng.
- Regime `RANGE`: giảm weight correlation component, tránh overfit nhiễu.

## 4.3 Confidence by Stability
Thêm `corrStabilityScore`:
- cao khi quan hệ tương quan ổn định trong N window gần nhất.
- thấp khi dấu tương quan đổi liên tục.

```txt
corrConfidence = baseConfidence * corrStabilityScore
```

## 5. Thiết kế output schema đề xuất
```json
{
  "schemaVersion": "correlation.regime.v1",
  "symbol": "XAUUSD",
  "timestamp": "2026-04-07T09:00:00.000Z",
  "regime": {
    "market": "RANGE",
    "macro": "NORMAL_NO_EVENT",
    "session": "LONDON"
  },
  "assets": {
    "DXY": { "corr": -0.42, "mappedBias": 0.31, "weight": 0.35 },
    "US10Y": { "corr": -0.37, "mappedBias": 0.22, "weight": 0.30 },
    "SP500": { "corr": -0.11, "mappedBias": 0.04, "weight": 0.20 },
    "USDJPY": { "corr": -0.28, "mappedBias": 0.12, "weight": 0.15 }
  },
  "scores": {
    "corrComposite": 0.20,
    "corrStabilityScore": 0.78,
    "corrConfidence": 0.66
  },
  "diagnostics": {
    "windowShortMin": 60,
    "windowMediumMin": 240,
    "driftFlag": false
  }
}
```

## 6. Tích hợp với hệ hiện tại

## 6.1 Correlation Service
- Mở rộng từ snapshot hiện tại sang `regime-aware correlation output`.
- Trả thêm:
  - regime tags,
  - stability,
  - mapped bias theo asset.

## 6.2 Aggregation Service
- Thay `mapCorrelationToGoldBias` tĩnh bằng input đã calibrated.
- Dùng `corrConfidence` để scale correlation component.
- Khi `driftFlag=true`: giảm weight correlation hoặc bật degraded mode.

## 6.3 Analysis Agent V2
- Dùng regime-correlation để điều chỉnh:
  - confidence,
  - EV threshold,
  - hold/no-trade decisions.

## 7. Phương pháp calibration

## 7.1 Offline Backtest
- Segment theo regime/session.
- Tối ưu weight + mapping function theo objective:
  - expectancy,
  - drawdown-adjusted return,
  - calibration error.

## 7.2 Walk-forward Validation
- Train calibration trên window lịch sử.
- Test trên window tiếp theo (không overlap).
- Lặp lại để đo tính ổn định.

## 7.3 Online Drift Monitoring
- Theo dõi dấu/magnitude correlation drift.
- Khi drift vượt ngưỡng => hạ confidence correlation component.

## 8. KPI cần theo dõi
- Correlation component hit-rate theo regime.
- Delta expectancy trước/sau calibration.
- Số lần `driftFlag` và ảnh hưởng tới no-trade rate.
- Calibration error của `corrConfidence`.

## 9. Lộ trình triển khai

## Phase 1 (1 sprint)
- Bổ sung regime tagging + corrStabilityScore.
- Lưu dữ liệu correlation đã enrich vào DB/log.

## Phase 2 (1-2 sprint)
- Triển khai mapping theo regime trong aggregation.
- A/B test với heuristic baseline.

## Phase 3 (liên tục)
- Online recalibration định kỳ (daily/weekly).
- Tự động điều chỉnh ngưỡng khi drift cao.

## 10. Kết luận
Correlation là thành phần quan trọng nhưng biến thiên mạnh theo regime. 
Muốn bot XAU ổn định hơn, cần chuyển từ mapping tĩnh sang mapping được calibration và giám sát drift theo thời gian thực.
