import { grokAgent } from "../agents/grok.agent";
import { analysisAgentV2 } from "../agents/analysis.agent.v2";
import { riskAgent } from "../agents/risk.agent";
import { tradingAgent } from "../agents/trading.agent";
import {
  AppError,
  ErrorCode,
  toTaxonomyErrorPayload,
} from "../errors/error-taxonomy";
import type { FreshnessGuardResult } from "../services/data-freshness-guard.service";

type FlowContext = {
  services: {
    grok: { ask(prompt: string): Promise<string> };
    market: {
      getGoldSnapshot(): Promise<any>;
      getIntradayHistoryFromBrokers(symbol?: "XAUUSD"): Promise<any>;
    };
    broker: { placeOrder(input: any): Promise<any> };
    correlation?: {
      getSnapshot(timeframe?: "M1" | "M15" | "H1"): Promise<{
        timeframe: "M1" | "M15" | "H1";
        correlations: Array<{
          asset: "XAUUSD" | "DXY" | "SP500" | "US10Y" | "USDJPY";
          value: number;
        }>;
        timestamp: number;
      }>;
    };
    aggregation?: {
      evaluate(input: {
        runId: string;
        symbol: "XAUUSD";
        market?: {
          trend: "up" | "down" | "sideway";
          signalStrength: number;
          timestamp?: string;
        };
        grokSignal?: any;
        grok?: any;
        correlation?: any;
      }): any;
    };
    freshnessGuard?: {
      evaluate(input: {
        marketTimestamp?: string;
        grokPublishedAt?: string;
        grokStaleAfter?: string;
        correlationTimestamp?: number | string;
      }): FreshnessGuardResult;
    };
    guardrail?: {
      evaluate(input: {
        symbol: "XAUUSD";
        side: "BUY" | "SELL";
        requestedSize: number;
        confidence: number;
        strategyId?: string;
        expectedEntryPrice?: number;
        currentMarketPrice?: number;
      }): {
        allowed: boolean;
        adjustedSize: number;
        reasons: string[];
      };
      commit(fill: {
        symbol: "XAUUSD";
        side: "BUY" | "SELL";
        strategyId?: string;
        size: number;
        entryPrice?: number;
        stopLoss?: number;
        takeProfit?: number;
        executedAt?: string | Date;
      }): void;
      updateTrailingStops?(input: { symbol: "XAUUSD"; currentPrice: number }): Array<{
        key: string;
        strategyId: string;
        movedToBreakEven: boolean;
        stopLoss?: number;
        reason: string;
      }>;
      closePosition?(symbol: "XAUUSD", strategyId?: string): void;
      snapshot?(): any;
    };
    humanReview?: {
      review(input: {
        runId: string;
        symbol: string;
        action: "BUY" | "SELL" | "HOLD";
        confidence: number;
        reason: string;
        riskLevel?: "LOW" | "MEDIUM" | "HIGH";
        forceRequired?: boolean;
        forceReason?: string;
      }): Promise<{ required: boolean; approved: boolean; reason: string }>;
    };
    orderManager?: {
      placeOrder(input: {
        symbol: "XAUUSD";
        type: "BUY" | "SELL";
        lot: number;
        sl?: number;
        tp?: number;
        confidence: number;
        reason?: string;
        runId?: string;
        strategyId?: string;
      }): Promise<any>;
    };
    analysisModel?: {
      advise(input: {
        symbol: string;
        grok: any;
        market: any;
        forecast15m: any;
        signal: any;
      }): Promise<{
        action?: "BUY" | "SELL" | "HOLD";
        confidence?: number;
        reasonAppend?: string;
        source: "mock" | "openai" | "deepseek";
      }>;
    };
    tradeModel?: {
      decideTrade(input: {
        signal: any;
        market: any;
        symbol: string;
      }): Promise<{
        action: "BUY" | "SELL" | "HOLD";
        confidence: number;
        reason: string;
        source: "mock" | "gemini" | "openai" | "deepseek";
      }>;
    };
    gemini?: {
      decideTrade(input: {
        signal: any;
        market: any;
        symbol: string;
      }): Promise<{ action: "BUY" | "SELL" | "HOLD"; confidence: number; reason: string }>;
    };
    observability?: {
      createRunId(): string;
      log(event: string, payload: Record<string, any>, level?: "info" | "warn" | "error"): void;
      info?(event: string, payload: Record<string, any>): void;
      warn?(event: string, payload: Record<string, any>): void;
      error?(event: string, payload: Record<string, any>): void;
      startStage(
        runId: string,
        stage: string,
      ): () => { stage: string; startMs: number; endMs: number; durationMs: number };
    };
  };
};

async function runAgent(agent: any, ctx: any) {
  if (typeof agent?.run === "function") return agent.run(ctx);
  if (typeof agent?.execute === "function") return agent.execute(ctx);
  if (typeof agent === "function") return agent(ctx);
  throw new AppError(
    ErrorCode.SYSTEM_UNSUPPORTED_AGENT_INTERFACE,
    `Unsupported agent interface: ${agent?.name || "unknown"}`,
  );
}

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new AppError(
      ErrorCode.MODEL_SCHEMA_VALIDATION_FAILED,
      `Schema validation failed: ${message}`,
    );
  }
}

function validateGrokOut(out: any) {
  assert(!!out && typeof out === "object", "grok output must be object");
  assert(!!out.grok && typeof out.grok === "object", "grok output.grok missing");
  assert(
    out.grok.trend === "up" || out.grok.trend === "down" || out.grok.trend === "sideway",
    "grok.trend invalid",
  );
  assert(typeof out.grok.confidence === "number", "grok.confidence must be number");
  assert(typeof out.grok.reason === "string", "grok.reason must be string");
}

function validateAnalysisOut(out: any) {
  assert(!!out?.analysis, "analysis output.analysis missing");
  assert(typeof out.analysis.market?.price === "number", "analysis.market.price missing");
  assert(
    out.analysis.signal?.action === "BUY" ||
      out.analysis.signal?.action === "SELL" ||
      out.analysis.signal?.action === "HOLD",
    "analysis.signal.action invalid",
  );
  assert(typeof out.analysis.signal?.confidence === "number", "analysis.signal.confidence missing");
  assert(typeof out.analysis.forecast15m?.expectedPrice === "number", "analysis.forecast15m missing");
}

function validateRiskOut(out: any) {
  assert(!!out?.risk, "risk output.risk missing");
  assert(typeof out.risk.blocked === "boolean", "risk.blocked must be boolean");
  assert(
    out.risk.level === "LOW" || out.risk.level === "MEDIUM" || out.risk.level === "HIGH",
    "risk.level invalid",
  );
  assert(Array.isArray(out.risk.reasons), "risk.reasons must be array");
  assert(typeof out.risk.maxSizeMultiplier === "number", "risk.maxSizeMultiplier must be number");
}

function validateTradingOut(out: any) {
  assert(!!out?.trading, "trading output.trading missing");
  assert(typeof out.trading.executed === "boolean", "trading.executed must be boolean");
  assert(typeof out.trading.reason === "string" || !!out.trading.order, "trading reason/order missing");
}

export const goldFlow = {
  name: "gold-flow",

  async run(input: Record<string, any> = {}, ctx: FlowContext) {
    const symbol = String(input?.symbol || "XAUUSD") as "XAUUSD";
    const runId = ctx.services?.observability?.createRunId?.() || `run_${Date.now()}`;
    const state: Record<string, any> = {
      ...input,
      meta: { runId, stageTimings: [] as any[] },
    };

    const ensureMeta = () => {
      if (!state.meta || typeof state.meta !== "object") {
        state.meta = { runId, stageTimings: [] };
      }
      if (!Array.isArray(state.meta.stageTimings)) {
        state.meta.stageTimings = [];
      }
      if (!state.meta.runId) {
        state.meta.runId = runId;
      }
    };

    const pushStageTiming = (endStage?: () => any) => {
      if (!endStage) return;
      ensureMeta();
      state.meta.stageTimings.push(endStage());
    };

    const mergeAgentOut = (out: any) => {
      if (!out || typeof out !== "object") return;
      const outMeta = out.meta;
      const { meta: _ignore, ...rest } = out;
      Object.assign(state, rest);
      if (outMeta && typeof outMeta === "object") {
        ensureMeta();
        const stageTimings = state.meta.stageTimings;
        state.meta = {
          ...state.meta,
          ...outMeta,
          runId: state.meta.runId || runId,
          stageTimings: Array.isArray(stageTimings) ? stageTimings : [],
        };
      }
    };

    const logInfo = (event: string, payload: Record<string, any>) => {
      if (ctx.services?.observability?.info) {
        ctx.services.observability.info(event, payload);
      } else {
        ctx.services?.observability?.log?.(event, payload, "info");
      }
    };

    const logError = (event: string, payload: Record<string, any>) => {
      if (ctx.services?.observability?.error) {
        ctx.services.observability.error(event, payload);
      } else {
        ctx.services?.observability?.log?.(event, payload, "error");
      }
    };

    const logWarn = (event: string, payload: Record<string, any>) => {
      if (ctx.services?.observability?.warn) {
        ctx.services.observability.warn(event, payload);
      } else {
        ctx.services?.observability?.log?.(event, payload, "warn");
      }
    };

    logInfo("flow_start", {
      runId,
      stage: "flow",
      symbol,
      flow: "gold-flow",
      actionTaken: "start_run",
      latencyMs: null,
    });

    try {
      const endGrok = ctx.services?.observability?.startStage?.(runId, "grok");
      const grokOut = await runAgent(grokAgent, { ...ctx, state });
      pushStageTiming(endGrok);
      validateGrokOut(grokOut);
      mergeAgentOut(grokOut);

      const endAggregation = ctx.services?.observability?.startStage?.(runId, "aggregation");
      try {
        if (ctx.services?.aggregation) {
          const marketSnapshot = await ctx.services.market.getGoldSnapshot();
          const correlationSnapshot = ctx.services?.correlation
            ? await ctx.services.correlation.getSnapshot("M15")
            : undefined;

          const freshness = ctx.services?.freshnessGuard?.evaluate({
            marketTimestamp: marketSnapshot?.timestamp,
            grokPublishedAt: state?.grokSignal?.publishedAt,
            grokStaleAfter: state?.grokSignal?.lifecycle?.staleAfter,
            correlationTimestamp: correlationSnapshot?.timestamp,
          });

          if (freshness) {
            state.freshnessGuard = freshness;

            if (freshness.hasStale) {
              logWarn("data_freshness_stale", {
                runId,
                stage: "aggregation",
                symbol,
                errorCode: ErrorCode.DATA_FEED_STALE,
                severity: "high",
                actionTaken: freshness.blockNewOrders
                  ? "block_new_orders_and_degrade_confidence"
                  : "degrade_confidence",
                staleFeeds: freshness.staleFeeds,
                degradeConfidenceFactor: freshness.degradeConfidenceFactor,
                blockNewOrders: freshness.blockNewOrders,
                latencyMs: null,
              });
            }
          }

          const change = Number(marketSnapshot?.change24hPct || 0);
          const trend = change > 0.05 ? "up" : change < -0.05 ? "down" : "sideway";
          const signalStrength = Math.min(1, Math.abs(change) / 2);

          const aggregationOut = ctx.services.aggregation.evaluate({
            runId,
            symbol: "XAUUSD",
            market: freshness?.feeds?.market?.stale
              ? undefined
              : {
                  trend,
                  signalStrength,
                  timestamp: marketSnapshot?.timestamp,
                },
            grokSignal: freshness?.feeds?.grok?.stale ? undefined : state?.grokSignal,
            grok: freshness?.feeds?.grok?.stale ? undefined : state?.grok,
            correlation: freshness?.feeds?.correlation?.stale ? undefined : correlationSnapshot,
          });

          mergeAgentOut({ aggregation: aggregationOut });
        }
      } catch (error: any) {
        logWarn("aggregation_stage_failed", {
          runId,
          stage: "aggregation",
          symbol,
          errorCode: "SYSTEM_UNKNOWN",
          actionTaken: "skip_aggregation",
          message: error?.message || "unknown aggregation error",
          latencyMs: null,
        });
      }
      pushStageTiming(endAggregation);

      const endAnalysis = ctx.services?.observability?.startStage?.(runId, "analysis");
      const analysisOut = await runAgent(analysisAgentV2, { ...ctx, state });
      pushStageTiming(endAnalysis);
      validateAnalysisOut(analysisOut);
      mergeAgentOut(analysisOut);

      const endRisk = ctx.services?.observability?.startStage?.(runId, "risk");
      const riskOut = await runAgent(riskAgent, { ...ctx, state });
      pushStageTiming(endRisk);
      validateRiskOut(riskOut);
      mergeAgentOut(riskOut);

      const endTrading = ctx.services?.observability?.startStage?.(runId, "trading");
      const tradingOut = await runAgent(tradingAgent, { ...ctx, state });
      pushStageTiming(endTrading);
      validateTradingOut(tradingOut);
      mergeAgentOut(tradingOut);

      ensureMeta();
      logInfo("flow_end", {
        runId,
        stage: "flow",
        symbol,
        flow: "gold-flow",
        executed: !!state?.trading?.executed,
        stageTimings: state.meta.stageTimings,
        actionTaken: "finish_run",
        latencyMs: null,
      });

      return {
        ok: true,
        stage: "completed",
        state,
      };
    } catch (error: any) {
      ensureMeta();
      const taxonomy = toTaxonomyErrorPayload(error);
      logError("flow_error", {
        runId,
        stage: "flow",
        symbol,
        flow: "gold-flow",
        errorCode: taxonomy.errorCode,
        severity: taxonomy.severity,
        retryable: taxonomy.retryable,
        owner: taxonomy.owner,
        defaultAction: taxonomy.defaultAction,
        actionTaken: taxonomy.defaultAction,
        message: taxonomy.message,
        latencyMs: null,
        stageTimings: state.meta.stageTimings,
      });
      throw error;
    }
  },
};
