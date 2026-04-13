import { BrokerOrder, BrokerService, TradeSide } from "./broker.service";
import { CircuitBreakerService } from "./circuit-breaker.service";
import { MarketService } from "./market.service";

type ReviewMode = "auto" | "manual";
type ExecutionMode = "bridge" | "direct";

export type AgentVotes = {
  buy: number;
  sell: number;
  hold: number;
};

export type PlaceManagedOrderInput = {
  symbol: "XAUUSD";
  type: TradeSide;
  lot: number;
  sl?: number;
  tp?: number;
  confidence: number;
  reason?: string;
  runId?: string;
  strategyId?: string;
  votes?: Partial<AgentVotes>;
};

export type ManagedOrderStatus =
  | "PENDING"
  | "APPROVED"
  | "SENT"
  | "FILLED"
  | "CLOSED"
  | "REJECTED"
  | "CANCELLED";

export type ManagedOrderEvent = {
  at: string;
  from: ManagedOrderStatus | "NEW";
  to: ManagedOrderStatus;
  reason: string;
};

export type ManagedOrder = {
  id: string;
  runId?: string;
  strategyId?: string;
  symbol: "XAUUSD";
  type: TradeSide;
  lot: number;
  entryPrice: number;
  sl?: number;
  tp?: number;
  confidence: number;
  reason: string;
  status: ManagedOrderStatus;
  openedAt: string;
  updatedAt: string;
  closedAt?: string;
  closePrice?: number;
  closeReason?: string;
  review: {
    mode: ReviewMode;
    required: boolean;
    approved: boolean;
    reason: string;
  };
  brokerOrder?: BrokerOrder;
  commandId?: string;
  events: ManagedOrderEvent[];
  unrealizedPnl?: number;
  realizedPnl?: number;
  votes?: Partial<AgentVotes>;
  initialLot?: number;
  trailingStopActivated?: boolean;
  partialCloseDone?: boolean;
  partialClosedLot?: number;
};

export type OrderMonitorSnapshot = {
  currentPrice: number;
  openOrders: ManagedOrder[];
  breaker?: any;
  summary: {
    totalOrders: number;
    openOrders: number;
    closedOrders: number;
    cancelledOrders: number;
    rejectedOrders: number;
    wins: number;
    losses: number;
    winRate: number;
    realizedPnl: number;
    unrealizedPnl: number;
    totalPnl: number;
    exposureLots: number;
    buyOpenOrders: number;
    sellOpenOrders: number;
    avgWin: number;
    avgLoss: number;
    profitFactor: number;
    maxDrawdown: number;
    equityPeak: number;
  };
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function asNumber(input: unknown): number | undefined {
  const value = Number(input);
  return Number.isFinite(value) ? value : undefined;
}

function positiveOrZero(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, value);
}

function normalizeVotes(input?: Partial<AgentVotes>): AgentVotes {
  return {
    buy: positiveOrZero(Number(input?.buy || 0)),
    sell: positiveOrZero(Number(input?.sell || 0)),
    hold: positiveOrZero(Number(input?.hold || 0)),
  };
}

export class OrderManagerService {
  private readonly minConfidence = Number(process.env.ORDER_MIN_CONFIDENCE || 0.8);
  private readonly reviewMode = this.parseReviewMode(process.env.ORDER_REVIEW_MODE || "auto");
  private readonly executionMode = this.parseExecutionMode(process.env.ORDER_EXECUTION_MODE || "bridge");
  private readonly contractSize = Number(process.env.ORDER_CONTRACT_SIZE || 100);

  private readonly riskDailyMaxLoss = Number(process.env.RISK_DAILY_MAX_LOSS || 0);
  private readonly riskMaxOpenPositions = Number(process.env.RISK_MAX_OPEN_POSITIONS || 0);
  private readonly riskDuplicateWindowMs = Math.max(0, Number(process.env.RISK_DUPLICATE_WINDOW_SEC || 10) * 1000);

  private readonly multiAgentVotingEnabled = String(process.env.ORDER_MULTI_AGENT_VOTING_ENABLED || "false") === "true";
  private readonly multiAgentMinVotes = Math.max(1, Number(process.env.ORDER_MULTI_AGENT_MIN_VOTES || 2));

  private readonly trailingTriggerPrice = Math.max(0, Number(process.env.ORDER_TRAILING_TRIGGER_PRICE || 1.5));
  private readonly partialCloseTriggerPrice = Math.max(0, Number(process.env.ORDER_PARTIAL_CLOSE_TRIGGER_PRICE || 1.0));
  private readonly partialCloseRatio = Math.max(0, Math.min(1, Number(process.env.ORDER_PARTIAL_CLOSE_RATIO || 0.5)));

  private equityPeak = 0;
  private maxDrawdown = 0;

  private readonly orders: Map<string, ManagedOrder> = new Map();

  constructor(
    private readonly broker: BrokerService,
    private readonly market: MarketService,
    private readonly breaker: CircuitBreakerService = CircuitBreakerService.fromEnv(),
  ) {}

  private parseReviewMode(mode: string): ReviewMode {
    const normalized = (mode || "").toLowerCase().trim();
    if (normalized === "manual" || normalized === "human") return "manual";
    return "auto";
  }

  private parseExecutionMode(mode: string): ExecutionMode {
    const normalized = (mode || "").toLowerCase().trim();
    return normalized === "direct" ? "direct" : "bridge";
  }

  private appendEvent(order: ManagedOrder, reason: string) {
    const at = new Date().toISOString();
    order.updatedAt = at;
    order.events.push({
      at,
      from: order.status,
      to: order.status,
      reason,
    });
  }

  private transition(order: ManagedOrder, to: ManagedOrderStatus, reason: string) {
    const from = order.status;
    order.status = to;
    order.updatedAt = new Date().toISOString();
    order.events.push({
      at: order.updatedAt,
      from,
      to,
      reason,
    });
    if (to === "CLOSED" || to === "REJECTED" || to === "CANCELLED") {
      order.closedAt = order.updatedAt;
    }
  }

  private createOrder(input: PlaceManagedOrderInput): ManagedOrder {
    const now = new Date().toISOString();
    const votes = normalizeVotes(input.votes);
    return {
      id: `mo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      runId: input.runId,
      strategyId: input.strategyId || "default",
      symbol: input.symbol,
      type: input.type,
      lot: Number(input.lot || 0),
      initialLot: Number(input.lot || 0),
      entryPrice: 0,
      sl: input.sl,
      tp: input.tp,
      confidence: clamp01(input.confidence),
      reason: input.reason || "managed-order",
      status: "PENDING",
      openedAt: now,
      updatedAt: now,
      votes,
      trailingStopActivated: false,
      partialCloseDone: false,
      partialClosedLot: 0,
      review: {
        mode: this.reviewMode,
        required: this.reviewMode === "manual",
        approved: this.reviewMode !== "manual",
        reason: this.reviewMode === "manual" ? "awaiting manual approval" : "auto mode",
      },
      events: [
        {
          at: now,
          from: "NEW",
          to: "PENDING",
          reason: "order created",
        },
      ],
      unrealizedPnl: 0,
      realizedPnl: 0,
    };
  }

  private isActiveOrderStatus(status: ManagedOrderStatus): boolean {
    return status === "PENDING" || status === "APPROVED" || status === "SENT" || status === "FILLED";
  }

  private getStartOfUtcDayMs(tsMs: number): number {
    const day = new Date(tsMs);
    day.setUTCHours(0, 0, 0, 0);
    return day.getTime();
  }

  private getDailyRealizedLoss(referenceMs: number): number {
    const startOfDay = this.getStartOfUtcDayMs(referenceMs);
    let totalLossAbs = 0;

    for (const order of this.orders.values()) {
      if (order.status !== "CLOSED") continue;
      const pnl = Number(order.realizedPnl || 0);
      if (!(pnl < 0)) continue;
      const closedAtMs = Date.parse(order.closedAt || order.updatedAt || order.openedAt);
      if (!Number.isFinite(closedAtMs) || closedAtMs < startOfDay) continue;
      totalLossAbs += Math.abs(pnl);
    }

    return Number(totalLossAbs.toFixed(4));
  }

  private getActiveOrdersCount(exceptOrderId?: string): number {
    let count = 0;
    for (const order of this.orders.values()) {
      if (exceptOrderId && order.id === exceptOrderId) continue;
      if (this.isActiveOrderStatus(order.status)) count += 1;
    }
    return count;
  }

  private isDuplicateSignal(order: ManagedOrder, referenceMs: number): boolean {
    if (this.riskDuplicateWindowMs <= 0) return false;

    for (const existing of this.orders.values()) {
      if (existing.id === order.id) continue;
      if (!this.isActiveOrderStatus(existing.status)) continue;
      if (existing.symbol !== order.symbol || existing.type !== order.type) continue;

      const existingMs = Date.parse(existing.openedAt);
      if (!Number.isFinite(existingMs)) continue;

      if (Math.abs(referenceMs - existingMs) <= this.riskDuplicateWindowMs) {
        return true;
      }
    }

    return false;
  }

  private evaluateMultiAgentVotes(order: ManagedOrder): string | null {
    if (!this.multiAgentVotingEnabled) return null;
    const votes = normalizeVotes(order.votes);
    const required = this.multiAgentMinVotes;
    if (order.type === "BUY" && votes.buy < required) {
      return `risk_block: vote_gate buy_votes ${votes.buy} < ${required}`;
    }
    if (order.type === "SELL" && votes.sell < required) {
      return `risk_block: vote_gate sell_votes ${votes.sell} < ${required}`;
    }
    return null;
  }

  private evaluateRisk(order: ManagedOrder): string | null {
    const breakerState = this.breaker.canPlaceOrder();
    if (!breakerState.allowed) {
      return `risk_block: circuit_breaker ${breakerState.reason || "paused"}`;
    }

    const nowMs = Date.now();

    const voteBlock = this.evaluateMultiAgentVotes(order);
    if (voteBlock) return voteBlock;

    if (this.riskDailyMaxLoss > 0) {
      const dailyLoss = this.getDailyRealizedLoss(nowMs);
      if (dailyLoss >= this.riskDailyMaxLoss) {
        return `risk_block: daily_loss ${dailyLoss.toFixed(4)} >= ${this.riskDailyMaxLoss.toFixed(4)}`;
      }
    }

    if (this.riskMaxOpenPositions > 0) {
      const activeCount = this.getActiveOrdersCount(order.id);
      if (activeCount >= this.riskMaxOpenPositions) {
        return `risk_block: open_positions ${activeCount} >= ${this.riskMaxOpenPositions}`;
      }
    }

    if (this.isDuplicateSignal(order, nowMs)) {
      return `risk_block: duplicate_signal within ${Math.round(this.riskDuplicateWindowMs / 1000)}s window`;
    }

    return null;
  }

  private async getCurrentPrice(): Promise<number> {
    const snapshot = await this.market.getGoldSnapshot();
    return Number(snapshot?.price);
  }

  private computePnl(order: ManagedOrder, currentPrice: number): number {
    const pointMove = order.type === "BUY" ? currentPrice - order.entryPrice : order.entryPrice - currentPrice;
    return Number((pointMove * order.lot * this.contractSize).toFixed(4));
  }

  private calcMoveInFavor(order: ManagedOrder, currentPrice: number): number {
    return order.type === "BUY" ? currentPrice - order.entryPrice : order.entryPrice - currentPrice;
  }

  private maybeApplyPartialClose(order: ManagedOrder, currentPrice: number): void {
    if (order.status !== "FILLED") return;
    if (order.partialCloseDone) return;
    if (this.partialCloseRatio <= 0 || this.partialCloseTriggerPrice <= 0) return;

    const favorableMove = this.calcMoveInFavor(order, currentPrice);
    if (favorableMove < this.partialCloseTriggerPrice) return;

    const closeLot = Number((order.lot * this.partialCloseRatio).toFixed(4));
    if (!(closeLot > 0) || closeLot >= order.lot) return;

    const realizedDelta = Number((favorableMove * closeLot * this.contractSize).toFixed(4));
    order.realizedPnl = Number(((order.realizedPnl || 0) + realizedDelta).toFixed(4));
    order.lot = Number((order.lot - closeLot).toFixed(4));
    order.partialCloseDone = true;
    order.partialClosedLot = Number(((order.partialClosedLot || 0) + closeLot).toFixed(4));
    this.appendEvent(order, `partial_close: lot ${closeLot} at move ${favorableMove.toFixed(4)}`);
  }

  private maybeApplyTrailingStop(order: ManagedOrder, currentPrice: number): void {
    if (order.status !== "FILLED") return;
    if (order.trailingStopActivated) return;
    if (this.trailingTriggerPrice <= 0) return;

    const favorableMove = this.calcMoveInFavor(order, currentPrice);
    if (favorableMove < this.trailingTriggerPrice) return;

    order.sl = order.entryPrice;
    order.trailingStopActivated = true;
    this.appendEvent(order, `trailing_stop: move_sl_to_entry ${order.entryPrice}`);
  }

  private async submitDirect(order: ManagedOrder): Promise<ManagedOrder> {
    const entryPrice = await this.getCurrentPrice();
    order.entryPrice = entryPrice;
    this.transition(order, "SENT", "sent to direct broker adapter");
    const brokerOrder = await this.broker.placeOrder({
      symbol: order.symbol,
      side: order.type,
      size: order.lot,
      reason: order.reason,
    });
    order.brokerOrder = brokerOrder;
    this.transition(order, "FILLED", "broker filled order");
    this.breaker.recordExecutionResult(true);
    return order;
  }

  private setRejected(order: ManagedOrder, reason: string): ManagedOrder {
    order.review.approved = false;
    order.review.reason = reason;
    order.closeReason = reason;
    order.realizedPnl = 0;
    order.unrealizedPnl = 0;
    this.transition(order, "REJECTED", reason);
    return order;
  }

  async placeOrder(input: PlaceManagedOrderInput): Promise<ManagedOrder> {
    const confidence = clamp01(input.confidence);
    const lot = Number(input.lot || 0);
    const order = this.createOrder(input);
    this.orders.set(order.id, order);

    if (confidence < this.minConfidence) {
      return this.setRejected(order, `confidence ${confidence.toFixed(3)} < ${this.minConfidence.toFixed(3)}`);
    }
    if (!(lot > 0)) {
      throw new Error("lot must be > 0");
    }

    const riskBlockReason = this.evaluateRisk(order);
    if (riskBlockReason) {
      return this.setRejected(order, riskBlockReason);
    }

    if (this.reviewMode === "manual") {
      return order;
    }

    this.transition(order, "APPROVED", "auto review approved");
    if (this.executionMode === "direct") {
      return this.submitDirect(order);
    }
    return order;
  }

  async approveOrder(orderId: string): Promise<ManagedOrder> {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`order not found: ${orderId}`);
    if (order.status !== "PENDING") throw new Error(`cannot approve order with status ${order.status}`);

    const riskBlockReason = this.evaluateRisk(order);
    if (riskBlockReason) {
      return this.setRejected(order, riskBlockReason);
    }

    order.review.approved = true;
    order.review.reason = "approved manually";
    this.transition(order, "APPROVED", "manual approval");
    if (this.executionMode === "direct") {
      return this.submitDirect(order);
    }
    return order;
  }

  rejectOrder(orderId: string, reason: string = "rejected manually"): ManagedOrder {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`order not found: ${orderId}`);
    if (order.status !== "PENDING" && order.status !== "APPROVED")
      throw new Error(`cannot reject order with status ${order.status}`);
    return this.setRejected(order, reason);
  }

  markSent(orderId: string, commandId: string): ManagedOrder {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`order not found: ${orderId}`);
    if (order.status !== "APPROVED") throw new Error(`cannot mark sent from status ${order.status}`);
    order.commandId = commandId;
    this.transition(order, "SENT", "queued to MT5 bridge");
    return order;
  }

  markFilled(
    orderId: string,
    input?: {
      fillPrice?: number;
      brokerOrderId?: string;
      expectedPrice?: number;
      executedPrice?: number;
      spread?: number;
      slippage?: number;
    },
  ): ManagedOrder {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`order not found: ${orderId}`);
    if (order.status !== "SENT" && order.status !== "APPROVED")
      throw new Error(`cannot mark filled from status ${order.status}`);
    if (asNumber(input?.fillPrice) !== undefined) {
      order.entryPrice = Number(input?.fillPrice);
    }
    order.brokerOrder = {
      id: input?.brokerOrderId || order.commandId || `bridge_${Date.now()}`,
      symbol: order.symbol,
      side: order.type,
      size: order.lot,
      status: "FILLED",
      executedAt: new Date().toISOString(),
    };
    this.transition(order, "FILLED", "fill confirmed by bridge");

    const expectedPrice = asNumber(input?.expectedPrice);
    const executedPrice = asNumber(input?.executedPrice) ?? asNumber(input?.fillPrice);
    const slippage =
      asNumber(input?.slippage) ??
      (expectedPrice !== undefined && executedPrice !== undefined
        ? Math.abs(executedPrice - expectedPrice)
        : undefined);
    this.breaker.recordExecutionResult(true);
    this.breaker.recordMarketQuality({
      slippage,
      spread: asNumber(input?.spread),
    });

    return order;
  }

  markExecutionFailed(orderId: string, reason: string = "execution failed"): ManagedOrder {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`order not found: ${orderId}`);
    if (order.status !== "SENT" && order.status !== "APPROVED")
      throw new Error(`cannot mark execution failed from status ${order.status}`);
    const out = this.setRejected(order, reason);
    this.breaker.recordExecutionResult(false);
    return out;
  }

  cancelOrder(orderId: string, reason: string = "cancelled by user"): ManagedOrder {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`order not found: ${orderId}`);
    if (order.status !== "PENDING" && order.status !== "APPROVED" && order.status !== "SENT")
      throw new Error(`cannot cancel order with status ${order.status}`);

    order.closeReason = reason;
    order.closePrice = order.entryPrice || 0;
    order.realizedPnl = Number(order.realizedPnl || 0);
    order.unrealizedPnl = 0;
    this.transition(order, "CANCELLED", reason);
    return order;
  }

  closeOrder(orderId: string, closePrice?: number, reason: string = "closed by user"): ManagedOrder {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`order not found: ${orderId}`);
    if (order.status !== "FILLED") throw new Error(`cannot close order with status ${order.status}`);

    const price = asNumber(closePrice) ?? order.entryPrice;
    const pnl = this.computePnl(order, price);
    order.closePrice = price;
    order.closeReason = reason;
    order.realizedPnl = Number(((order.realizedPnl || 0) + pnl).toFixed(4));
    order.unrealizedPnl = 0;
    this.transition(order, "CLOSED", reason);
    this.breaker.recordTradeClosed(pnl);
    return order;
  }

  takeProfit(orderId: string, closePrice?: number): ManagedOrder {
    return this.closeOrder(orderId, closePrice, "take-profit");
  }

  stopLoss(orderId: string, closePrice?: number): ManagedOrder {
    return this.closeOrder(orderId, closePrice, "stop-loss");
  }

  updateStops(orderId: string, input: { sl?: number; tp?: number }): ManagedOrder {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`order not found: ${orderId}`);
    if (order.status === "CLOSED" || order.status === "REJECTED" || order.status === "CANCELLED")
      throw new Error(`cannot update order with status ${order.status}`);

    if (asNumber(input.sl) !== undefined) order.sl = asNumber(input.sl);
    if (asNumber(input.tp) !== undefined) order.tp = asNumber(input.tp);
    order.updatedAt = new Date().toISOString();
    return order;
  }

  private closeByPriceTrigger(order: ManagedOrder, currentPrice: number): void {
    if (order.status !== "FILLED") return;
    const sl = asNumber(order.sl);
    const tp = asNumber(order.tp);

    if (order.type === "BUY") {
      if (tp !== undefined && currentPrice >= tp) {
        this.takeProfit(order.id, currentPrice);
        return;
      }
      if (sl !== undefined && currentPrice <= sl) {
        this.stopLoss(order.id, currentPrice);
      }
      return;
    }

    if (tp !== undefined && currentPrice <= tp) {
      this.takeProfit(order.id, currentPrice);
      return;
    }
    if (sl !== undefined && currentPrice >= sl) {
      this.stopLoss(order.id, currentPrice);
    }
  }

  async monitor(): Promise<OrderMonitorSnapshot> {
    const currentPrice = await this.getCurrentPrice();
    const all = Array.from(this.orders.values());

    for (const order of all) {
      if (order.status !== "FILLED") continue;
      this.maybeApplyPartialClose(order, currentPrice);
      this.maybeApplyTrailingStop(order, currentPrice);
      this.closeByPriceTrigger(order, currentPrice);
    }

    const refreshed = Array.from(this.orders.values());
    const openOrders = refreshed.filter((x) => x.status === "FILLED");
    for (const order of openOrders) {
      order.unrealizedPnl = this.computePnl(order, currentPrice);
    }

    const closedOrders = refreshed.filter((x) => x.status === "CLOSED");
    const wins = closedOrders.filter((x) => (x.realizedPnl || 0) > 0).length;
    const losses = closedOrders.filter((x) => (x.realizedPnl || 0) < 0).length;
    const realizedPnl = closedOrders.reduce((sum, x) => sum + (x.realizedPnl || 0), 0);
    const unrealizedPnl = openOrders.reduce((sum, x) => sum + (x.unrealizedPnl || 0), 0);
    const totalClosed = closedOrders.length;

    const grossProfit = closedOrders.reduce((sum, x) => sum + Math.max(0, x.realizedPnl || 0), 0);
    const grossLossAbs = closedOrders.reduce((sum, x) => sum + Math.max(0, -(x.realizedPnl || 0)), 0);
    const totalPnl = realizedPnl + unrealizedPnl;

    if (totalPnl > this.equityPeak) this.equityPeak = totalPnl;
    const drawdown = Math.max(0, this.equityPeak - totalPnl);
    if (drawdown > this.maxDrawdown) this.maxDrawdown = drawdown;

    const avgWin = wins > 0 ? grossProfit / wins : 0;
    const avgLoss = losses > 0 ? grossLossAbs / losses : 0;

    return {
      currentPrice,
      openOrders,
      breaker: this.breaker.getState(),
      summary: {
        totalOrders: refreshed.length,
        openOrders: openOrders.length,
        closedOrders: totalClosed,
        cancelledOrders: refreshed.filter((x) => x.status === "CANCELLED").length,
        rejectedOrders: refreshed.filter((x) => x.status === "REJECTED").length,
        wins,
        losses,
        winRate: totalClosed > 0 ? Number((wins / totalClosed).toFixed(4)) : 0,
        realizedPnl: Number(realizedPnl.toFixed(4)),
        unrealizedPnl: Number(unrealizedPnl.toFixed(4)),
        totalPnl: Number(totalPnl.toFixed(4)),
        exposureLots: Number(openOrders.reduce((sum, x) => sum + x.lot, 0).toFixed(4)),
        buyOpenOrders: openOrders.filter((x) => x.type === "BUY").length,
        sellOpenOrders: openOrders.filter((x) => x.type === "SELL").length,
        avgWin: Number(avgWin.toFixed(4)),
        avgLoss: Number(avgLoss.toFixed(4)),
        profitFactor: grossLossAbs > 0 ? Number((grossProfit / grossLossAbs).toFixed(4)) : Number(grossProfit.toFixed(4)),
        maxDrawdown: Number(this.maxDrawdown.toFixed(4)),
        equityPeak: Number(this.equityPeak.toFixed(4)),
      },
    };
  }

  listOrders(status?: ManagedOrderStatus | "ALL"): ManagedOrder[] {
    const all = Array.from(this.orders.values());
    if (!status || status === "ALL") return all;
    return all.filter((x) => x.status === status);
  }

  getOrder(orderId: string): ManagedOrder | undefined {
    return this.orders.get(orderId);
  }

  getCircuitBreakerState(): any {
    return this.breaker.getState();
  }

  getCircuitBreakerEvents(limit?: number): any[] {
    return this.breaker.getFreezeEvents(limit);
  }

  pauseNewOrders(
    ttlMs?: number,
    reason: string = "manual_pause",
    mode: "manual" | "auto" = "manual",
  ): any {
    if (mode === "auto") {
      this.breaker.freezeAuto(reason || "auto_freeze_policy", ttlMs);
    } else {
      this.breaker.freezeManual(reason || "manual_pause", ttlMs);
    }
    return this.breaker.getState();
  }

  resumeNewOrders(reason: string = "manual_resume"): any {
    this.breaker.resume(reason);
    return this.breaker.getState();
  }

  updateReliabilityHealth(healthy: boolean, reason?: string): any {
    this.breaker.setHealthStatus({ healthy, reason });
    return this.breaker.getState();
  }
}
