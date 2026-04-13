# Dashboard Query & Monitoring Guide

## Mục tiêu
Bổ sung lớp query/parser và monitoring để dashboard có thể:
- Query structured logs theo filter.
- Chạy backtest nhanh theo confidence/range.
- So sánh A/B giữa 2 biến thể signal.

## API mới

### 1) `GET /dashboard/logs`
Truy vấn log buffer trong memory.

Query params:
- `limit` (default `200`, max `2000`)
- `runId`
- `stage`
- `symbol`
- `severity` (`info|warn|error|critical`)
- `errorCode`
- `event`

Ví dụ:
```bash
curl 'http://localhost:3000/dashboard/logs?limit=100&stage=api&severity=warn'
```

### 2) `POST /logs/ingest`
Ingest structured log từ flow/worker/bridge process khác để correlate trên cùng dashboard.

Body (example):
```json
{
  "event": "flow_stage_failed",
  "runId": "run_123",
  "stage": "analysis",
  "symbol": "XAUUSD",
  "errorCode": "MODEL_TIMEOUT",
  "severity": "error",
  "actionTaken": "fallback",
  "latencyMs": 892
}
```

### 3) `GET /dashboard/backtest`
Thống kê nhanh hiệu suất order theo filter.

Query params:
- `range` (`day|week|month`)
- `symbol` (default `XAUUSD`)
- `minConfidence` (0..1)
- `maxConfidence` (0..1)
- `onlyClosed` (`true|false`, default `true`)
- `limit` (max `5000`)

Ví dụ:
```bash
curl 'http://localhost:3000/dashboard/backtest?range=week&minConfidence=0.8&maxConfidence=1&onlyClosed=true&limit=1000'
```

### 4) `GET /dashboard/ab-test`
So sánh A/B giữa 2 biến thể (match theo `order.type` hoặc substring trong `order.reason`).

Query params:
- `range` (`day|week|month`)
- `variantA` (default `BUY`)
- `variantB` (default `SELL`)
- `minConfidence` (default `0.8`)
- `limit` (max `5000`)

Ví dụ:
```bash
curl 'http://localhost:3000/dashboard/ab-test?range=month&variantA=BUY&variantB=SELL&minConfidence=0.85&limit=2000'
```

## Parser/Helper mới

### `src/dashboard/dashboard-query.helper.ts`
- Parse + validate query cho dashboard.
- Chuẩn hóa:
  - `range`
  - `status`
  - `limit`
  - `backtest query`
  - `ab-test query`

### `src/services/log-monitor.service.ts`
- In-memory log ring buffer (`maxSize` configurable qua `DASHBOARD_LOG_BUFFER_MAX`).
- API query theo field để monitor nhanh.

### `src/services/dashboard-analytics.service.ts`
- `buildBacktestSummary(orders)`:
  - `winRate`, `avgPnl`, `expectancy`, `profitFactor`, ...
- `compareVariants(ordersA, ordersB)`:
  - chênh lệch `totalPnl`, `winRate`, `expectancy`, `profitFactor`
  - `winner: A|B|DRAW`

## Structured logging correlation
Server đã emit structured log tự động qua hook `onResponse` với các field chính:
- `runId`
- `stage`
- `symbol`
- `errorCode`
- `severity`
- `actionTaken`
- `latencyMs`

Kết hợp với endpoint `POST /logs/ingest`, có thể gom log từ flow/OMS/bridge vào cùng một dashboard query layer.

## Dashboard UI
`src/public/oms-dashboard.html` được cập nhật thêm:
- Panel `Structured Logs` (filter + table)
- Panel `Research Query` (Backtest + A/B test)


## Tích hợp flow + worker
Để `gold.flow` và `market worker` tự động đẩy log lên dashboard:

```env
LOG_INGEST_ENABLED=true
LOG_INGEST_ENDPOINT=http://127.0.0.1:3000/logs/ingest
LOG_INGEST_TIMEOUT_MS=1200
```

Nguồn log hiện tại:
- `gold-flow` (qua `ObservabilityService`)
- `market-worker` (qua `MarketDataWorker` tick events + boot/shutdown/fatal)
