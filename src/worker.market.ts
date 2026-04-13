import dotenv from "dotenv";
import { buildStructuredLog } from "./logging/structured-log";
import { MarketDataService } from "./services/market-data.service";
import { LogIngestService } from "./services/log-ingest.service";
import { MarketService } from "./services/market.service";
import { MarketDataWorker } from "./workers/market-data.worker";

dotenv.config();

async function main() {
  const logIngest = LogIngestService.fromEnv("market-worker-main");
  const market = MarketService.fromEnv();
  market.stopPolling();

  const service = MarketDataService.fromEnv(market);
  if (!service.isEnabled()) {
    const line = buildStructuredLog("market_worker_boot_failed", {
      runId: `market_worker_${Date.now()}`,
      stage: "market_worker",
      symbol: "XAUUSD",
      errorCode: "SYSTEM_DB_DISABLED",
      severity: "error",
      actionTaken: "exit_process",
      latencyMs: null,
      message: "DB is disabled. Set DB_ENABLED=true to run market worker.",
    });
    console.error("[MarketDataWorker]", JSON.stringify(line));
    await logIngest.ingest(line);
    process.exit(1);
  }

  const worker = MarketDataWorker.fromEnv(service);
  await service.ensureDefaultAssets();
  worker.start();

  const startedLine = buildStructuredLog("market_worker_started", {
    runId: `market_worker_${Date.now()}`,
    stage: "market_worker",
    symbol: "XAUUSD",
    errorCode: "NONE",
    severity: "info",
    actionTaken: "start_worker",
    latencyMs: null,
    intervalMs: Number(process.env.MARKET_WORKER_INTERVAL_MS || 10000),
    symbols: MarketDataService.symbolsFromEnv(),
  });

  console.log("[MarketDataWorker]", JSON.stringify(startedLine));
  await logIngest.ingest(startedLine);

  const shutdown = async () => {
    worker.stop();
    await service.close();
    market.stopPolling();

    const shutdownLine = buildStructuredLog("market_worker_stopped", {
      runId: `market_worker_${Date.now()}`,
      stage: "market_worker",
      symbol: "XAUUSD",
      errorCode: "NONE",
      severity: "info",
      actionTaken: "stop_worker",
      latencyMs: null,
    });
    console.log("[MarketDataWorker]", JSON.stringify(shutdownLine));
    await logIngest.ingest(shutdownLine);

    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch(async (error) => {
  const logIngest = LogIngestService.fromEnv("market-worker-main");
  const line = buildStructuredLog("market_worker_fatal", {
    runId: `market_worker_${Date.now()}`,
    stage: "market_worker",
    symbol: "XAUUSD",
    errorCode: "SYSTEM_UNHANDLED_EXCEPTION",
    severity: "error",
    actionTaken: "exit_process",
    latencyMs: null,
    message: error?.message || "unknown error",
  });

  console.error("[MarketDataWorker]", JSON.stringify(line));
  await logIngest.ingest(line);
  process.exit(1);
});
