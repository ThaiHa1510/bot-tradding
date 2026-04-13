-- 003_strategy_guardrail.sql

ALTER TABLE IF EXISTS oms_orders
  ADD COLUMN IF NOT EXISTS strategy_id TEXT DEFAULT 'default';

UPDATE oms_orders
SET strategy_id = COALESCE(NULLIF(strategy_id, ''), 'default')
WHERE strategy_id IS NULL OR strategy_id = '';

CREATE INDEX IF NOT EXISTS idx_oms_orders_strategy_opened
  ON oms_orders(strategy_id, opened_at DESC);

CREATE TABLE IF NOT EXISTS strategy_guardrail_configs (
  strategy_id TEXT PRIMARY KEY,
  strategy_name TEXT NOT NULL,
  policy_name TEXT NOT NULL,
  policy_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_strategy_guardrail_active
  ON strategy_guardrail_configs(is_active, strategy_id);
