import { randomUUID } from "crypto";
import { buildStructuredLog } from "../logging/structured-log";
import { LogIngestService } from "./log-ingest.service";

export type LogLevel = "info" | "warn" | "error";

export type StageTiming = {
  stage: string;
  startMs: number;
  endMs: number;
  durationMs: number;
};

export class ObservabilityService {
  private readonly logIngest: LogIngestService;

  constructor(source: string = "flow") {
    this.logIngest = LogIngestService.fromEnv(source);
  }

  createRunId(): string {
    return randomUUID();
  }

  log(event: string, payload: Record<string, any>, level: LogLevel = "info") {
    const line = buildStructuredLog(
      event,
      {
        ...(payload || {}),
        severity: (payload?.severity as any) || level,
      },
      {
        stage: "flow",
        symbol: "XAUUSD",
      },
    );
    console.log(JSON.stringify(line));

    void this.logIngest.ingest(line);
  }

  info(event: string, payload: Record<string, any>) {
    this.log(event, payload, "info");
  }

  warn(event: string, payload: Record<string, any>) {
    this.log(event, payload, "warn");
  }

  error(event: string, payload: Record<string, any>) {
    this.log(event, payload, "error");
  }

  startStage(runId: string, stage: string) {
    const startMs = Date.now();
    this.info("stage_start", {
      runId,
      stage,
      actionTaken: "stage_enter",
      latencyMs: null,
    });
    return () => {
      const endMs = Date.now();
      const timing: StageTiming = {
        stage,
        startMs,
        endMs,
        durationMs: endMs - startMs,
      };
      this.info("stage_end", {
        runId,
        ...timing,
        latencyMs: timing.durationMs,
        actionTaken: "stage_exit",
      });
      return timing;
    };
  }
}
