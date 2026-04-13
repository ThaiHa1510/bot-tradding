-- 001_oms_phase2.sql
-- Deploy OMS Phase 2 state machine tables

BEGIN;

CREATE TABLE IF NOT EXISTS oms_orders (
  id TEXT PRIMARY KEY,
  run_id TEXT,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
  lot NUMERIC(18,8) NOT NULL CHECK (lot > 0),
  entry_price NUMERIC(18,8),
  sl NUMERIC(18,8),
  tp NUMERIC(18,8),
  confidence NUMERIC(8,6) NOT NULL,
  reason TEXT,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'SENT', 'FILLED', 'CLOSED', 'REJECTED', 'CANCELLED')),
  review_mode TEXT NOT NULL CHECK (review_mode IN ('auto', 'manual')),
  review_required BOOLEAN NOT NULL DEFAULT FALSE,
  review_approved BOOLEAN NOT NULL DEFAULT FALSE,
  review_reason TEXT,
  broker_order_id TEXT,
  command_id TEXT,
  close_price NUMERIC(18,8),
  close_reason TEXT,
  realized_pnl NUMERIC(18,8),
  unrealized_pnl NUMERIC(18,8),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_oms_orders_status ON oms_orders(status);
CREATE INDEX IF NOT EXISTS idx_oms_orders_symbol_opened ON oms_orders(symbol, opened_at DESC);
CREATE INDEX IF NOT EXISTS idx_oms_orders_run ON oms_orders(run_id);
CREATE INDEX IF NOT EXISTS idx_oms_orders_command ON oms_orders(command_id);

CREATE TABLE IF NOT EXISTS oms_order_events (
  id BIGSERIAL PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES oms_orders(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  reason TEXT NOT NULL,
  payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_oms_events_order_created ON oms_order_events(order_id, created_at DESC);

CREATE TABLE IF NOT EXISTS oms_commands (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES oms_orders(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('PLACE_ORDER', 'CANCEL_ORDER', 'CLOSE_ORDER', 'TAKE_PROFIT', 'STOP_LOSS', 'UPDATE_STOPS')),
  payload JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'ACKED')),
  ack_meta JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  acked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_oms_commands_status_created ON oms_commands(status, created_at DESC);

COMMIT;
