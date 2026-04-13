type TradeSide = "BUY" | "SELL";

type EvaluateInput = {
  symbol: "XAUUSD";
  side: TradeSide;
  requestedSize: number;
  confidence: number;
  strategyId?: string;
  expectedEntryPrice?: number;
  currentMarketPrice?: number;
  todayRealizedProfit?: number;
};

export type GuardrailPolicy = {
  name: string;
  maxTradesPerDay: number;
  maxNotionalSizePerDay: number;
  minConfidence: number;
  cooldownSeconds: number;
  maxOrderSize: number;
  maxSlippage: number;
  trailingTriggerMove: number;
  maxDailyProfitBeforeReview: number;
  initialSlPrice: number;
  targetPrice: number;
};

export type GuardrailRuntimeConfig = {
  defaultPolicyName?: string;
  strategyPolicyMap?: Record<string, string>;
  policyOverrides?: Record<string, Partial<GuardrailPolicy>>;
};

export type GuardrailDecision = {
  allowed: boolean;
  adjustedSize: number;
  reasons: string[];
  policyName: string;
  policy: GuardrailPolicy;
  requireHumanReview: boolean;
  reviewReason?: string;
};

type DayState = {
  dayKey: string;
  trades: number;
  notionalSize: number;
  lastTradeAtMs: number | null;
};

type PositionState = {
  key: string;
  strategyId: string;
  symbol: "XAUUSD";
  side: TradeSide;
  size: number;
  entryPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  trailingActivated: boolean;
  openedAtMs: number;
  updatedAtMs: number;
};

export type TrailingUpdate = {
  key: string;
  strategyId: string;
  movedToBreakEven: boolean;
  stopLoss?: number;
  reason: string;
};

function utcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function clampPositive(value: number, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function clampNonNegative(value: number, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function clamp01(value: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
}

function positionKey(symbol: "XAUUSD", strategyId: string): string {
  return `${strategyId}:${symbol}`;
}

function safeJsonParse<T = any>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const out = JSON.parse(raw);
    return out as T;
  } catch {
    return fallback;
  }
}

function parseStrategyMap(raw: string | undefined): Record<string, string> {
  if (!raw) return {};
  const out: Record<string, string> = {};
  for (const item of String(raw).split(",")) {
    const [strategyId, policyName] = item.split(":").map((x) => x?.trim());
    if (!strategyId || !policyName) continue;
    out[strategyId] = policyName;
  }
  return out;
}

function normalizePolicy(name: string, partial: Partial<GuardrailPolicy>, base: GuardrailPolicy): GuardrailPolicy {
  return {
    name,
    maxTradesPerDay: clampPositive(Number(partial.maxTradesPerDay), base.maxTradesPerDay),
    maxNotionalSizePerDay: clampPositive(Number(partial.maxNotionalSizePerDay), base.maxNotionalSizePerDay),
    minConfidence: clamp01(Number(partial.minConfidence), base.minConfidence),
    cooldownSeconds: clampPositive(Number(partial.cooldownSeconds), base.cooldownSeconds),
    maxOrderSize: clampPositive(Number(partial.maxOrderSize), base.maxOrderSize),
    maxSlippage: clampPositive(Number(partial.maxSlippage), base.maxSlippage),
    trailingTriggerMove: clampPositive(Number(partial.trailingTriggerMove), base.trailingTriggerMove),
    maxDailyProfitBeforeReview: clampNonNegative(
      Number(partial.maxDailyProfitBeforeReview),
      base.maxDailyProfitBeforeReview,
    ),
    initialSlPrice: clampPositive(Number(partial.initialSlPrice), base.initialSlPrice),
    targetPrice: clampPositive(Number(partial.targetPrice), base.targetPrice),
  };
}

export class ExecutionGuardrailService {
  private readonly recentSlippageMaxSamples = Math.max(
    10,
    Number(process.env.TRADING_RECENT_SLIPPAGE_SAMPLES || 100),
  );

  private readonly basePolicy: GuardrailPolicy;

  private defaultPolicyName: string;
  private strategyPolicyMap: Record<string, string>;
  private policies: Map<string, GuardrailPolicy>;

  private state: DayState = {
    dayKey: utcDayKey(new Date()),
    trades: 0,
    notionalSize: 0,
    lastTradeAtMs: null,
  };

  private positions: Map<string, PositionState> = new Map();
  private recentSlippages: number[] = [];

  constructor() {
    this.basePolicy = {
      name: "default",
      maxTradesPerDay: clampPositive(Number(process.env.TRADING_MAX_TRADES_PER_DAY || 8), 8),
      maxNotionalSizePerDay: clampPositive(Number(process.env.TRADING_MAX_NOTIONAL_PER_DAY || 6), 6),
      minConfidence: clamp01(Number(process.env.TRADING_MIN_CONFIDENCE || 0.6), 0.6),
      cooldownSeconds: clampPositive(Number(process.env.TRADING_COOLDOWN_SECONDS || 120), 120),
      maxOrderSize: clampPositive(Number(process.env.TRADING_MAX_ORDER_SIZE || 1), 1),
      maxSlippage: clampPositive(Number(process.env.TRADING_MAX_SLIPPAGE_PRICE || 0.2), 0.2),
      trailingTriggerMove: clampPositive(Number(process.env.TRADING_TRAILING_TRIGGER_PRICE || 1.5), 1.5),
      maxDailyProfitBeforeReview: clampNonNegative(
        Number(process.env.TRADING_MAX_DAILY_PROFIT_BEFORE_REVIEW || 0),
        0,
      ),
      initialSlPrice: clampPositive(Number(process.env.TRADING_INITIAL_SL_PRICE || 1.0), 1.0),
      targetPrice: clampPositive(Number(process.env.TRADING_TARGET_PRICE || 2.0), 2.0),
    };

    this.defaultPolicyName =
      String(process.env.TRADING_GUARDRAIL_POLICY || "default").trim() || "default";

    this.strategyPolicyMap = parseStrategyMap(process.env.TRADING_GUARDRAIL_STRATEGY_MAP);

    const rawPolicies = safeJsonParse<Record<string, Partial<GuardrailPolicy>>>(
      process.env.TRADING_GUARDRAIL_POLICIES_JSON,
      {},
    );

    this.policies = this.buildPolicies(rawPolicies, this.defaultPolicyName);
  }

  private buildPolicies(
    policyOverrides: Record<string, Partial<GuardrailPolicy>>,
    defaultPolicyName: string,
  ): Map<string, GuardrailPolicy> {
    const next = new Map<string, GuardrailPolicy>();
    next.set("default", this.basePolicy);

    for (const [name, partial] of Object.entries(policyOverrides || {})) {
      const key = String(name || "").trim();
      if (!key) continue;
      next.set(key, normalizePolicy(key, partial || {}, this.basePolicy));
    }

    if (!next.has(defaultPolicyName)) {
      next.set(defaultPolicyName, normalizePolicy(defaultPolicyName, {}, this.basePolicy));
    }

    return next;
  }

  configure(runtime: GuardrailRuntimeConfig): void {
    const nextDefault = String(runtime.defaultPolicyName || this.defaultPolicyName || "default").trim() || "default";
    const nextMap = runtime.strategyPolicyMap || this.strategyPolicyMap || {};
    const nextOverrides = runtime.policyOverrides || Object.fromEntries(Array.from(this.policies.entries()).map(([k, v]) => [k, v]));

    this.defaultPolicyName = nextDefault;
    this.strategyPolicyMap = { ...nextMap };
    this.policies = this.buildPolicies(nextOverrides, nextDefault);
  }

  getRuntimeConfig(): {
    defaultPolicyName: string;
    strategyPolicyMap: Record<string, string>;
    policies: GuardrailPolicy[];
  } {
    return {
      defaultPolicyName: this.defaultPolicyName,
      strategyPolicyMap: { ...this.strategyPolicyMap },
      policies: Array.from(this.policies.values()),
    };
  }

  private resolvePolicy(strategyId?: string): GuardrailPolicy {
    const mapped = strategyId ? this.strategyPolicyMap[strategyId] : undefined;
    const pickedName = mapped || this.defaultPolicyName;
    return this.policies.get(pickedName) || this.policies.get("default")!;
  }

  evaluate(input: EvaluateInput): GuardrailDecision {
    this.rollDayIfNeeded();

    const policy = this.resolvePolicy(input.strategyId);
    const reasons: string[] = [];
    let allowed = true;
    let adjustedSize = clamp(input.requestedSize, 0, policy.maxOrderSize);
    let requireHumanReview = false;
    let reviewReason: string | undefined;

    if (input.confidence < policy.minConfidence) {
      allowed = false;
      reasons.push(`confidence ${input.confidence.toFixed(3)} < min ${policy.minConfidence}`);
    }

    if (this.state.trades >= policy.maxTradesPerDay) {
      allowed = false;
      reasons.push(`max trades/day reached (${policy.maxTradesPerDay})`);
    }

    const remainingSizeBudget = policy.maxNotionalSizePerDay - this.state.notionalSize;
    if (remainingSizeBudget <= 0) {
      allowed = false;
      reasons.push(`max notional/day reached (${policy.maxNotionalSizePerDay})`);
    } else {
      adjustedSize = Math.min(adjustedSize, remainingSizeBudget);
    }

    if (this.state.lastTradeAtMs) {
      const elapsedSec = (Date.now() - this.state.lastTradeAtMs) / 1000;
      if (elapsedSec < policy.cooldownSeconds) {
        allowed = false;
        reasons.push(`cooldown active (${elapsedSec.toFixed(1)}s/${policy.cooldownSeconds}s)`);
      }
    }

    if (Number.isFinite(input.expectedEntryPrice) && Number.isFinite(input.currentMarketPrice)) {
      const expected = Number(input.expectedEntryPrice);
      const current = Number(input.currentMarketPrice);
      const slippage = Math.abs(current - expected);
      this.recentSlippages.push(slippage);
      if (this.recentSlippages.length > this.recentSlippageMaxSamples) {
        this.recentSlippages.shift();
      }
      if (slippage > policy.maxSlippage) {
        allowed = false;
        reasons.push(
          `slippage too high (${slippage.toFixed(4)} > ${policy.maxSlippage.toFixed(4)})`,
        );
      }
    }

    if (adjustedSize <= 0) {
      allowed = false;
      reasons.push("adjusted size <= 0");
    }

    const todayRealizedProfit = Number(input.todayRealizedProfit || 0);
    if (
      policy.maxDailyProfitBeforeReview > 0 &&
      Number.isFinite(todayRealizedProfit) &&
      todayRealizedProfit >= policy.maxDailyProfitBeforeReview
    ) {
      requireHumanReview = true;
      reviewReason = `daily profit reached (${todayRealizedProfit.toFixed(2)} >= ${policy.maxDailyProfitBeforeReview.toFixed(2)})`;
      reasons.push(`force human review: ${reviewReason}`);
    }

    if (!reasons.length) {
      reasons.push(`execution guardrails passed (policy=${policy.name})`);
    }

    return {
      allowed,
      adjustedSize,
      reasons,
      policyName: policy.name,
      policy,
      requireHumanReview,
      reviewReason,
    };
  }

  commit(fill: {
    symbol: "XAUUSD";
    side: TradeSide;
    strategyId?: string;
    size: number;
    entryPrice?: number;
    stopLoss?: number;
    takeProfit?: number;
    executedAt?: string | Date;
  }): void {
    this.rollDayIfNeeded();

    const executedAtMs = fill.executedAt ? new Date(fill.executedAt).getTime() : Date.now();

    this.state.trades += 1;
    this.state.notionalSize += Math.max(0, Number(fill.size) || 0);
    this.state.lastTradeAtMs = executedAtMs;

    const strategyId = fill.strategyId || "default";
    const key = positionKey(fill.symbol, strategyId);

    if (Number.isFinite(fill.entryPrice)) {
      const entryPrice = Number(fill.entryPrice);
      this.positions.set(key, {
        key,
        strategyId,
        symbol: fill.symbol,
        side: fill.side,
        size: Math.max(0, Number(fill.size) || 0),
        entryPrice,
        stopLoss: fill.stopLoss,
        takeProfit: fill.takeProfit,
        trailingActivated: false,
        openedAtMs: executedAtMs,
        updatedAtMs: executedAtMs,
      });
    }
  }

  updateTrailingStops(input: { symbol: "XAUUSD"; currentPrice: number }): TrailingUpdate[] {
    const updates: TrailingUpdate[] = [];
    if (!Number.isFinite(input.currentPrice)) return updates;

    const currentPrice = Number(input.currentPrice);

    for (const pos of this.positions.values()) {
      if (pos.symbol !== input.symbol) continue;

      const policy = this.resolvePolicy(pos.strategyId);
      const move = pos.side === "BUY" ? currentPrice - pos.entryPrice : pos.entryPrice - currentPrice;
      if (move < policy.trailingTriggerMove) {
        updates.push({
          key: pos.key,
          strategyId: pos.strategyId,
          movedToBreakEven: false,
          stopLoss: pos.stopLoss,
          reason: `move ${move.toFixed(4)} < trigger ${policy.trailingTriggerMove.toFixed(4)}`,
        });
        continue;
      }

      const shouldMove =
        pos.stopLoss === undefined ||
        (pos.side === "BUY" ? pos.stopLoss < pos.entryPrice : pos.stopLoss > pos.entryPrice);

      if (!shouldMove) {
        updates.push({
          key: pos.key,
          strategyId: pos.strategyId,
          movedToBreakEven: false,
          stopLoss: pos.stopLoss,
          reason: "stop loss already at/better than break-even",
        });
        continue;
      }

      pos.stopLoss = pos.entryPrice;
      pos.trailingActivated = true;
      pos.updatedAtMs = Date.now();

      updates.push({
        key: pos.key,
        strategyId: pos.strategyId,
        movedToBreakEven: true,
        stopLoss: pos.stopLoss,
        reason: `trailing activated at move ${move.toFixed(4)} (policy=${policy.name})`,
      });
    }

    return updates;
  }

  closePosition(symbol: "XAUUSD", strategyId: string = "default") {
    const key = positionKey(symbol, strategyId);
    this.positions.delete(key);
  }

  snapshot() {
    this.rollDayIfNeeded();
    const avgSlippage =
      this.recentSlippages.length > 0
        ? this.recentSlippages.reduce((s, x) => s + x, 0) / this.recentSlippages.length
        : 0;

    const defaultPolicy = this.resolvePolicy("default");
    const executionQualityScore = clamp(
      1 - avgSlippage / Math.max(0.0001, defaultPolicy.maxSlippage * 1.5),
      0,
      1,
    );
    return {
      ...this.state,
      positions: Array.from(this.positions.values()),
      avgSlippage,
      executionQualityScore,
      defaultPolicy: this.defaultPolicyName,
      strategyPolicyMap: this.strategyPolicyMap,
      policies: Array.from(this.policies.values()),
    };
  }

  private rollDayIfNeeded() {
    const nowKey = utcDayKey(new Date());
    if (this.state.dayKey === nowKey) return;
    this.state = {
      dayKey: nowKey,
      trades: 0,
      notionalSize: 0,
      lastTradeAtMs: null,
    };
  }
}
