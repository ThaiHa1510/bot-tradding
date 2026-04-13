# Circuit Breaker v1 (Day 4)

## Objective
Giảm rủi ro vận hành bằng cách tự động `PAUSE_NEW_ORDERS` theo TTL khi gặp điều kiện bất thường.

## State Machine
- `RUNNING`: cho phép vào lệnh.
- `PAUSED`: chặn lệnh mới (`risk_block: circuit_breaker ...`).
- Auto recovery: khi hết TTL và health-check pass -> tự quay về `RUNNING`.
- Manual controls:
  - `POST /reliability/freeze`
  - `POST /reliability/unfreeze`
  - `POST /reliability/health`
  - `GET /reliability/status`
- Metadata chuẩn khi freeze:
  - `freezeMode`: `AUTO | MANUAL`
  - `freezeReason`
  - `frozenAt`
  - `expiresAt`

## Triggers
1. Consecutive loss threshold
- Trigger khi số lệnh lỗ liên tiếp >= `BREAKER_CONSECUTIVE_LOSS_THRESHOLD`.

2. Execution error burst
- Trigger khi số lỗi execution trong cửa sổ thời gian >= `BREAKER_EXEC_ERROR_BURST_THRESHOLD`.

3. Spread/slippage abnormal burst
- Trigger khi market quality xấu (spread/slippage vượt ngưỡng) xảy ra theo burst.

## Anti-mistake design
- Tránh pause quá nhạy:
  - Trigger market quality yêu cầu burst (`BREAKER_MARKET_ABNORMAL_BURST_THRESHOLD`) thay vì 1 sự kiện đơn lẻ.
- Có breaker thật ở OMS execution path:
  - Chặn ngay từ `OrderManager.evaluateRisk()`.
- Có test recovery:
  - Test auto resume sau TTL.

## Config (example.env)
- `BREAKER_ENABLED`
- `BREAKER_PAUSE_TTL_MS`
- `BREAKER_CONSECUTIVE_LOSS_THRESHOLD`
- `BREAKER_MIN_LOSS_ABS_TO_COUNT`
- `BREAKER_EXEC_ERROR_BURST_THRESHOLD`
- `BREAKER_EXEC_ERROR_WINDOW_MS`
- `BREAKER_MAX_SLIPPAGE`
- `BREAKER_MAX_SPREAD`
- `BREAKER_MARKET_ABNORMAL_BURST_THRESHOLD`
- `BREAKER_MARKET_ABNORMAL_WINDOW_MS`
- `FREEZE_REQUIRE_HEALTHY_FOR_AUTO_UNFREEZE`

## Integration points
- `src/services/circuit-breaker.service.ts`
- `src/services/order-manager.service.ts`
  - pre-trade gate trong `evaluateRisk`
  - record loss trong `closeOrder`
  - record execution fail trong `markExecutionFailed`
  - record spread/slippage trong `markFilled`
- `src/server.ts`
  - reliability APIs + enriched `/execution` payload

## Tests
- Unit:
  - `src/tests/unit/circuit-breaker.service.test.ts`
  - `src/tests/unit/order-manager.service.test.ts` (integration + recovery)
- Contract:
  - `src/tests/contract/order-server.contract.test.ts` (freeze/unfreeze/status)
