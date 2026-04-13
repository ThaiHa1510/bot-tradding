# OpenClaw Gold Trading Docs

Tài liệu đã được tổ chức lại theo domain để dễ tra cứu, review và maintain.

## 1) Architecture
- `docs/architecture/system-overview-and-modules.md`
- `docs/architecture/aggregation-layer-design.md`
- `docs/architecture/aggregation-grok-flow.md`

## 2) Agents
- `docs/agents/agents-reference.md`
- `docs/agents/grok-design-roadmap.md`
- `docs/agents/analysis-agent-v2-dev-roadmap.md`
- `docs/agents/analysis-update-with-grok.md`
- `docs/agents/parameter-glossary.md`

## 3) Reliability
- `docs/reliability/phase-a-reliability-first-execution-plan.md`
- `docs/reliability/error-taxonomy-v1.md`
- `docs/reliability/circuit-breaker-v1.md`
- `docs/reliability/data-freshness-guard.md`
- `docs/reliability/reliability-dashboard-alert-rules.md`

## 4) OMS
- `docs/oms/order-management-system-roadmap.md`

## 5) Monitoring
- `docs/monitoring/dashboard-query-monitoring-guide.md`

## 6) Strategy (XAU)
- `docs/strategy/xau-trading-bot-overview-assessment.md`
- `docs/strategy/xau-market-microstructure-improvement-plan.md`
- `docs/strategy/xau-correlation-regime-calibration-plan.md`
- `docs/strategy/xau-aggregation-dynamic-weighting-plan.md`
- `docs/strategy/phase-b-signal-quality-roadmap.md`
- `docs/strategy/guardrail-policy-strategy-guide.md`

## Naming / Structure Rules
- Dùng `kebab-case` cho tên file markdown.
- Tên thư mục phản ánh domain nghiệp vụ (`agents`, `reliability`, `oms`, ...).
- Nếu tài liệu là roadmap: hậu tố `-roadmap`.
- Nếu tài liệu là implementation note: hậu tố `-guide` hoặc `-design`.
- Khi di chuyển file, cập nhật lại mọi internal reference trong docs cùng lượt thay đổi.
