# Gold Trading Parameter Glossary

Tài liệu này mô tả ý nghĩa các tham số chính trong flow `Grok -> Analysis -> Risk -> Trading`.

## 1) Grok sentiment (`state.grok`)

| Tham số | Kiểu | Ý nghĩa | Ví dụ |
|---|---|---|---|
| `trend` | `up \| down \| sideway` | Hướng thiên kiến thị trường do Grok suy luận từ tin tức/X | `up` |
| `confidence` | `number` (0..1) | Độ tin cậy của nhận định `trend` | `0.78` |
| `reason` | `string` | Tóm tắt ngắn vì sao có trend đó | `Fed dovish, USD yếu` |
| `xSignals[]` | `array` | Danh sách tín hiệu sự kiện từ X/headlines | xem dưới |
| `xSignals[].actor` | `string` | Chủ thể phát biểu/sự kiện | `Fed`, `Trump` |
| `xSignals[].impact` | `bullish \| bearish \| neutral` | Tác động lên vàng | `bullish` |
| `xSignals[].confidence` | `number` (0..1) | Độ chắc chắn của riêng tín hiệu đó | `0.7` |
| `keyDrivers[]` | `string[]` | Các động lực chính | `real yields giảm` |
| `riskFlags[]` | `string[]` | Cờ rủi ro cần lưu ý | `NFP sắp ra` |

Ghi chú:
- Parser chuẩn hóa `confidence` về `[0,1]`.
- Nếu parse JSON lỗi thì fallback: `trend=sideway`, `confidence=0.5`.

## 2) Market snapshot (`state.analysis.market`)

| Tham số | Kiểu | Ý nghĩa | Ví dụ |
|---|---|---|---|
| `symbol` | `"XAUUSD"` | Mã giao dịch | `XAUUSD` |
| `price` | `number` | Giá hiện tại | `2364.2` |
| `change24hPct` | `number` (%) | % thay đổi trong 24h gần nhất so với mốc 24h trước | `0.72` hoặc `-0.45` |
| `volatility` | `number` | Chỉ số biến động ngắn hạn (quy ước nội bộ) | `0.45` |
| `timestamp` | `ISO string` | Thời điểm snapshot | `2026-03-18T10:00:00.000Z` |

`change24hPct` được dùng để xác nhận hướng lệnh:
- BUY khi `trend=up` và `change24hPct >= 0`
- SELL khi `trend=down` và `change24hPct <= 0`

## 3) Analysis signal (`state.analysis.signal`)

| Tham số | Kiểu | Ý nghĩa | Ví dụ |
|---|---|---|---|
| `action` | `BUY \| SELL \| HOLD` | Hành động đề xuất từ Analysis | `BUY` |
| `confidence` | `number` (0..1) | Kế thừa từ confidence của Grok sentiment | `0.78` |
| `reason` | `string` | Lý do tổng hợp sentiment + market | `...market change=0.72%...` |
| `riskLevel` | `LOW \| MEDIUM \| HIGH` | Mức rủi ro sơ bộ từ volatility | `MEDIUM` |

Ngưỡng hiện tại:
- `volatility > 0.8` => `HIGH`
- `volatility > 0.5` => `MEDIUM`
- còn lại => `LOW`

## 4) Intraday + forecast (`state.analysis.forecast15m`)

| Tham số | Kiểu | Ý nghĩa | Ví dụ |
|---|---|---|---|
| `horizonMinutes` | `15` | Khung dự báo | `15` |
| `expectedPrice` | `number` | Giá kỳ vọng sau 15 phút | `2364.58` |
| `expectedMovePct` | `number` (%) | % thay đổi kỳ vọng trong 15 phút | `0.0412` |
| `direction` | `up \| down \| sideway` | Hướng dự báo 15m | `up` |
| `confidence` | `number` (0..1) | Độ tin cậy dự báo | `0.69` |
| `reason` | `string` | Giải thích slope + sentiment bias | `slope5m=...` |

Ngưỡng phân loại `direction`:
- `abs(expectedMovePct) < 0.03` => `sideway`
- `> 0` => `up`
- `< 0` => `down`

## 5) Risk assessment (`state.risk`)

| Tham số | Kiểu | Ý nghĩa | Ví dụ |
|---|---|---|---|
| `blocked` | `boolean` | Có chặn giao dịch hay không | `true` |
| `level` | `LOW \| MEDIUM \| HIGH` | Mức rủi ro cuối | `HIGH` |
| `reasons[]` | `string[]` | Danh sách lý do quyết định risk | `Volatility too high` |
| `maxSizeMultiplier` | `number` (0.1..1) | Hệ số giảm khối lượng lệnh | `0.5` |

Một số rule chính:
- `volatility > 0.9` => block.
- `volatility > 0.6` => giảm size.
- Forecast confidence thấp (`<0.45`) => giảm size.
- Signal xung đột forecast (BUY nhưng forecast down, hoặc ngược lại) => block.

## 6) Trading decision (`state.trading`)

| Tham số | Kiểu | Ý nghĩa | Ví dụ |
|---|---|---|---|
| `executed` | `boolean` | Có đặt lệnh thành công hay không | `true` |
| `reason` | `string` | Lý do kết luận cuối cùng | `ensemble(...)` |
| `modelDecision.action` | `BUY \| SELL \| HOLD` | Kết quả vote ensemble | `BUY` |
| `modelDecision.confidence` | `number` (0..1) | Confidence sau tổng hợp vote | `0.74` |
| `modelDecision.trace[]` | `array` | Chi tiết phiếu từ analysis/forecast/gemini | `[{source:"gemini",...}]` |
| `order` | `object` | Thông tin lệnh nếu `executed=true` | `{ id, side, size... }` |
| `guardrail` | `object` | Quyết định guardrail execution | `{ allowed, adjustedSize... }` |
| `review` | `object` | Kết quả Human-in-the-loop | `{ required, approved... }` |

## 7) Observability/meta (`state.meta`)

| Tham số | Kiểu | Ý nghĩa | Ví dụ |
|---|---|---|---|
| `runId` | `string` | ID trace xuyên suốt 1 lần chạy flow | UUID |
| `stageTimings[]` | `array` | Thời gian từng stage (`startMs/endMs/durationMs`) | `[{stage:"grok",durationMs:1200}]` |
| `promptVersion` | `v1 \| v2` | Version prompt đã dùng cho Grok | `v2` |
| `promptExperiment` | `object` | Thông tin A/B (`variant`, `ratio`) | `{enabled:true,variant:"B"}` |

## 8) Ví dụ rút gọn

```json
{
  "grok": {
    "trend": "up",
    "confidence": 0.78,
    "reason": "Fed dovish tone, USD weaker"
  },
  "analysis": {
    "market": { "price": 2364.2, "change24hPct": 0.72, "volatility": 0.45 },
    "signal": { "action": "BUY", "confidence": 0.78, "riskLevel": "LOW" },
    "forecast15m": { "direction": "up", "expectedMovePct": 0.0412, "confidence": 0.69 }
  },
  "risk": { "blocked": false, "level": "LOW", "maxSizeMultiplier": 1 },
  "trading": { "executed": true, "modelDecision": { "action": "BUY", "confidence": 0.74 } }
}
```
