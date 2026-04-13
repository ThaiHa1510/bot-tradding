import axios from "axios";
import { buildStructuredLog, StructuredLogInput } from "../logging/structured-log";

type LogIngestConfig = {
  enabled: boolean;
  endpoint: string;
  timeoutMs: number;
  source: string;
};

function toBool(value: string | undefined, fallback: boolean): boolean {
  if (value == null || value === "") return fallback;
  return String(value).toLowerCase() === "true";
}

function toPosInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.floor(n);
}

export class LogIngestService {
  private readonly config: LogIngestConfig;

  constructor(config: Partial<LogIngestConfig> = {}) {
    this.config = {
      enabled: config.enabled ?? false,
      endpoint: config.endpoint || "http://127.0.0.1:3000/logs/ingest",
      timeoutMs: config.timeoutMs ?? 1200,
      source: config.source || "unknown",
    };
  }

  static fromEnv(source: string): LogIngestService {
    return new LogIngestService({
      enabled: toBool(process.env.LOG_INGEST_ENABLED, false),
      endpoint: process.env.LOG_INGEST_ENDPOINT || "http://127.0.0.1:3000/logs/ingest",
      timeoutMs: toPosInt(process.env.LOG_INGEST_TIMEOUT_MS, 1200),
      source,
    });
  }

  isEnabled(): boolean {
    return this.config.enabled;
  }

  async ingest(line: Record<string, any>): Promise<void> {
    if (!this.config.enabled) return;

    try {
      await axios.post(this.config.endpoint, { ...line, logSource: this.config.source }, {
        timeout: this.config.timeoutMs,
      });
    } catch {
      // fire-and-forget sink; do not throw to caller
    }
  }

  async ingestEvent(event: string, payload: StructuredLogInput, defaults?: Partial<StructuredLogInput>): Promise<void> {
    const line = buildStructuredLog(event, payload, defaults);
    await this.ingest(line);
  }
}
