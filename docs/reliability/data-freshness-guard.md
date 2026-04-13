# 🧠 1. Bản chất vấn đề (quan trọng)

Không phải tất cả news đều “ngang nhau”.
  👉 Market luôn:
  - ưu tiên tin mới hơn
  - ưu tiên tin mạnh hơn
  - ưu tiên tin được market confirm
## 🔥 2. Cách đúng: biến news thành “signal có trọng số”
Thay vì:
  tin A = bullish
  tin B = bearish
→ conflict
👉 bạn phải tính:
effective_signal = impact × confidence × decay × priority
## ⚙️ 3. Các yếu tố quyết định tin nào thắng

### 1️⃣ Recency (độ mới)
  tin mới > tin cũ
👉 dùng decay:
decay = exp(-time / tau)

### 2️⃣ Impact (độ mạnh)
CPI, FOMC → cực mạnh
blog / tweet → yếu
### 3️⃣ Confidence (độ chắc)
  rõ ràng → cao
  ambiguous → thấp
### 4️⃣ Event Priority (rất quan trọng)
👉 Bạn cần ranking:
Event	Priority
- FOMC / CPI	1.0
- Fed speech	0.8
- Macro data	0.6
- Geo news	0.5
- Random news	0.3
### 🧮 4. Công thức tổng hợp nhiều tin
👉 Với nhiều tin:
```
total_news_score =
  Σ (direction × impact × confidence × decay × priority)
```

Ví dụ:
Tin A (bullish):
impact=5, conf=0.8, decay=0.7 → = +2.8

Tin B (bearish, mới hơn):
impact=4, conf=0.9, decay=1.0 → = -3.6

→ total = -0.8 → bearish thắng
### 🧠 5. Conflict Resolution (giải quyết mâu thuẫn)
- 🔴 Case 1: Tin mới override tin cũ
  IF new_event.priority cao
  AND opposite direction
  → override
- 🟡 Case 2: Hai tin ngang nhau
  → total ≈ 0
  → signal = neutral
  → NO TRADE
- 🟢 Case 3: Tin cũ vẫn còn hiệu lực
  IF decay vẫn lớn
  → vẫn tính vào score
### 🔥 6. Kết hợp với Market (QUAN TRỌNG NHẤT)
👉 News chỉ là “ý kiến”, market mới là “phán quyết”

Rule vàng:
IF news bullish BUT market không follow
→ ignore news

IF news bearish AND market confirm
→ tăng weight
Ví dụ:
Tin tốt cho vàng (bullish)
Nhưng:
- DXY tăng mạnh
- Gold giảm

→ market reject news
→ bỏ signal
### ⚙️ 7. Thêm “Dominant Narrative” (rất mạnh)
👉 Thay vì từng tin riêng lẻ:

system phải biết:
"hiện tại market đang trade narrative gì?"
Ví dụ:
Narrative 1: “Fed sẽ giảm lãi suất” → bullish gold
Narrative 2: “Inflation vẫn cao” → bearish gold
👉 Bạn cần track:

{
  "dominant_narrative": "hawkish_fed",
  "strength": 0.7
}
Rule:
- tin phù hợp narrative → tăng weight
- tin trái narrative → giảm weight
### 🚨 8. Anti-noise rules (rất quan trọng)
❌ Không phản ứng ngay với mọi tin
Require:
- minimum impact
- hoặc nhiều tin cùng hướng
✅ Delay nhỏ để confirm
wait 1–2 candles
→ xem market reaction
### 🧠 9. Kiến trúc bạn nên dùng
Grok Agent → multiple news signals
        ↓
News Aggregator (scoring + decay + priority)
        ↓
Dominant Narrative Engine
        ↓
Aggregation Layer (with market + correlation)
### 💬 10. Kết luận
👉 Khi tin trái nhau:
❌ không chọn “tin đúng”
✅ mà tính:
tin nào có trọng số lớn hơn trong thời điểm đó
Công thức cuối cùng bạn nên dùng:
```
final_news_signal =
  Σ (direction × impact × confidence × decay × priority × narrative_fit)
```
Và rule quan trọng nhất:
🧠 “News dự đoán, market xác nhận”

# Implement News Aggregation Engine

## 🧠 1. Mục tiêu module
Module này sẽ:
Nhận nhiều news từ Grok Agent
Xử lý:
- decay theo thời gian
- priority theo event
- conflict giữa các tin
Output:
- final_news_signal (numeric)
- bias (bullish/bearish/neutral)
confidence
dominant narrative
## 🏗️ 2. Kiến trúc module
```
[Grok Outputs]
     ↓
[Normalization]
     ↓
[Decay Engine]
     ↓
[Priority Engine]
     ↓
[Aggregation Engine]
     ↓
[Conflict Resolver]
     ↓
[Narrative Engine]
     ↓
[Final Output]
```
## 📥 3. Input Schema (bắt buộc chuẩn hóa)
{
  "id": "news_123",
  "timestamp": 1710000000,
  "sentiment": "bullish | bearish | neutral",
  "impact_score": 1-5,
  "confidence": 0-1,
  "event_type": "CPI | FOMC | GEO | MACRO | OTHER"
}
## ⚙️ 4. Core Components (cách code từng phần)
### 4.1 Normalize sentiment → numeric
```
map_direction(sentiment){
    if sentiment == "bullish": return 1
    if sentiment == "bearish": return -1
    return 0
}
```
### 4.2 Priority Engine
```
EVENT_PRIORITY = {
    "FOMC": 1.0,
    "CPI": 1.0,
    "FED_SPEECH": 0.8,
    "MACRO": 0.6,
    "GEO": 0.5,
    "OTHER": 0.3
}
 get_priority(event_type){
    return EVENT_PRIORITY.get(event_type, 0.3)
 }
```
### 4.3 Decay Engine (QUAN TRỌNG)
```
EVENT_TAU = {
    "FOMC": 3 * 3600,
    "CPI": 3 * 3600,
    "MACRO": 3600,
    "GEO": 1800,
    "OTHER": 900
}

def compute_decay(news){
    now = time.time()
    age = now - news["timestamp"]
    tau = EVENT_TAU.get(news["event_type"], 900)
    
    return math.exp(-age / tau)
}
```
### 4.4 Single News Score
compute_news_score(news){
    direction = map_direction(news["sentiment"])
    impact = news["impact_score"] / 5
    confidence = news["confidence"]
    decay = compute_decay(news)
    priority = get_priority(news["event_type"])

    return direction * impact * confidence * decay * priority
}
### 4.5 Aggregation (multi-news)
aggregate_news(news_list){
    scores = [compute_news_score(n) for n in news_list]
    total_score = sum(scores)
    return total_score, scores
}
## ⚠️ 5. Conflict Resolution
### 5.1 Detect conflict
detect_conflict(scores){
    positive = sum(1 for s in scores if s > 0)
    negative = sum(1 for s in scores if s < 0)

    total = len(scores)
    if total == 0:
        return False, 0

    consensus = max(positive, negative) / total
    conflict = consensus < 0.6

    return conflict, consensus
}
### 5.2 Resolve bias
resolve_bias(total_score, threshold=0.2){
    if total_score > threshold:
        return "bullish"
    elif total_score < -threshold:
        return "bearish"
    return "neutral"
}
# 🧠 6. Narrative Engine (bổ sung quan trọng)
👉 Gom nhóm theo direction + event_type

```
 extract_narrative(news_list):
    bucket = defaultdict(float)

    for n in news_list:
        key = f"{n['event_type']}_{n['sentiment']}"
        bucket[key] += compute_news_score(n)

    dominant = max(bucket.items(), key=lambda x: abs(x[1]), default=None)

    if dominant:

---

# Day 5: Data Freshness Guard (Implemented v1)

## Scope
- Feed freshness cho 3 nguồn:
  - `market`
  - `grok`
  - `correlation`
- Nếu stale:
  - `block new orders` (theo policy env),
  - `degrade confidence`,
  - `emit alert` vào structured log.

## Config (env)
- `FRESHNESS_MARKET_MAX_AGE_MS`
- `FRESHNESS_GROK_MAX_AGE_MS`
- `FRESHNESS_CORRELATION_MAX_AGE_MS`
- `FRESHNESS_DEGRADE_PER_STALE`
- `FRESHNESS_MIN_DEGRADE_FACTOR`
- `FRESHNESS_BLOCK_ON_MARKET_STALE`
- `FRESHNESS_BLOCK_ON_GROK_STALE`
- `FRESHNESS_BLOCK_ON_CORRELATION_STALE`

## Runtime Integration
- `src/services/data-freshness-guard.service.ts`
  - evaluate timestamps + stale reasons + block/degrade decision.
- `src/flows/gold.flow.ts`
  - check freshness ở stage `aggregation`,
  - emit warning `data_freshness_stale` với `errorCode=DATA_FEED_STALE`,
  - degraded aggregation input: stale feed bị bỏ khỏi input.
- `src/agents/analysis.agent.v2.ts`
  - apply `degradeConfidenceFactor` vào confidence,
  - force `HOLD` khi `blockNewOrders=true`.
- `src/agents/risk.agent.ts`
  - hard block khi freshness yêu cầu block,
  - nếu chỉ stale nhẹ: giảm `maxSizeMultiplier`.

## Output Contract (in flow state)
```json
{
  "freshnessGuard": {
    "checkedAt": "2026-04-12T10:00:00.000Z",
    "hasStale": true,
    "staleFeeds": ["market"],
    "blockNewOrders": true,
    "degradeConfidenceFactor": 0.8,
    "feeds": {
      "market": {
        "feed": "market",
        "maxAgeMs": 20000,
        "lastTimestamp": "2026-04-12T09:59:30.000Z",
        "ageMs": 30000,
        "stale": true,
        "reasons": ["market_age_exceeded:30000"]
      }
    }
  }
}
```
        return {
            "narrative": dominant[0],
            "strength": dominant[1]
        }
    return None
}
```
## 🔗 7. Market Confirmation (cực quan trọng)

👉 Input thêm từ Market Agent:
```
{
  "market_trend": "bullish | bearish | neutral"
}
```
Rule:
```
apply_market_confirmation(news_bias, market_trend, score):
    if news_bias == market_trend:
        return score * 1.2  # boost
    elif news_bias != "neutral" and market_trend != "neutral":
        return score * 0.5  # penalize
    return score
```
## 📤 8. Final Output
```
build_output(news_list, market_trend):
    total_score, scores = aggregate_news(news_list)
    conflict, consensus = detect_conflict(scores)
    bias = resolve_bias(total_score)

    total_score = apply_market_confirmation(bias, market_trend, total_score)

    narrative = extract_narrative(news_list)

    confidence = abs(total_score) * 0.6 + consensus * 0.4

    return {
        "bias": bias,
        "score": total_score,
        "confidence": confidence,
        "conflict": conflict,
        "consensus": consensus,
        "narrative": narrative
    }
```
## 🚨 9. Edge Cases (PHẢI xử lý)
### 1. Không có news
if len(news_list) == 0:
    return neutral
### 2. Tất cả decay rất nhỏ
if all(decay < 0.1):
    → ignore toàn bộ
### 3. Tin mới cực mạnh (override)
if new_news.impact_score == 5 and confidence > 0.9:
    → override toàn bộ
### 4. Flipping liên tục

👉 fix bằng hysteresis:

if previous_bias != current_bias:
    require score difference > threshold
## 🧪 10. Test Cases cần có
- 2 tin cùng chiều → score tăng
- 2 tin trái chiều → neutral / conflict
- tin mới override tin cũ
- decay làm giảm influence
- market confirm boost signal
- market reject giảm signal
## 🔥 11. Best Practices (rất quan trọng)
### ✅ 1. Log từng thành phần
{
  "news_id": "...",
  "score": 0.32,
  "decay": 0.7,
  "priority": 0.8
}
### ✅ 2. Không dùng hard threshold quá nhiều

→ ưu tiên continuous scoring

### ✅ 3. Tách config ra file
{
  "tau": {},
  "priority": {},
  "weights": {}
}
✅ 4. Backtest
test trên:
CPI
FOMC
geo events
