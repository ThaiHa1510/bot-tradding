# Trading Bot Dataset Guide (Reproducible + Backtest Ready)

## 1. Mục tiêu

Dataset phải phục vụ đồng thời:
- Online monitoring
- Replay/debug từng quyết định
- Backtest/offline evaluation
- So sánh version model/prompt/config theo `run_id`

Nguyên tắc bắt buộc:
- Lưu đúng trạng thái tại thời điểm quyết định
- Không dùng dữ liệu tương lai
- Mọi bản ghi quan trọng phải trace được về cùng một `run_id`

---

## 2. Khóa định danh bắt buộc

Các field sau cần có ở hầu hết bảng:
- `run_id`: ID của một lần chạy flow (VD: `run_20260320_103001_ab12`)
- `decision_id`: ID quyết định tại một timestamp (1 run có nhiều decision)
- `trace_id`: ID chuỗi xử lý xuyên service (optional nhưng khuyến nghị)
- `symbol`, `timeframe`, `ts_event`, `ts_ingest`
- `dataset_version`: version schema/features
- `code_version`: git sha/tag build
- `prompt_version`: version prompt (v1/v2/ab)
- `config_hash`: hash của env/config đã normalize
- `seed`: random seed (nếu có stochastic)

Nếu thiếu `run_id + decision_id + config_hash`, việc tái hiện sẽ không đáng tin.

---

## 3. Kiến trúc dữ liệu

```text
Market Feed
  -> Collector (raw ticks/candles)
  -> Feature Engine (feature store)
  -> Agent Pipeline (grok/analysis/risk/trading)
  -> Decision Log + Execution Log
  -> Portfolio/Position Snapshot
  -> Backtest/Replay Loader
```

---

## 4. PostgreSQL Schema (đề xuất)

### 4.1 `market_ticks`

```sql
CREATE TABLE market_ticks (
  id BIGSERIAL PRIMARY KEY,
  symbol TEXT NOT NULL,
  ts_event TIMESTAMPTZ NOT NULL,
  ts_ingest TIMESTAMPTZ NOT NULL DEFAULT now(),
  bid NUMERIC,
  ask NUMERIC,
  volume NUMERIC,
  source TEXT,
  run_id TEXT,
  dataset_version TEXT
);

CREATE INDEX idx_ticks_symbol_time ON market_ticks(symbol, ts_event DESC);
CREATE INDEX idx_ticks_run ON market_ticks(run_id);
```

### 4.2 `market_candles`

```sql
CREATE TABLE market_candles (
  id BIGSERIAL PRIMARY KEY,
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  ts_event TIMESTAMPTZ NOT NULL,
  ts_ingest TIMESTAMPTZ NOT NULL DEFAULT now(),
  open NUMERIC,
  high NUMERIC,
  low NUMERIC,
  close NUMERIC,
  volume NUMERIC,
  source TEXT,
  run_id TEXT,
  dataset_version TEXT
);

CREATE INDEX idx_candles_symbol_tf_time ON market_candles(symbol, timeframe, ts_event DESC);
CREATE INDEX idx_candles_run ON market_candles(run_id);
```

### 4.3 `market_features`

```sql
CREATE TABLE market_features (
  id BIGSERIAL PRIMARY KEY,
  run_id TEXT NOT NULL,
  decision_id TEXT,
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  ts_event TIMESTAMPTZ NOT NULL,
  ts_ingest TIMESTAMPTZ NOT NULL DEFAULT now(),
  feature_set_version TEXT NOT NULL,
  features JSONB NOT NULL,
  feature_hash TEXT NOT NULL,
  code_version TEXT,
  config_hash TEXT
);

CREATE INDEX idx_features_symbol_time ON market_features(symbol, ts_event DESC);
CREATE INDEX idx_features_run ON market_features(run_id);
CREATE INDEX idx_features_decision ON market_features(decision_id);
```

Ví dụ `features`:

```json
{
  "trend": "up",
  "change24hPct": 0.63,
  "micro": {
    "recentSlope": 0.042,
    "acceleration": 0.015,
    "spreadProxy": 0.11,
    "wickRatioProxy": 1.34,
    "breakoutFailureCount": 1
  }
}
```

### 4.4 `agent_decisions`

```sql
CREATE TABLE agent_decisions (
  id BIGSERIAL PRIMARY KEY,
  run_id TEXT NOT NULL,
  decision_id TEXT NOT NULL,
  trace_id TEXT,
  ts_event TIMESTAMPTZ NOT NULL,
  symbol TEXT NOT NULL,
  agent_name TEXT NOT NULL,
  stage TEXT NOT NULL, -- grok/analysis/risk/trading
  input_context JSONB NOT NULL,
  output_signal JSONB NOT NULL,
  confidence NUMERIC,
  latency_ms INTEGER,
  model_provider TEXT,
  model_name TEXT,
  prompt_version TEXT,
  code_version TEXT,
  config_hash TEXT,
  dataset_version TEXT
);

CREATE INDEX idx_agent_symbol_time ON agent_decisions(symbol, ts_event DESC);
CREATE INDEX idx_agent_name ON agent_decisions(agent_name);
CREATE INDEX idx_agent_run_decision ON agent_decisions(run_id, decision_id);
```

### 4.5 `agent_ensemble`

```sql
CREATE TABLE agent_ensemble (
  id BIGSERIAL PRIMARY KEY,
  run_id TEXT NOT NULL,
  decision_id TEXT NOT NULL,
  ts_event TIMESTAMPTZ NOT NULL,
  symbol TEXT NOT NULL,
  votes JSONB NOT NULL,
  weights JSONB,
  final_decision JSONB NOT NULL,
  expected_value NUMERIC,
  signal_quality_score NUMERIC,
  execution_quality_score NUMERIC
);

CREATE INDEX idx_ensemble_run_decision ON agent_ensemble(run_id, decision_id);
```

### 4.6 `executions`

```sql
CREATE TABLE executions (
  id BIGSERIAL PRIMARY KEY,
  run_id TEXT NOT NULL,
  decision_id TEXT,
  order_id TEXT,
  ts_event TIMESTAMPTZ NOT NULL,
  symbol TEXT NOT NULL,
  side TEXT,
  price NUMERIC,
  size NUMERIC,
  sl NUMERIC,
  tp NUMERIC,
  slippage NUMERIC,
  status TEXT, -- NEW/FILLED/CANCELLED/CLOSED/REJECTED
  reason TEXT,
  broker TEXT,
  pnl_realized NUMERIC,
  pnl_unrealized NUMERIC,
  config_hash TEXT
);

CREATE INDEX idx_exec_symbol_time ON executions(symbol, ts_event DESC);
CREATE INDEX idx_exec_run ON executions(run_id);
CREATE INDEX idx_exec_order ON executions(order_id);
```

### 4.7 `portfolio_snapshots`

```sql
CREATE TABLE portfolio_snapshots (
  id BIGSERIAL PRIMARY KEY,
  run_id TEXT NOT NULL,
  ts_event TIMESTAMPTZ NOT NULL,
  balance NUMERIC,
  equity NUMERIC,
  margin NUMERIC,
  drawdown NUMERIC,
  positions JSONB,
  exposure JSONB
);

CREATE INDEX idx_portfolio_run_time ON portfolio_snapshots(run_id, ts_event DESC);
```

### 4.8 `events` (event store)

```sql
CREATE TABLE events (
  id BIGSERIAL PRIMARY KEY,
  run_id TEXT,
  decision_id TEXT,
  trace_id TEXT,
  event_type TEXT NOT NULL,
  ts_event TIMESTAMPTZ NOT NULL,
  ts_ingest TIMESTAMPTZ NOT NULL DEFAULT now(),
  payload JSONB NOT NULL,
  code_version TEXT,
  config_hash TEXT,
  dataset_version TEXT
);

CREATE INDEX idx_events_type_time ON events(event_type, ts_event DESC);
CREATE INDEX idx_events_run ON events(run_id);
CREATE INDEX idx_events_decision ON events(decision_id);
```

---

## 5. Bảng mapping để tái hiện

Thêm bảng metadata cho mỗi run:

```sql
CREATE TABLE run_metadata (
  run_id TEXT PRIMARY KEY,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ,
  mode TEXT NOT NULL, -- live/backtest/paper
  symbol TEXT NOT NULL,
  timeframe TEXT,
  dataset_version TEXT NOT NULL,
  code_version TEXT NOT NULL,
  prompt_version TEXT,
  config_json JSONB NOT NULL,
  config_hash TEXT NOT NULL,
  random_seed INTEGER,
  notes TEXT
);
```

Với bảng này, một run có thể replay đúng version cấu hình.

---

## 6. Backtest & Replay flow

### 6.1 Replay deterministic

```text
input: run_id OR (symbol, from, to, config_hash)
1) load run_metadata
2) load market_candles/ticks theo ts_event
3) load market_features theo decision_id hoặc ts_event
4) feed lại vào agents theo đúng thứ tự stage
5) so sánh output mới vs output cũ trong agent_decisions
6) chênh lệch > threshold => đánh dấu drift
```

### 6.2 Rule chống leak

- Chỉ join dữ liệu `<= ts_event` của decision
- Feature window phải cắt tại `ts_event`
- Không dùng kết quả execution tương lai cho decision hiện tại

---

## 7. Query mẫu

### 7.1 Lấy toàn bộ trace của một decision

```sql
SELECT *
FROM agent_decisions
WHERE run_id = $1 AND decision_id = $2
ORDER BY ts_event ASC;
```

### 7.2 Tính win rate theo `config_hash`

```sql
SELECT
  config_hash,
  COUNT(*) FILTER (WHERE status = 'CLOSED') AS total_closed,
  COUNT(*) FILTER (WHERE status = 'CLOSED' AND pnl_realized > 0) AS wins,
  ROUND(
    COUNT(*) FILTER (WHERE status = 'CLOSED' AND pnl_realized > 0)::numeric
    / NULLIF(COUNT(*) FILTER (WHERE status = 'CLOSED'), 0),
    4
  ) AS win_rate
FROM executions
GROUP BY config_hash
ORDER BY total_closed DESC;
```

### 7.3 Kiểm tra latency theo stage

```sql
SELECT
  stage,
  AVG(latency_ms) AS avg_latency_ms,
  PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY latency_ms) AS p95_latency_ms
FROM agent_decisions
WHERE ts_event >= now() - interval '7 day'
GROUP BY stage;
```

---

## 8. Dataset quality checklist

- `run_id` hiện diện trong mọi bảng chính
- `decision_id` liên kết được từ feature -> signal -> execution
- Có `config_hash`, `code_version`, `prompt_version`
- Timestamps tách riêng `ts_event` và `ts_ingest`
- Có bản ghi `REJECTED/CANCELLED` (không chỉ lệnh thành công)
- Có thể replay một run và sai lệch nằm trong ngưỡng cho phép

---

## 9. Storage stack

- MVP: PostgreSQL + Redis
- Production: TimescaleDB + Kafka + S3/MinIO parquet snapshots
- High scale: ClickHouse + lakehouse partition theo `date/symbol/timeframe`

---

## 10. Kết luận

Backtest tốt không đến từ model, mà đến từ dataset có lineage rõ ràng.

Nếu mục tiêu là tái hiện và tối ưu win rate ổn định, ưu tiên hàng đầu là:
- `run_id` chuẩn hóa
- schema theo `decision_id`
- versioning đầy đủ (`dataset/code/prompt/config`)
