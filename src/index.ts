import { goldFlow } from "./flows/gold.flow";
import { GrokService } from "./services/grok.service";
import { MarketService } from "./services/market.service";
import { BrokerService } from "./services/broker.service";
import { GeminiService } from "./services/gemini.service";
import { ExecutionGuardrailService } from "./services/execution-guardrail.service";
import { HumanReviewService } from "./services/human-review.service";
import { ObservabilityService } from "./services/observability.service";
import { CorrelationService } from "./services/correlation.service";
import { AnalysisModelFactory } from "./services/analysis-model.service";
import { TradeModelFactory } from "./services/trade-model.service";
import { OrderManagerService } from "./services/order-manager.service";
import { AggregationService } from "./services/aggregation.service";
import { DataFreshnessGuardService } from "./services/data-freshness-guard.service";
import { postgresConfigFromEnv } from "./config/postgres.config";
import { StrategyRepository } from "./db/strategy.repository";
import dotenv from "dotenv";
dotenv.config();

async function main() {
  const observability = new ObservabilityService("gold-flow");
  const correlation = new CorrelationService();
  const gemini = new GeminiService();
  const analysisModel = AnalysisModelFactory.fromEnv();
  const tradeModel = TradeModelFactory.fromEnv(gemini);
  const broker = BrokerService.fromEnv();
  const market = MarketService.fromEnv();
  const humanReview = HumanReviewService.fromEnv();
  const orderManager = new OrderManagerService(broker, market);
  const aggregation = AggregationService.fromEnv();
  const freshnessGuard = DataFreshnessGuardService.fromEnv();
  const guardrail = new ExecutionGuardrailService();
  const strategyRepository = new StrategyRepository(postgresConfigFromEnv());

  try {
    if (strategyRepository.isEnabled()) {
      try {
        const runtime = await strategyRepository.getGuardrailRuntimeConfig();
        guardrail.configure(runtime);
      } catch (error: any) {
        console.warn("load strategy runtime failed, fallback to env policy:", error?.message || error);
      }
    }

    // Warm shared market cache once so downstream agents query cached snapshots.
    await market.refreshNow("XAUUSD");

    const result = await goldFlow.run(
      { symbol: "XAUUSD" },
      {
        services: {
          grok: GrokService.fromEnv(),
          market,
          broker,
          correlation,
          gemini,
          analysisModel,
          tradeModel,
          guardrail,
          humanReview,
          orderManager,
          observability,
          aggregation,
          freshnessGuard,
        },
      },
    );

    console.log(JSON.stringify(result, null, 2));
  } finally {
    market.stopPolling();
    await strategyRepository.close();
  }
}

main().catch((err) => {
  console.error("Flow failed:", err);
  process.exit(1);
});
