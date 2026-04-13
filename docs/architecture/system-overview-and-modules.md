# OpenClaw System Overview & Module Guide

## 1. Mục tiêu hệ thống
OpenClaw Gold Trading là hệ thống multi-agent cho XAUUSD, tập trung vào 3 lớp chính:
- Signal Intelligence: tạo tín hiệu giao dịch từ news + market + correlation.
- Risk & Execution Control: chặn/ràng buộc lệnh để giảm tail-risk.
- OMS & Monitoring: quản lý vòng đời lệnh, vận hành bridge MT5, dashboard/alerts.

## 2. End-to-End Flow
```mermaid
flowchart TD
  A[Market Worker + External Feeds] --> B[Aggregation Layer]
  X[Grok Agent - News Intelligence] --> B
  C[Correlation Service] --> B

  B --> D[Analysis Agent V2]
  D --> E[Risk Agent]
  E --> F[Trading Agent]
  F --> G[Execution Guardrail]
  G --> H{Order allowed?}
  H -- No --> Z1[Reject / No trade]
  H -- Yes --> I[Order Manager Service]

  I --> J{Review Mode}
  J -- manual --> K[Pending Approval]
  J -- auto --> L[Approved]

  K --> L
  L --> M[Command Queue: commands]
  M --> N[MT5 HttpBridgeEA]
  N --> O[Execution ACK]
  O --> I

  I --> P[(PostgreSQL)]
  I --> Q[Dashboard + Reliability Panels]
  Q --> R[Alerts: Telegram / Slack / Webhook]
```

## 3. Module Map

| Module | Vai trò chính | Input | Output |
|---|---|---|---|
| `grok.agent` | Đọc/tóm tắt tín hiệu news, sentiment, risk flags | Tin tức/X feed | `grok.signal` |
| `aggregation.service` | Hợp nhất market + grok + correlation | market snapshot, grok, corr | aggregation signal |
| `analysis.agent.v2` | Dự báo hướng/EV/confidence, regime/microstructure | aggregation signal | analysis signal |
| `risk.agent` | Đánh giá risk level, block/limit | analysis + policy | risk decision |
| `trading.agent` | Quyết định action BUY/SELL/HOLD | analysis + risk | trade intent |
| `execution-guardrail.service` | Kiểm tra slippage, quality, confidence gate | trade intent + price | allow/adjust/block |
| `order-manager.service` | State machine lệnh + risk engine + command bridge | order request + execution ack | managed order state |
| `circuit-breaker.service` | Pause/freeze/unfreeze theo trigger | execution/risk events | breaker state |
| `data-freshness-guard.service` | Phát hiện stale feed, degrade/block | feed timestamps | freshness decision |
| `oms.repository` | Lưu/truy vấn order/command | OMS events | DB records |
| `market-data.repository` | Lưu dữ liệu market theo timeframe | worker ingest | market DB records |
| `reliability-dashboard.service` | Tổng hợp KPI reliability + evaluate alerts | logs + breaker + orders | dashboard panels + alerts |
| `alert-notifier.service` | Gửi cảnh báo qua channel | reliability alerts | Telegram/Slack/Webhook delivery |

## 4. Data & Runtime Components
- Market data worker chạy độc lập để ingest/persist theo chu kỳ.
- `gold.flow` chạy theo runId, gom outputs từng stage.
- OMS server expose API cho order lifecycle + dashboard + reliability.
- MT5 bridge lấy lệnh qua `/commands`, phản hồi execution qua `/execution`.

## 5. Reliability Control Flow
```mermaid
flowchart LR
  A[Structured Logs] --> B[Reliability Dashboard Service]
  C[Order Reject Reasons] --> B
  D[Circuit Breaker Events] --> B

  B --> E[Panels: error, stale, exec-failure, reject-rates]
  B --> F[Alert Evaluation]
  F --> G[Notifier]
  G --> H[Telegram]
  G --> I[Slack]
  G --> J[Webhook]
```

Alert hiện hỗ trợ:
- Error rate, execution failure rate, stale feed count, freeze event count.
- `low_confidence_reject_rate`, `risk_reject_rate`.
- Breaker paused (critical).

## 6. OMS State Machine
```txt
NEW -> PENDING -> APPROVED -> SENT -> FILLED -> CLOSED
                    \-> REJECTED
PENDING/APPROVED/SENT -> CANCELLED
FILLED -> TAKE_PROFIT / STOP_LOSS / MANUAL_CLOSE
```

## 7. Cách đọc source code theo luồng
1. `src/flows/gold.flow.ts`
2. `src/agents/*` (`grok`, `analysis`, `risk`, `trading`)
3. `src/services/aggregation.service.ts`
4. `src/services/execution-guardrail.service.ts`
5. `src/services/order-manager.service.ts`
6. `src/server.ts` (API + dashboard + bridge endpoints)
7. `src/services/reliability-dashboard.service.ts` + `alert-notifier.service.ts`
8. `src/db/*` (repository/persistence)

## 8. Tài liệu liên quan
- Reliability plan: `docs/reliability/phase-a-reliability-first-execution-plan.md`
- Signal quality plan: `docs/strategy/phase-b-signal-quality-roadmap.md`
- OMS roadmap: `docs/oms/order-management-system-roadmap.md`
- Aggregation design: `docs/architecture/aggregation-layer-design.md`
- Aggregation + Grok flow: `docs/architecture/aggregation-grok-flow.md`
