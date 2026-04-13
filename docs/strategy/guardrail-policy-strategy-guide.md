# Guardrail Policy Strategy Guide

## Mục tiêu
Tách rule thực thi lệnh (confidence, số lệnh/ngày, notional/ngày, slippage, cooldown, trailing trigger) thành nhiều **policy** để:
- thử nghiệm chiến thuật theo `strategyId`,
- so sánh hiệu suất giữa các policy,
- rollback nhanh khi policy mới gây degrade.

## Cơ chế
`ExecutionGuardrailService` hỗ trợ:
- `TRADING_GUARDRAIL_POLICY`: policy mặc định.
- `TRADING_GUARDRAIL_STRATEGY_MAP`: map `strategyId -> policyName`.
- `TRADING_GUARDRAIL_POLICIES_JSON`: khai báo override rules cho từng policy.

Khi `trading.agent` gọi `guardrail.evaluate(...)`, service sẽ resolve policy theo `strategyId` và trả về:
- `policyName`
- `policy`
- `allowed`, `adjustedSize`, `reasons`
- `requireHumanReview`, `reviewReason` (khi chạm ngưỡng lợi nhuận ngày)

## Env mẫu
```env
TRADING_GUARDRAIL_POLICY=default
TRADING_GUARDRAIL_STRATEGY_MAP=gold_v2:conservative,scalp_v1:aggressive
TRADING_GUARDRAIL_POLICIES_JSON={"conservative":{"minConfidence":0.75,"maxTradesPerDay":4,"maxNotionalSizePerDay":3,"maxDailyProfitBeforeReview":1200,"initialSlPrice":1.0,"targetPrice":2.0},"aggressive":{"minConfidence":0.55,"maxTradesPerDay":12,"maxOrderSize":1.5,"targetPrice":2.5}}
```

## Rule fields
Mỗi policy có thể override:
- `maxTradesPerDay`
- `maxNotionalSizePerDay`
- `minConfidence`
- `cooldownSeconds`
- `maxOrderSize`
- `maxSlippage`
- `trailingTriggerMove`
- `maxDailyProfitBeforeReview`
- `initialSlPrice`
- `targetPrice`

## Rule mới: Profit cap -> Human review bắt buộc
- Nếu `todayRealizedProfit >= maxDailyProfitBeforeReview`:
  - guardrail **không block** lệnh ngay,
  - nhưng trả về `requireHumanReview=true`.
- `trading.agent` sẽ ép mọi lệnh phải đi qua `humanReview`.
- Nếu không có `humanReview service`, lệnh sẽ bị từ chối để đảm bảo an toàn.

## TP/SL theo policy (per strategy)
- `targetPrice`: khoảng TP theo giá (vd. `2.0` nghĩa là BUY `4720` thì TP `4722`).
- `initialSlPrice`: khoảng SL theo giá.
- `trading.agent` ưu tiên đọc `targetPrice/initialSlPrice` từ `guardrail.policy`; nếu thiếu sẽ fallback env `TRADING_TARGET_PRICE` / `TRADING_INITIAL_SL_PRICE`.

## Quy trình thử nghiệm khuyến nghị
1. Đặt policy baseline (`default`) làm control.
2. Tạo 1 policy variant (vd. `conservative`).
3. Map 1 strategyId cụ thể sang variant trong `TRADING_GUARDRAIL_STRATEGY_MAP`.
4. Theo dõi KPI theo `strategyId/policyName`:
- reject rate,
- fill rate,
- slippage mean/p95,
- expectancy,
- drawdown.
5. Nếu KPI xấu hơn baseline vượt ngưỡng, rollback bằng cách đổi map về `default`.

## Gợi ý dashboard/analytics
- Lưu `strategyId` + `policyName` vào logs/order metadata.
- Tạo panel so sánh:
  - `policy vs reject reason distribution`
  - `policy vs execution quality`
  - `policy vs pnl bucket`
