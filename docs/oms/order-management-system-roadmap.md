# Trading Bot – Order Management System (OMS) Roadmap & Design

## 🧠 1. Tư duy cốt lõi

> Bot không nên đặt lệnh trực tiếp, mọi quyết định đi qua OMS.

OMS chịu trách nhiệm:
- Lọc signal
- Kiểm soát rủi ro
- Quyết định auto vs manual
- Theo dõi trạng thái lệnh
- Lưu trữ/audit để tái hiện run

---

## 🧱 2. Kiến trúc tổng thể

```text
Agent -> Signal
   ↓
Signal Filter (confidence, rule)
   ↓
Order Manager (OMS)
   ↓
Execution Adapter (MT5 bridge/direct)
   ↓
Position / Portfolio Tracker
   ↓
Persistence (PostgreSQL)
```

---

## ⚙️ 3. Flow đặt lệnh

```text
signal -> validate -> review -> approve/reject -> send command -> fill/close -> tracking
```

---

## 🚀 4. Roadmap phát triển OMS

### 🟢 Phase 1 – MVP

- Filter theo confidence
- API `POST /order`
- Mode `AUTO` vs `MANUAL`

---

### 🟡 Phase 2 – OMS hoàn chỉnh

#### Mục tiêu
- Chuẩn hóa vòng đời lệnh để MT5 bridge thực thi theo từng bước.
- Lưu toàn bộ order/command/event vào DB để audit, replay, backtest.

#### Trạng thái triển khai
- [x] State machine: `PENDING -> APPROVED -> SENT -> FILLED -> CLOSED`
- [x] Nhánh terminal: `REJECTED`, `CANCELLED`
- [x] API nghiệp vụ: đặt/duyệt/từ chối/hủy/đóng/TP/SL/update stops
- [x] Queue command bridge: `PLACE_ORDER | CANCEL_ORDER | CLOSE_ORDER | TAKE_PROFIT | STOP_LOSS | UPDATE_STOPS`
- [x] ACK callback: `/commands/:id/ack` và `/execution`
- [x] Persist DB: `oms_orders`, `oms_order_events`, `oms_commands`
- [x] Migration tracking: `schema_migrations`
- [x] Lưu `runId` trong `oms_orders.run_id` để truy vết pipeline

---

### 🔴 Phase 3 – Risk Engine

#### Trạng thái triển khai
- [x] Daily loss cap
- [x] Max open positions
- [x] Duplicate signal protection
- [x] Risk check ở cả `placeOrder` và `approveOrder`

#### ENV Risk Engine

```env
RISK_DAILY_MAX_LOSS=0
RISK_MAX_OPEN_POSITIONS=0
RISK_DUPLICATE_WINDOW_SEC=10
```

---

### 🔵 Phase 4 – Monitoring

#### Mục tiêu
- Cung cấp metrics vận hành OMS rõ ràng cho API và dashboard.
- Theo dõi health của command queue và chất lượng PnL.

#### Trạng thái triển khai
- [x] Nâng cấp `monitor()` summary:
  - `exposureLots`, `buyOpenOrders`, `sellOpenOrders`
  - `avgWin`, `avgLoss`, `profitFactor`
  - `equityPeak`, `maxDrawdown`
- [x] Endpoint mới `GET /monitoring/oms` trả về:
  - monitor snapshot
  - command queue stats (`total/pending/acked/queueUsagePct/max`)
- [x] Dashboard web `GET /dashboard` để theo dõi OMS và thao tác `approve/reject/close/update SL`
- [x] Dashboard datasource `GET /dashboard/data` hỗ trợ filter `range=day|week|month` và `status`
- [x] Khi `DB_ENABLED=true`, dashboard query trực tiếp từ DB
- [x] `GET /orders/monitor` và `GET /monitoring/oms` đều persist lại order state sau monitor tick.

#### Test coverage
- [x] Unit test cho advanced metrics trong `monitor()`.
- [x] Contract test cho endpoint `/monitoring/oms`.

---

### 🟣 Phase 5 – Advanced

#### Mục tiêu
- Bổ sung logic quản trị lệnh nâng cao để tăng ổn định thực thi.
- Hạn chế order chất lượng thấp bằng voting gate.

#### Trạng thái triển khai
- [x] Trailing stop to break-even khi giá chạy thuận >= `ORDER_TRAILING_TRIGGER_PRICE`.
- [x] Partial close một lần theo:
  - trigger: `ORDER_PARTIAL_CLOSE_TRIGGER_PRICE`
  - ratio: `ORDER_PARTIAL_CLOSE_RATIO`
- [x] Multi-agent voting gate:
  - bật/tắt: `ORDER_MULTI_AGENT_VOTING_ENABLED`
  - ngưỡng vote: `ORDER_MULTI_AGENT_MIN_VOTES`
  - hỗ trợ payload `votes` trên `POST /order`

#### ENV Advanced

```env
ORDER_TRAILING_TRIGGER_PRICE=1.5
ORDER_PARTIAL_CLOSE_TRIGGER_PRICE=1.0
ORDER_PARTIAL_CLOSE_RATIO=0.5
ORDER_MULTI_AGENT_VOTING_ENABLED=false
ORDER_MULTI_AGENT_MIN_VOTES=2
```

#### Test coverage
- [x] Unit test: trailing + partial close.
- [x] Unit test: vote gate reject/approve.
- [x] Contract test: vote gate reject qua API `/order`.

---

## 🎯 5. Flow production

```text
Agent -> Signal
   ↓
Filter
   ↓
Risk Engine
   ↓
OMS (manual/auto)
   ↓
Execution (MT5)
   ↓
Position Tracker + DB
   ↓
Monitoring Dashboard
```
