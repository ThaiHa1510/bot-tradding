# Reliability Dashboard + Alerts (Day 8)

## Dashboard Panels
Endpoint: `GET /reliability/dashboard?windowMinutes=60`

Panels:
- `errorRateByType`: tỷ lệ lỗi theo `errorCode`.
- `breakerState` + `freezeEvents`: timeline freeze/unfreeze/health.
- `staleFeedCount`: số lần event `data_freshness_stale` trong window.
- `executionFailureRate`: tỷ lệ lỗi trên `POST /execution`.
- `summary.errorRate`: tổng error rate trong window.

Related endpoints:
- `GET /reliability/status`
- `GET /reliability/events?limit=200`

## Alert Rules
Service đánh giá alert từ dashboard panels:
- `error_rate`
- `execution_failure_rate`
- `stale_feed_count`
- `freeze_event_count`
- `low_confidence_reject_rate`
- `risk_reject_rate`
- `breaker_state` (`PAUSED` => critical)

Mỗi metric có 2 mức:
- `warning`
- `critical`

## Threshold Config (`example.env`)
Warning:
- `RELIABILITY_ALERT_WARN_ERROR_RATE`
- `RELIABILITY_ALERT_WARN_EXEC_FAILURE_RATE`
- `RELIABILITY_ALERT_WARN_STALE_FEED_COUNT`
- `RELIABILITY_ALERT_WARN_FREEZE_EVENT_COUNT`
- `RELIABILITY_ALERT_WARN_LOW_CONFIDENCE_REJECT_RATE`
- `RELIABILITY_ALERT_WARN_RISK_REJECT_RATE`

Critical:
- `RELIABILITY_ALERT_CRIT_ERROR_RATE`
- `RELIABILITY_ALERT_CRIT_EXEC_FAILURE_RATE`
- `RELIABILITY_ALERT_CRIT_STALE_FEED_COUNT`
- `RELIABILITY_ALERT_CRIT_FREEZE_EVENT_COUNT`
- `RELIABILITY_ALERT_CRIT_LOW_CONFIDENCE_REJECT_RATE`
- `RELIABILITY_ALERT_CRIT_RISK_REJECT_RATE`

Global:
- `RELIABILITY_ALERTS_ENABLED`
- `RELIABILITY_ALERT_COOLDOWN_MS`
- `RELIABILITY_ALERT_TIMEOUT_MS`

## Notification Channels
### Telegram
Set:
- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_CHAT_ID`

### Slack
Set:
- `SLACK_WEBHOOK_URL`

### Generic Webhook
Set:
- `RELIABILITY_ALERT_WEBHOOK_URL`

## Trigger Alert Manually
Endpoint: `POST /reliability/alerts/test`

Body example:
```json
{
  "windowMinutes": 60
}
```

## Notes
- Alert dedupe theo `alert id` + cooldown (`RELIABILITY_ALERT_COOLDOWN_MS`).
- Nếu nhiều channel cùng bật, system gửi song song theo từng channel và trả kết quả delivery/errors.
