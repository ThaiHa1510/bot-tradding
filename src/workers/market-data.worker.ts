import { buildStructuredLog } from "../logging/structured-log";
import { LogIngestService } from "../services/log-ingest.service";
import { MarketDataService } from "../services/market-data.service";

function toPositiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.floor(n);
}

export class MarketDataWorker {
  private timer: NodeJS.Timeout | null = null;
  private readonly logIngest: LogIngestService;

  constructor(
    private readonly service: MarketDataService,
    private readonly symbols: string[],
    private readonly intervalMs: number,
    logIngest?: LogIngestService,
  ) {
    this.logIngest = logIngest || LogIngestService.fromEnv("market-worker");
  }

  static fromEnv(service: MarketDataService): MarketDataWorker {
    const symbols = MarketDataService.symbolsFromEnv();
    const intervalMs = toPositiveInt(process.env.MARKET_WORKER_INTERVAL_MS, 10_000);
    return new MarketDataWorker(service, symbols, intervalMs, LogIngestService.fromEnv("market-worker"));
  }

  async runOnce(): Promise<{ ok: boolean; summary: any[] }> {
    const results = await this.service.ingestMany(this.symbols);
    return {
      ok: results.every((x) => x.ok),
      summary: results,
    };
  }

  private emit(event: string, payload: Record<string, any>, severity: "info" | "warn" | "error" = "info"): void {
    const line = buildStructuredLog(
      event,
      {
        ...payload,
        severity,
      },
      {
        stage: "market_worker",
        symbol: payload?.symbol || "XAUUSD",
      },
    );

    if (severity === "error") {
      console.error("[MarketDataWorker]", JSON.stringify(line));
    } else if (severity === "warn") {
      console.warn("[MarketDataWorker]", JSON.stringify(line));
    } else {
      console.log("[MarketDataWorker]", JSON.stringify(line));
    }

    void this.logIngest.ingest(line);
  }

  start(): void {
    if (this.timer) return;

    const tick = async () => {
      const runId = `market_worker_${Date.now()}`;
      const startMs = Date.now();

      try {
        const result = await this.runOnce();
        const latencyMs = Date.now() - startMs;

        if (!result.ok) {
          this.emit(
            "market_worker_tick_partial_fail",
            {
              runId,
              stage: "market_worker",
              symbol: "XAUUSD",
              errorCode: "DATA_INGEST_PARTIAL_FAIL",
              actionTaken: "retry_next_tick",
              latencyMs,
              summary: result.summary,
            },
            "warn",
          );
        } else {
          this.emit("market_worker_tick_ok", {
            runId,
            stage: "market_worker",
            symbol: "XAUUSD",
            errorCode: "NONE",
            actionTaken: "ingest_success",
            latencyMs,
            summary: result.summary,
          });
        }
      } catch (error: any) {
        this.emit(
          "market_worker_tick_failed",
          {
            runId,
            stage: "market_worker",
            symbol: "XAUUSD",
            errorCode: "DATA_INGEST_FAILED",
            actionTaken: "retry_next_tick",
            latencyMs: Date.now() - startMs,
            message: error?.message || "unknown error",
          },
          "error",
        );
      }
    };

    void tick();
    this.timer = setInterval(() => {
      void tick();
    }, this.intervalMs);

    if (typeof this.timer.unref === "function") {
      this.timer.unref();
    }
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }
}
