# OpenClaw Gold Trading

Multi-agent flow: `Grok -> Analysis -> Risk -> Trading` for XAUUSD.

## Architecture updates

- Real adapter split:
  - `MarketService` -> `MarketAdapter` (`mock` or `http`)
  - `BrokerService` -> `BrokerAdapter` (`mock` or `http`)
  - `HumanReviewService` -> `HumanReviewAdapter` (`mock` or `http`)
- Logging + observability:
  - Structured JSON logs with `level`, `event`, `runId`
  - Stage timings: `grok`, `analysis`, `risk`, `trading`
  - Lifecycle events: `flow_start`, `flow_end`, `flow_error`
- Human-in-the-loop mode:
  - `auto` mode (approve automatically when review required)
  - `required` mode (default approve/reject policy in mock adapter)
  - HTTP mode for real review system integration
- Prompt/version management:
  - Prompt files are versioned in `src/prompts/grok/v1.ts` and `src/prompts/grok/v2.ts`
  - Changelog in `src/prompts/grok/CHANGELOG.md`
  - Deterministic A/B test router using runId seed (`GROK_PROMPT_AB_*`)
- Order Management System (OMS)
  - Filter signal
  - Risk / Reward Manager
  - Auto , manuanal decision
  - Manager order

## Environment

Copy `example.env` and fill values.

Important variables:

- Adapter selection
  - `MARKET_ADAPTER=mock|http`
  - `BROKER_ADAPTER=mock|http`
  - `HUMAN_REVIEW_ADAPTER=mock|http`
- Market source (when `MARKET_ADAPTER=http`)
  - `MARKET_HTTP_SOURCE=api|yahoo`
  - `MARKET_API_BASE_URL` (required for `api`)
  - `YAHOO_GOLD_SYMBOL` (optional for `yahoo`, default `GC=F`)
- API endpoints
  - `BROKER_API_BASE_URL`, `BROKER_API_KEY`
  - `HUMAN_REVIEW_API_BASE_URL`, `HUMAN_REVIEW_API_KEY`
- HITL policy (mock human review adapter)
  - `HUMAN_REVIEW_MODE=auto|required`
  - `HUMAN_REVIEW_CONFIDENCE_THRESHOLD=0.62`
  - `HUMAN_REVIEW_DEFAULT_DECISION=approve|reject`
- Prompt versioning / A-B
  - `GROK_PROMPT_VERSION=v1|v2`
  - `GROK_PROMPT_AB_ENABLED=true|false`
  - `GROK_PROMPT_AB_RATIO=1..99`
  - `GROK_PROMPT_AB_VARIANT_A=v1|v2`
  - `GROK_PROMPT_AB_VARIANT_B=v1|v2`
- Models
  - `GROK_PROVIDER=mock|real`
  - `GROK_API_KEY`, `GROK_MODEL`
  - `GEMINI_API_KEY`, `GEMINI_MODEL`
  - `ANALYSIS_MODEL_PROVIDER=none|mock|openai|deepseek`
  - `TRADING_MODEL_PROVIDER=none|mock|gemini|openai|deepseek`
  - `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL`
  - `DEEPSEEK_API_KEY`, `DEEPSEEK_BASE_URL`, `DEEPSEEK_MODEL`
- Analysis V2.1 controls
  - `ANALYSIS_V2_MIN_CONFIDENCE`
  - `ANALYSIS_V2_MIN_EV`
  - `ANALYSIS_V2_REGIME_MIN_SLOPE`
  - `ANALYSIS_V2_REGIME_MAX_VOL`
  - `ANALYSIS_V2_REVERSAL_THRESHOLD`, `ANALYSIS_V2_REVERSAL_THRESHOLD_MIN`, `ANALYSIS_V2_REVERSAL_THRESHOLD_MAX`
  - `ANALYSIS_V2_CALIBRATION_HORIZON_MS`
  - `ANALYSIS_V2_OUTCOME_WINDOW`
  - `ANALYSIS_V2_PENDING_PREDICTIONS_MAX`
- News risk gate (UTC)
  - `NEWS_RISK_MODE=reduce|block`
  - `NEWS_RISK_CONF_FACTOR`
  - `NEWS_RISK_BEFORE_MIN`, `NEWS_RISK_AFTER_MIN`
  - `NEWS_RISK_EVENTS_UTC` (example: `CPI:13:30,NFP:13:30,FOMC:18:00`)

## Tests

- Unit tests:
  - Grok parser: `src/tests/unit/grok.agent.test.ts`
  - Analysis forecast: `src/tests/unit/analysis.agent.test.ts`
  - Trading Gemini fallback: `src/tests/unit/trading.agent.test.ts`
- Contract tests:
  - Service API contracts: `src/tests/contract/services.contract.test.ts`

Run all tests:

```bash
npm test
```

## Run

```bash
npm install
npm run build
npm start
```

Order management API:

```bash
npm run build
npm run start:server
```

Default URL: `http://localhost:3000`

## Reference

- Docs index: `docs/README.md`
- Parameter glossary: `docs/agents/parameter-glossary.md`
- Agents reference: `docs/agents/agents-reference.md`

## Correlation Data Source

Analysis Agent v2 can fetch real correlation snapshots (Pearson vs XAUUSD) for:
- DXY (Yahoo symbol: `DX-Y.NYB`)
- US 10Y Yield (Yahoo symbol: `^TNX`)
- S&P500 (Yahoo symbol: `^GSPC`)
- USDJPY (Yahoo symbol: `JPY=X`, or broker override if you inject `getUsdJpyPrices`)

Config:
- `CORRELATION_PROVIDER=yahoo|tradingview|mock`
- `CORRELATION_TIMEOUT_MS`
- `CORRELATION_CACHE_TTL_MS`
- `YAHOO_API_BASE_URL`
- `TRADINGVIEW_API_BASE_URL`

## Bot Flow Diagram

```mermaid
flowchart TD
    A[Start Run\nrunId + observability] --> B[Grok Agent\nprovider: mock | real\nprompt version/A-B]
    B --> C[Analysis Agent V2\nMTF trend + pullback + reversal\ncorrelation + forecast15m]
    C --> D[Risk Agent\nblock/reduce-size decision]
    D --> E{Risk blocked?}
    E -- Yes --> Z1[Stop: No Order]
    E -- No --> F[Trading Agent\nensemble decision]
    F --> G[Execution Guardrail\nallow/adjust/block]
    G --> H{Guardrail allowed?}
    H -- No --> Z2[Stop: No Order]
    H -- Yes --> I[Human Review\nauto/required/http]
    I --> J{Review approved?}
    J -- No --> Z3[Stop: No Order]
    J -- Yes --> K[Broker Adapter\nplace order]
    K --> L[Commit guardrail state]
    L --> M[End Run\nflow_end + stage timings]

    C -. market data .-> C1[Market Adapter\nmock | http(yahoo/api)]
    C -. correlations .-> C2[Correlation Service\nDXY, ^TNX, ^GSPC, USDJPY]
```

## Execution Strategy Controls

Guardrail now supports strategy-level order management with:
- Slippage check: block order when `|currentPrice - expectedEntry| > TRADING_MAX_SLIPPAGE_PRICE`
- Trailing stop to break-even: move SL to entry when move >= `TRADING_TRAILING_TRIGGER_PRICE`

Config:
- `TRADING_MAX_SLIPPAGE_PRICE` (default `0.2`)
- `TRADING_TRAILING_TRIGGER_PRICE` (default `1.5`)
- `TRADING_INITIAL_SL_PRICE` (default `1.0`)
- `TRADING_TARGET_PRICE` (default `2.0`)
- `TRADING_RECENT_SLIPPAGE_SAMPLES` (default `100`)

## Analysis V2.1 Upgrades

Analysis agent now includes:
- News risk gate: around high-impact events (CPI/NFP/FOMC), it can `block` trades or `reduce` confidence.
- Expected Value gate: only allows entries when `EV = p(win)*reward - (1-p(win))*risk` is above `ANALYSIS_V2_MIN_EV`.
- Microstructure features: recent slope, acceleration, spread proxy, wick-ratio proxy, breakout-failure count.
- Ensemble decision: `rule-based + statistical + advisor-model` with dynamic weights by regime/execution quality.
- Online calibration: confidence is adjusted by rolling realized performance.
- Split quality scores:
  - `signalQualityScore` for setup strength.
  - `executionQualityScore` from guardrail slippage tracking.

## Multi-Model Options (Analysis + Trading)

You can run different providers for analysis/trading without code changes:

- `ANALYSIS_MODEL_PROVIDER=none|mock|openai|deepseek`
- `TRADING_MODEL_PROVIDER=none|mock|gemini|openai|deepseek`

Provider keys/base/model:
- OpenAI: `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL`
- DeepSeek: `DEEPSEEK_API_KEY`, `DEEPSEEK_BASE_URL`, `DEEPSEEK_MODEL`
- Gemini (trading): `GEMINI_API_KEY`, `GEMINI_MODEL`

## Order Management Layer

Features:
- Confidence gate: only place order when `confidence > ORDER_MIN_CONFIDENCE` (default `0.8`).
- Review mode: `ORDER_REVIEW_MODE=auto|manual`.
- In `manual` mode, new orders are stored as `PENDING` and must be approved via API.
- Execution mode: `ORDER_EXECUTION_MODE=bridge|direct`.
- In `bridge` mode, OMS does not call `HttpBrokerAdapter`; it only emits `/commands` for MT5 HTTP bridge.
- Phase 2 state machine:
  - `PENDING -> APPROVED -> SENT -> FILLED -> CLOSED`
  - alternate terminal states: `REJECTED`, `CANCELLED`
- Lifecycle operations: place, cancel, manual close, take-profit, stop-loss, update SL/TP.
- Phase 3 risk engine: daily loss cap, max open positions, duplicate signal window.
- Phase 4 monitoring metrics: exposure, drawdown, profit factor, queue usage.
- Phase 5 advanced: trailing stop to break-even, partial close, multi-agent voting gate.
- Monitoring: list open/closed/rejected orders and PnL summary.
- DB persistence includes `runId` -> `oms_orders.run_id` for replay/audit/backtest correlation.

Main endpoints:
- `POST /order`
- `POST /order/:id/approve`
- `POST /order/:id/reject`
- `POST /order/:id/cancel`
- `POST /order/:id/close`
- `POST /order/:id/tp`
- `POST /order/:id/sl`
- `PATCH /order/:id/stops`
- `GET /orders?status=PENDING|APPROVED|SENT|FILLED|CLOSED|CANCELLED|REJECTED|ALL`
- `GET /orders/monitor`
- `GET /monitoring/oms` (monitor snapshot + command queue stats)
- `GET /dashboard` (web UI quản lý OMS: approve, reject, close, update SL)
- `GET /dashboard/data?range=day|week|month&status=...&limit=...` (dashboard datasource, ưu tiên query DB khi DB_ENABLED=true)
- `GET /commands` (MT5 bridge poll pending commands)
- `GET /commnds` (alias typo-compatible)
- `POST /commands/:id/ack` (MT5 bridge acknowledge command)
- `POST /execution` (legacy HttpBridgeEA callback; server will ack pending command)

`/commands` also exposes top-level fields for legacy EA compatibility:
- `action` (`OPEN|CLOSE|MODIFY|NONE`)
- `id`, `type`, `symbol`, `side`, `lot`, `sl`, `tp`

Database migration files (deploy-ready):
- `db/schema.sql`
- `db/migrations/001_oms_phase2.sql`

DB deploy scripts:
- `npm run db:schema` (apply `db/schema.sql`)
- `npm run db:migrate` (apply new files in `db/migrations/*.sql` with `schema_migrations` tracking)
- `npm run db:deploy` (schema + migrations)

PostgreSQL env config:
- `DB_ENABLED`
- `DATABASE_URL` (preferred)
- or `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_SSL`
- If `DB_ENABLED=true`, install runtime driver: `npm install pg`

Risk engine env:
- `RISK_DAILY_MAX_LOSS` (0 = disabled)
- `RISK_MAX_OPEN_POSITIONS` (0 = disabled)
- `RISK_DUPLICATE_WINDOW_SEC` (0 = disabled)

Advanced execution env:
- `ORDER_TRAILING_TRIGGER_PRICE`
- `ORDER_PARTIAL_CLOSE_TRIGGER_PRICE`
- `ORDER_PARTIAL_CLOSE_RATIO`
- `ORDER_MULTI_AGENT_VOTING_ENABLED`
- `ORDER_MULTI_AGENT_MIN_VOTES`

Server DB config endpoint:
- `GET /config/db` (safe config view, no password)

Example:

```ts
await fetch("http://localhost:3000/order", {
  method: "POST",
  body: JSON.stringify({
    symbol: "XAUUSD",
    type: "BUY",
    lot: 0.1,
    sl: 2020,
    tp: 2050,
    confidence: 0.85,
    runId: "run_20260321_001"
  }),
  headers: { "Content-Type": "application/json" }
});
```
