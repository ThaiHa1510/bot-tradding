# Phase A Execution Plan: Reliability First (XAU Bot)

## 1. Objective
Ổn định bot ở mức production-safe trước khi tối ưu signal:
- Giảm lỗi vận hành và lỗi execution.
- Có cơ chế tự bảo vệ khi dữ liệu/hệ thống bất thường.
- Có runbook xử lý sự cố và tiêu chí release rõ ràng.

## 2. Scope (2 tuần / 10 ngày làm việc)
In-scope:
- Error taxonomy + structured logging.
- Circuit breaker đa tầng.
- Data freshness guard + freeze policy.
- Incident runbook + on-call checklist.
- Reliability dashboards + alerting threshold.

Out-of-scope:
- Dynamic weighting, calibration model, feature R&D.

## 3. Deliverables bắt buộc
1. Error taxonomy v1 + error code map.
2. Circuit breaker service tích hợp `gold.flow` và OMS execution path.
3. Data freshness validator cho market/grok/correlation.
4. Freeze policy (no-new-order mode) có lý do/TTL rõ ràng.
5. Runbook xử lý incident + postmortem template.
6. Dashboard reliability + alert rules.
7. Test suite reliability (unit + fault-injection scenarios).

## 4. Work Breakdown theo tuần

## Week 1

### Day 1: Baseline & Audit
- Thu thập baseline 7 ngày gần nhất:
  - error rate,
  - reject/fail execution,
  - stale data frequency,
  - downtime cửa sổ quan trọng.
- Chốt SLO/SLA cho Phase A.

Output:
- `baseline-reliability.md`
- agreed SLO metrics.

### Day 2: Error Taxonomy
- Chuẩn hóa namespace lỗi:
  - `DATA_*`, `MODEL_*`, `RISK_*`, `EXEC_*`, `OMS_*`, `SYSTEM_*`.
- Mỗi lỗi có:
  - `code`, `severity`, `retryable`, `owner`, `default_action`.

Output:
- `error-taxonomy-v1.md`
- enum/constants trong code.

### Day 3: Structured Logging
- Bắt buộc log fields:
  - `runId`, `stage`, `symbol`, `errorCode`, `severity`, `actionTaken`, `latencyMs`.
- Correlate logs giữa flow/OMS/bridge.

Output:
- logging contract.
- parser/queries cho dashboard.

### Day 4: Circuit Breaker v1
- Implement 3 trigger chính:
  1) consecutive loss threshold,
  2) execution error burst,
  3) spread/slippage abnormal threshold.
- Action:
  - `PAUSE_NEW_ORDERS` trong TTL.

Output:
- breaker state machine + tests.

### Day 5: Data Freshness Guard
- Define max age per feed:
  - market, grok, correlation.
- Nếu stale:
  - block new orders,
  - degrade confidence,
  - emit alert.

Output:
- freshness checker + integration into aggregation/analysis path.

## Week 2

### Day 6: Freeze Policy + Manual Override
- Freeze mode:
  - auto freeze (triggered),
  - manual freeze (operator),
  - auto unfreeze (cooldown + health checks pass).
- Ghi đầy đủ `freezeReason`, `frozenAt`, `expiresAt`.

Output:
- freeze controller API/internal hooks.

### Day 7: Incident Runbook
- Viết runbook cho 5 incident chính:
  1) data stale,
  2) execution fail burst,
  3) slippage spike,
  4) DB/queue failure,
  5) model/provider outage.

Output:
- `incident-runbook-v1.md`
- postmortem template.

### Day 8: Reliability Dashboard + Alerts
- Dashboard panels:
  - error rate by type,
  - breaker state timeline,
  - stale feed count,
  - execution failure rate,
  - freeze events.
- Alerts:
  - critical + warning thresholds.
- Delivery (implemented):
  - API: `GET /reliability/dashboard`, `GET /reliability/events`, `POST /reliability/alerts/test`
  - Notifier channels: Telegram, Slack, generic webhook.
  - Config + rules: `docs/reliability/reliability-dashboard-alert-rules.md`

Output:
- dashboard config + alert rules.

### Day 9: Fault Injection & Chaos Test
- Scenario tests:
  - kill data feed,
  - inject provider timeout,
  - simulate slippage spikes,
  - partial DB failure.
- Validate:
  - no uncontrolled order placement,
  - breaker/freeze behavior đúng kỳ vọng.

Output:
- `reliability-test-report.md`

### Day 10: Go/No-Go Review
- Review against acceptance criteria.
- Nếu pass -> promote sang controlled live.
- Nếu fail -> backlog remediation bắt buộc.

Output:
- `phase-a-go-no-go.md`

## 5. Acceptance Criteria (Phase A pass)
- P95 system error rate giảm >= 40% vs baseline.
- 100% critical error có `errorCode` + `actionTaken`.
- Không có lệnh mới khi feed stale hoặc breaker active.
- Mean time to detect incident < 1 phút.
- Mean time to freeze < 30 giây.
- Runbook drill pass >= 90% checklist items.

## 6. KPI theo dõi hằng ngày (Phase A)
- `reliability_error_rate_total`
- `execution_fail_rate`
- `data_stale_events`
- `breaker_trigger_count`
- `freeze_duration_total`
- `mttd_seconds` / `mttr_seconds`

## 7. Implementation Notes (code touchpoints)
- `gold.flow.ts`:
  - enforce pre-trade reliability guard.
- `order-manager.service.ts` + server routes:
  - freeze state + status endpoints.
- `aggregation.service.ts`:
  - consume freshness status/degrade flags.
- observability services:
  - structured event emitters.

## 8. Suggested API additions
- `GET /reliability/status`
- `POST /reliability/freeze`
- `POST /reliability/unfreeze`
- `GET /reliability/events?range=...`

## 9. Roles & Ownership
- Quant/Strategy: thresholds + risk policy.
- Backend/Infra: breaker/freeze/reliability infra.
- Ops/Trader: runbook validation + manual override protocol.

## 10. Exit Condition to Phase B
Chỉ chuyển sang Phase B khi:
- Tất cả acceptance criteria đạt.
- 5 ngày liên tiếp không có critical uncontrolled incident.
- On-call team hoàn thành drill và sign-off.
