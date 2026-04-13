export type BreakerTriggerType =
  | "CONSECUTIVE_LOSS_THRESHOLD"
  | "EXECUTION_ERROR_BURST"
  | "SPREAD_SLIPPAGE_ABNORMAL"
  | "MANUAL_OVERRIDE"
  | "FREEZE_POLICY";

export type FreezeMode = "AUTO" | "MANUAL" | null;
export type FreezeEventType = "FREEZE" | "UNFREEZE" | "AUTO_UNFREEZE_BLOCKED" | "HEALTH_UPDATED";

export type FreezeEvent = {
  ts: string;
  type: FreezeEventType;
  mode: FreezeMode;
  trigger: BreakerTriggerType | null;
  reason: string;
  expiresAt: string | null;
};

export type BreakerState = {
  enabled: boolean;
  mode: "RUNNING" | "PAUSED";
  pauseReason: string | null;
  trigger: BreakerTriggerType | null;
  pausedAt: string | null;
  pauseUntil: string | null;
  remainingMs: number;
  freezeMode: FreezeMode;
  freezeReason: string | null;
  frozenAt: string | null;
  expiresAt: string | null;
  autoUnfreezeBlockedReason: string | null;
  health: {
    healthy: boolean;
    reason: string | null;
    updatedAt: string | null;
  };
  metrics: {
    consecutiveLosses: number;
    executionErrorsInWindow: number;
    marketAbnormalInWindow: number;
  };
};

type CircuitBreakerConfig = {
  enabled: boolean;
  pauseTtlMs: number;
  consecutiveLossThreshold: number;
  executionErrorBurstThreshold: number;
  executionErrorWindowMs: number;
  slippageThreshold: number;
  spreadThreshold: number;
  marketAbnormalBurstThreshold: number;
  marketAbnormalWindowMs: number;
  minLossAbsToCount: number;
  requireHealthyForAutoUnfreeze: boolean;
  freezeEventsMax: number;
};

type TimeProvider = () => number;

function toBool(value: string | undefined, fallback: boolean): boolean {
  if (value == null || value === "") return fallback;
  return String(value).toLowerCase() === "true";
}

function toNumber(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export class CircuitBreakerService {
  private readonly config: CircuitBreakerConfig;
  private readonly now: TimeProvider;

  private mode: "RUNNING" | "PAUSED" = "RUNNING";
  private pauseReason: string | null = null;
  private trigger: BreakerTriggerType | null = null;
  private pausedAtMs: number | null = null;
  private pauseUntilMs: number | null = null;
  private freezeMode: FreezeMode = null;
  private autoUnfreezeBlockedReason: string | null = null;
  private healthHealthy = true;
  private healthReason: string | null = null;
  private healthUpdatedAtMs: number | null = null;
  private freezeEvents: FreezeEvent[] = [];
  private consecutiveLosses = 0;
  private executionErrorAtMs: number[] = [];
  private marketAbnormalAtMs: number[] = [];

  constructor(config: Partial<CircuitBreakerConfig> = {}, now: TimeProvider = Date.now) {
    this.config = {
      enabled: config.enabled ?? false,
      pauseTtlMs: Math.max(1, config.pauseTtlMs ?? 120_000),
      consecutiveLossThreshold: Math.max(1, config.consecutiveLossThreshold ?? 3),
      executionErrorBurstThreshold: Math.max(1, config.executionErrorBurstThreshold ?? 3),
      executionErrorWindowMs: Math.max(1000, config.executionErrorWindowMs ?? 60_000),
      slippageThreshold: Math.max(0, config.slippageThreshold ?? 0.2),
      spreadThreshold: Math.max(0, config.spreadThreshold ?? 0.5),
      marketAbnormalBurstThreshold: Math.max(1, config.marketAbnormalBurstThreshold ?? 2),
      marketAbnormalWindowMs: Math.max(1000, config.marketAbnormalWindowMs ?? 60_000),
      minLossAbsToCount: Math.max(0, config.minLossAbsToCount ?? 0.0001),
      requireHealthyForAutoUnfreeze: config.requireHealthyForAutoUnfreeze ?? true,
      freezeEventsMax: Math.max(20, config.freezeEventsMax ?? 300),
    };
    this.now = now;
  }

  static fromEnv(now?: TimeProvider): CircuitBreakerService {
    return new CircuitBreakerService(
      {
        enabled: toBool(process.env.BREAKER_ENABLED, false),
        pauseTtlMs: toNumber(process.env.BREAKER_PAUSE_TTL_MS, 120_000),
        consecutiveLossThreshold: toNumber(process.env.BREAKER_CONSECUTIVE_LOSS_THRESHOLD, 3),
        executionErrorBurstThreshold: toNumber(process.env.BREAKER_EXEC_ERROR_BURST_THRESHOLD, 3),
        executionErrorWindowMs: toNumber(process.env.BREAKER_EXEC_ERROR_WINDOW_MS, 60_000),
        slippageThreshold: toNumber(process.env.BREAKER_MAX_SLIPPAGE, 0.2),
        spreadThreshold: toNumber(process.env.BREAKER_MAX_SPREAD, 0.5),
        marketAbnormalBurstThreshold: toNumber(process.env.BREAKER_MARKET_ABNORMAL_BURST_THRESHOLD, 2),
        marketAbnormalWindowMs: toNumber(process.env.BREAKER_MARKET_ABNORMAL_WINDOW_MS, 60_000),
        minLossAbsToCount: toNumber(process.env.BREAKER_MIN_LOSS_ABS_TO_COUNT, 0.0001),
        requireHealthyForAutoUnfreeze: toBool(
          process.env.FREEZE_REQUIRE_HEALTHY_FOR_AUTO_UNFREEZE,
          true,
        ),
        freezeEventsMax: toNumber(process.env.FREEZE_EVENTS_MAX, 300),
      },
      now,
    );
  }

  private pushFreezeEvent(evt: Omit<FreezeEvent, "ts">): void {
    this.freezeEvents.push({
      ...evt,
      ts: new Date(this.now()).toISOString(),
    });
    if (this.freezeEvents.length > this.config.freezeEventsMax) {
      this.freezeEvents.splice(0, this.freezeEvents.length - this.config.freezeEventsMax);
    }
  }

  private prune(nowMs: number): void {
    const execSince = nowMs - this.config.executionErrorWindowMs;
    const marketSince = nowMs - this.config.marketAbnormalWindowMs;
    this.executionErrorAtMs = this.executionErrorAtMs.filter((x) => x >= execSince);
    this.marketAbnormalAtMs = this.marketAbnormalAtMs.filter((x) => x >= marketSince);
  }

  private maybeAutoResume(nowMs: number): void {
    if (this.mode !== "PAUSED" || this.pauseUntilMs == null) return;
    if (nowMs < this.pauseUntilMs) return;
    if (this.freezeMode === "MANUAL") return;
    if (this.config.requireHealthyForAutoUnfreeze && !this.healthHealthy) {
      const reason = this.healthReason || "health_check_not_passed";
      if (this.autoUnfreezeBlockedReason !== reason) {
        this.pushFreezeEvent({
          type: "AUTO_UNFREEZE_BLOCKED",
          mode: this.freezeMode,
          trigger: this.trigger,
          reason,
          expiresAt: this.pauseUntilMs ? new Date(this.pauseUntilMs).toISOString() : null,
        });
      }
      this.autoUnfreezeBlockedReason = reason;
      return;
    }
    this.autoUnfreezeBlockedReason = null;
    this.resume("ttl_expired_and_health_ok");
  }

  private pause(
    trigger: BreakerTriggerType,
    reason: string,
    ttlMs: number | undefined,
    freezeMode: Exclude<FreezeMode, null>,
  ): void {
    if (!this.config.enabled) return;
    const nowMs = this.now();
    this.mode = "PAUSED";
    this.trigger = trigger;
    this.pauseReason = reason;
    this.pausedAtMs = nowMs;
    this.pauseUntilMs = nowMs + Math.max(1, ttlMs ?? this.config.pauseTtlMs);
    this.freezeMode = freezeMode;
    this.autoUnfreezeBlockedReason = null;
    this.pushFreezeEvent({
      type: "FREEZE",
      mode: this.freezeMode,
      trigger: this.trigger,
      reason: this.pauseReason || "freeze",
      expiresAt: this.pauseUntilMs ? new Date(this.pauseUntilMs).toISOString() : null,
    });
  }

  private pauseAuto(trigger: BreakerTriggerType, reason: string, ttlMs?: number): void {
    this.pause(trigger, reason, ttlMs, "AUTO");
  }

  freezeAuto(reason: string, ttlMs?: number): void {
    this.pauseAuto("FREEZE_POLICY", reason || "auto_freeze_policy", ttlMs);
  }

  freezeManual(reason: string, ttlMs?: number): void {
    this.pause("MANUAL_OVERRIDE", reason || "manual_freeze", ttlMs, "MANUAL");
  }

  forcePause(reason: string, ttlMs?: number): void {
    this.freezeManual(reason || "manual_pause", ttlMs);
  }

  resume(reason: string = "manual_resume"): void {
    const prevMode = this.freezeMode;
    const prevTrigger = this.trigger;
    const prevUntil = this.pauseUntilMs;
    this.mode = "RUNNING";
    this.pauseReason = null;
    this.trigger = null;
    this.pausedAtMs = null;
    this.pauseUntilMs = null;
    this.freezeMode = null;
    this.autoUnfreezeBlockedReason = null;
    this.consecutiveLosses = 0;
    this.executionErrorAtMs = [];
    this.marketAbnormalAtMs = [];
    this.pushFreezeEvent({
      type: "UNFREEZE",
      mode: prevMode,
      trigger: prevTrigger,
      reason,
      expiresAt: prevUntil ? new Date(prevUntil).toISOString() : null,
    });
  }

  setHealthStatus(input: { healthy: boolean; reason?: string }): void {
    this.healthHealthy = !!input.healthy;
    this.healthReason = input.reason ? String(input.reason) : null;
    this.healthUpdatedAtMs = this.now();
    this.pushFreezeEvent({
      type: "HEALTH_UPDATED",
      mode: this.freezeMode,
      trigger: this.trigger,
      reason: this.healthReason || (this.healthHealthy ? "healthy" : "unhealthy"),
      expiresAt: this.pauseUntilMs ? new Date(this.pauseUntilMs).toISOString() : null,
    });
  }

  canPlaceOrder(): { allowed: boolean; reason?: string } {
    if (!this.config.enabled) return { allowed: true };
    const nowMs = this.now();
    this.prune(nowMs);
    this.maybeAutoResume(nowMs);
    if (this.mode === "PAUSED") {
      return {
        allowed: false,
        reason: this.pauseReason || "circuit_breaker_paused",
      };
    }
    return { allowed: true };
  }

  recordTradeClosed(pnl: number): void {
    if (!this.config.enabled) return;
    const loss = Number.isFinite(pnl) && pnl < -this.config.minLossAbsToCount;
    this.consecutiveLosses = loss ? this.consecutiveLosses + 1 : 0;
    if (this.consecutiveLosses >= this.config.consecutiveLossThreshold) {
      this.pauseAuto(
        "CONSECUTIVE_LOSS_THRESHOLD",
        `consecutive_loss ${this.consecutiveLosses} >= ${this.config.consecutiveLossThreshold}`,
      );
    }
  }

  recordExecutionResult(success: boolean): void {
    if (!this.config.enabled) return;
    const nowMs = this.now();
    this.prune(nowMs);
    if (success) return;
    this.executionErrorAtMs.push(nowMs);
    if (this.executionErrorAtMs.length >= this.config.executionErrorBurstThreshold) {
      this.pauseAuto(
        "EXECUTION_ERROR_BURST",
        `execution_error_burst ${this.executionErrorAtMs.length} in ${this.config.executionErrorWindowMs}ms`,
      );
    }
  }

  recordMarketQuality(input: { slippage?: number; spread?: number }): void {
    if (!this.config.enabled) return;
    const slippage = Math.abs(Number(input?.slippage));
    const spread = Number(input?.spread);
    const abnormalBySlippage = Number.isFinite(slippage) && slippage >= this.config.slippageThreshold;
    const abnormalBySpread = Number.isFinite(spread) && spread >= this.config.spreadThreshold;
    if (!abnormalBySlippage && !abnormalBySpread) return;

    const nowMs = this.now();
    this.prune(nowMs);
    this.marketAbnormalAtMs.push(nowMs);
    if (this.marketAbnormalAtMs.length >= this.config.marketAbnormalBurstThreshold) {
      const reason = abnormalBySlippage
        ? `slippage_abnormal >= ${this.config.slippageThreshold}`
        : `spread_abnormal >= ${this.config.spreadThreshold}`;
      this.pauseAuto(
        "SPREAD_SLIPPAGE_ABNORMAL",
        `${reason}; burst ${this.marketAbnormalAtMs.length} in ${this.config.marketAbnormalWindowMs}ms`,
      );
    }
  }

  getState(): BreakerState {
    const nowMs = this.now();
    this.prune(nowMs);
    this.maybeAutoResume(nowMs);

    return {
      enabled: this.config.enabled,
      mode: this.mode,
      pauseReason: this.pauseReason,
      trigger: this.trigger,
      pausedAt: this.pausedAtMs ? new Date(this.pausedAtMs).toISOString() : null,
      pauseUntil: this.pauseUntilMs ? new Date(this.pauseUntilMs).toISOString() : null,
      remainingMs:
        this.mode === "PAUSED" && this.pauseUntilMs ? Math.max(0, this.pauseUntilMs - nowMs) : 0,
      freezeMode: this.freezeMode,
      freezeReason: this.pauseReason,
      frozenAt: this.pausedAtMs ? new Date(this.pausedAtMs).toISOString() : null,
      expiresAt: this.pauseUntilMs ? new Date(this.pauseUntilMs).toISOString() : null,
      autoUnfreezeBlockedReason: this.autoUnfreezeBlockedReason,
      health: {
        healthy: this.healthHealthy,
        reason: this.healthReason,
        updatedAt: this.healthUpdatedAtMs ? new Date(this.healthUpdatedAtMs).toISOString() : null,
      },
      metrics: {
        consecutiveLosses: this.consecutiveLosses,
        executionErrorsInWindow: this.executionErrorAtMs.length,
        marketAbnormalInWindow: this.marketAbnormalAtMs.length,
      },
    };
  }

  getFreezeEvents(limit: number = 100): FreezeEvent[] {
    const safeLimit = Math.max(1, Math.min(2000, Math.floor(Number(limit) || 100)));
    return this.freezeEvents.slice(-safeLimit);
  }
}
