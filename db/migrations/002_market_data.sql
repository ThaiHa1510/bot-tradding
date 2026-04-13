-- 002_market_data.sql
-- Market data storage for assets and ticks

BEGIN;

CREATE TABLE IF NOT EXISTS market_assets (
  symbol TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('metal', 'fx', 'index', 'crypto', 'other')),
  name TEXT NOT NULL,
  base_currency TEXT,
  quote_currency TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_market_assets_active_symbol
  ON market_assets(active, symbol);

CREATE TABLE IF NOT EXISTS market_ticks (
  id BIGSERIAL PRIMARY KEY,
  symbol TEXT NOT NULL REFERENCES market_assets(symbol) ON DELETE CASCADE,
  ts TIMESTAMPTZ NOT NULL,
  price NUMERIC(18,8) NOT NULL,
  source TEXT NOT NULL,
  point_type TEXT NOT NULL CHECK (point_type IN ('snapshot', 'intraday')),
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_market_tick UNIQUE(symbol, ts, source, point_type)
);

CREATE INDEX IF NOT EXISTS idx_market_ticks_symbol_ts
  ON market_ticks(symbol, ts DESC);

CREATE INDEX IF NOT EXISTS idx_market_ticks_source_ts
  ON market_ticks(source, ts DESC);

COMMIT;
