export type DashboardRange = "day" | "week" | "month";

export type DashboardOrderStatus =
  | "ALL"
  | "PENDING"
  | "APPROVED"
  | "SENT"
  | "FILLED"
  | "CLOSED"
  | "REJECTED"
  | "CANCELLED";

export type ParsedDashboardFilters = {
  range: DashboardRange;
  status: DashboardOrderStatus;
  limit: number;
  symbol?: string;
  stage?: string;
  runId?: string;
  severity?: string;
  errorCode?: string;
  event?: string;
};

export type ParsedBacktestQuery = {
  symbol: string;
  range: DashboardRange;
  minConfidence: number;
  maxConfidence: number;
  onlyClosed: boolean;
  limit: number;
};

export type ParsedAbTestQuery = {
  range: DashboardRange;
  variantA: string;
  variantB: string;
  minConfidence: number;
  limit: number;
};

const DEFAULT_LIMIT = 300;

function trimOrUndefined(value: unknown): string | undefined {
  const text = String(value ?? "").trim();
  return text ? text : undefined;
}

export function parseDashboardRange(value: unknown): DashboardRange | null {
  const normalized = String(value || "day").toLowerCase();
  if (normalized === "day" || normalized === "week" || normalized === "month") {
    return normalized;
  }
  return null;
}

export function parseDashboardStatus(value: unknown): DashboardOrderStatus {
  const normalized = String(value || "ALL").toUpperCase();
  if (
    normalized === "ALL" ||
    normalized === "PENDING" ||
    normalized === "APPROVED" ||
    normalized === "SENT" ||
    normalized === "FILLED" ||
    normalized === "CLOSED" ||
    normalized === "REJECTED" ||
    normalized === "CANCELLED"
  ) {
    return normalized;
  }
  return "ALL";
}

export function parseLimit(value: unknown, max = 1000, fallback = DEFAULT_LIMIT): number {
  const raw = Number(value ?? fallback);
  if (!Number.isFinite(raw)) return fallback;
  return Math.max(1, Math.min(max, Math.floor(raw)));
}

export function parseDashboardFilters(query: Record<string, unknown>): ParsedDashboardFilters | null {
  const range = parseDashboardRange(query?.range);
  if (!range) return null;

  return {
    range,
    status: parseDashboardStatus(query?.status),
    limit: parseLimit(query?.limit, 1000, DEFAULT_LIMIT),
    symbol: trimOrUndefined(query?.symbol)?.toUpperCase(),
    stage: trimOrUndefined(query?.stage),
    runId: trimOrUndefined(query?.runId),
    severity: trimOrUndefined(query?.severity)?.toLowerCase(),
    errorCode: trimOrUndefined(query?.errorCode),
    event: trimOrUndefined(query?.event),
  };
}

export function parseBacktestQuery(query: Record<string, unknown>): ParsedBacktestQuery | null {
  const range = parseDashboardRange(query?.range);
  if (!range) return null;

  const minConfidenceRaw = Number(query?.minConfidence ?? 0);
  const maxConfidenceRaw = Number(query?.maxConfidence ?? 1);

  const minConfidence = Number.isFinite(minConfidenceRaw)
    ? Math.max(0, Math.min(1, minConfidenceRaw))
    : 0;
  const maxConfidence = Number.isFinite(maxConfidenceRaw)
    ? Math.max(minConfidence, Math.min(1, maxConfidenceRaw))
    : 1;

  return {
    symbol: String(query?.symbol || "XAUUSD").trim().toUpperCase() || "XAUUSD",
    range,
    minConfidence,
    maxConfidence,
    onlyClosed: String(query?.onlyClosed || "true") === "true",
    limit: parseLimit(query?.limit, 5000, 1000),
  };
}

export function parseAbTestQuery(query: Record<string, unknown>): ParsedAbTestQuery | null {
  const range = parseDashboardRange(query?.range);
  if (!range) return null;

  const minConfidenceRaw = Number(query?.minConfidence ?? 0.8);
  const minConfidence = Number.isFinite(minConfidenceRaw)
    ? Math.max(0, Math.min(1, minConfidenceRaw))
    : 0.8;

  return {
    range,
    variantA: String(query?.variantA || "BUY").trim().toUpperCase() || "BUY",
    variantB: String(query?.variantB || "SELL").trim().toUpperCase() || "SELL",
    minConfidence,
    limit: parseLimit(query?.limit, 5000, 1000),
  };
}
