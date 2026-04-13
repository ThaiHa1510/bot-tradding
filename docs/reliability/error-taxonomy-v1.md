# Error Taxonomy v1

## 1. Mục tiêu
Chuẩn hóa lỗi trong hệ thống bot theo cùng một contract để:
- Log/monitor nhất quán.
- Quyết định hành động mặc định nhanh (`retry`, `block_order`, `alert`, ...).
- Dễ phân quyền owner theo domain.

## 2. Namespace chuẩn
- `DATA_*`: lỗi dữ liệu/feed/db cho pipeline dữ liệu.
- `MODEL_*`: lỗi model/provider/schema output.
- `RISK_*`: lỗi/chặn do risk policy.
- `EXEC_*`: lỗi execution broker/bridge/slippage.
- `OMS_*`: lỗi state machine và lifecycle lệnh.
- `SYSTEM_*`: lỗi nền tảng/hạ tầng chung.

## 3. Contract mỗi lỗi
Mỗi lỗi bắt buộc có:
- `code`
- `severity` (`info|warn|error|critical`)
- `retryable` (`true|false`)
- `owner` (`data-pipeline|ai-model|risk-engine|execution|oms|platform`)
- `default_action` (`retry|skip|alert|block_order|pause_new_orders|abort_stage`)

## 4. Danh sách error code v1

## DATA_*
- `DATA_FEED_STALE`
  - severity: `warn`
  - retryable: `true`
  - owner: `data-pipeline`
  - default_action: `block_order`
- `DATA_SYMBOL_UNSUPPORTED`
  - severity: `warn`
  - retryable: `false`
  - owner: `data-pipeline`
  - default_action: `skip`
- `DATA_DB_UNAVAILABLE`
  - severity: `error`
  - retryable: `true`
  - owner: `data-pipeline`
  - default_action: `alert`

## MODEL_*
- `MODEL_PROVIDER_TIMEOUT`
  - severity: `error`
  - retryable: `true`
  - owner: `ai-model`
  - default_action: `retry`
- `MODEL_PROVIDER_EMPTY_CONTENT`
  - severity: `error`
  - retryable: `true`
  - owner: `ai-model`
  - default_action: `retry`
- `MODEL_SCHEMA_VALIDATION_FAILED`
  - severity: `error`
  - retryable: `false`
  - owner: `ai-model`
  - default_action: `abort_stage`

## RISK_*
- `RISK_RULE_BLOCKED`
  - severity: `warn`
  - retryable: `false`
  - owner: `risk-engine`
  - default_action: `block_order`
- `RISK_CONFIDENCE_BELOW_THRESHOLD`
  - severity: `info`
  - retryable: `false`
  - owner: `risk-engine`
  - default_action: `skip`

## EXEC_*
- `EXEC_HTTP_FAILURE`
  - severity: `error`
  - retryable: `true`
  - owner: `execution`
  - default_action: `retry`
- `EXEC_SLIPPAGE_TOO_HIGH`
  - severity: `warn`
  - retryable: `false`
  - owner: `execution`
  - default_action: `block_order`
- `EXEC_ORDER_REJECTED`
  - severity: `error`
  - retryable: `false`
  - owner: `execution`
  - default_action: `alert`

## OMS_*
- `OMS_ORDER_NOT_FOUND`
  - severity: `error`
  - retryable: `false`
  - owner: `oms`
  - default_action: `alert`
- `OMS_INVALID_STATE_TRANSITION`
  - severity: `error`
  - retryable: `false`
  - owner: `oms`
  - default_action: `abort_stage`

## SYSTEM_*
- `SYSTEM_UNKNOWN`
  - severity: `error`
  - retryable: `false`
  - owner: `platform`
  - default_action: `alert`
- `SYSTEM_UNSUPPORTED_AGENT_INTERFACE`
  - severity: `error`
  - retryable: `false`
  - owner: `platform`
  - default_action: `abort_stage`

## 5. Mapping code
Implementation nằm tại:
- `src/errors/error-taxonomy.ts`

Thành phần chính:
- `enum ErrorCode`
- `enum ErrorSeverity`
- `enum ErrorOwner`
- `enum ErrorDefaultAction`
- `resolveErrorTaxonomy(code)`
- `AppError`
- `toTaxonomyErrorPayload(error)`

## 6. Logging contract (áp dụng tối thiểu cho flow errors)
Khi log lỗi cần có:
- `errorCode`
- `severity`
- `retryable`
- `owner`
- `defaultAction`
- `actionTaken`
- `message`
- `runId`
- `stage` hoặc `flow`

