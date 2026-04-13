export type StructuredLogSeverity = "info" | "warn" | "error" | "critical";

export type StructuredLogInput = Record<string, any> & {
  runId?: string;
  stage?: string;
  symbol?: string;
  errorCode?: string;
  severity?: StructuredLogSeverity;
  actionTaken?: string;
  latencyMs?: number | null;
  orderId?: string;
  commandId?: string;
  bridgeId?: string;
};

export function buildStructuredLog(
  event: string,
  payload: StructuredLogInput = {},
  defaults?: Partial<StructuredLogInput>,
) {
  const merged = {
    ...(defaults || {}),
    ...(payload || {}),
  };

  return {
    ts: new Date().toISOString(),
    event,
    runId: merged.runId ?? "unknown",
    stage: merged.stage ?? "unknown",
    symbol: merged.symbol ?? "XAUUSD",
    errorCode: merged.errorCode ?? "NONE",
    severity: merged.severity ?? "info",
    actionTaken: merged.actionTaken ?? "none",
    latencyMs: Number.isFinite(Number(merged.latencyMs)) ? Number(merged.latencyMs) : null,
    orderId: merged.orderId ?? null,
    commandId: merged.commandId ?? null,
    bridgeId: merged.bridgeId ?? null,
    ...merged,
  };
}

