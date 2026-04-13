import { LogMonitorService } from "./log-monitor.service";
import { OrderManagerService } from "./order-manager.service";
import {
  AlertNotifierService,
  ReliabilityAlertLevel,
  ReliabilityAlertPayload,
} from "./alert-notifier.service";

type ErrorRateByType = {
  errorCode: string;
  count: number;
  rate: number;
};

export type ReliabilityThresholds = {
  warning: {
    errorRate: number;
    executionFailureRate: number;
    staleFeedCount: number;
    freezeEventCount: number;
    lowConfidenceRejectRate: number;
    riskRejectRate: number;
  };
  critical: {
    errorRate: number;
    executionFailureRate: number;
    staleFeedCount: number;
    freezeEventCount: number;
    lowConfidenceRejectRate: number;
    riskRejectRate: number;
  };
};

export type ReliabilityPanelData = {
  generatedAt: string;
  windowMinutes: number;
  totalLogs: number;
  errorRateByType: ErrorRateByType[];
  executionFailureRate: {
    total: number;
    failed: number;
    rate: number;
  };
  staleFeedCount: number;
  freezeEvents: any[];
  breakerState: any;
  orderQuality: {
    totalOrders: number;
    rejectedOrders: number;
    lowConfidenceRejected: number;
    riskRejected: number;
    lowConfidenceRejectRate: number;
    riskRejectRate: number;
  };
  summary: {
    errorRate: number;
  };
};

export type ReliabilityAlert = ReliabilityAlertPayload & {
  metric: string;
};

function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function round(v: number): number {
  return Number(v.toFixed(4));
}

function toPosInt(v: string | undefined, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.floor(n);
}

function defaultThresholds(): ReliabilityThresholds {
  return {
    warning: {
      errorRate: toNum(process.env.RELIABILITY_ALERT_WARN_ERROR_RATE || 0.1),
      executionFailureRate: toNum(process.env.RELIABILITY_ALERT_WARN_EXEC_FAILURE_RATE || 0.08),
      staleFeedCount: toPosInt(process.env.RELIABILITY_ALERT_WARN_STALE_FEED_COUNT, 1),
      freezeEventCount: toPosInt(process.env.RELIABILITY_ALERT_WARN_FREEZE_EVENT_COUNT, 1),
      lowConfidenceRejectRate: toNum(process.env.RELIABILITY_ALERT_WARN_LOW_CONFIDENCE_REJECT_RATE || 0.12),
      riskRejectRate: toNum(process.env.RELIABILITY_ALERT_WARN_RISK_REJECT_RATE || 0.12),
    },
    critical: {
      errorRate: toNum(process.env.RELIABILITY_ALERT_CRIT_ERROR_RATE || 0.2),
      executionFailureRate: toNum(process.env.RELIABILITY_ALERT_CRIT_EXEC_FAILURE_RATE || 0.15),
      staleFeedCount: toPosInt(process.env.RELIABILITY_ALERT_CRIT_STALE_FEED_COUNT, 3),
      freezeEventCount: toPosInt(process.env.RELIABILITY_ALERT_CRIT_FREEZE_EVENT_COUNT, 3),
      lowConfidenceRejectRate: toNum(process.env.RELIABILITY_ALERT_CRIT_LOW_CONFIDENCE_REJECT_RATE || 0.2),
      riskRejectRate: toNum(process.env.RELIABILITY_ALERT_CRIT_RISK_REJECT_RATE || 0.2),
    },
  };
}

function isFailureLog(log: any): boolean {
  const severity = String(log?.severity || "info").toLowerCase();
  const errorCode = String(log?.errorCode || "NONE").toUpperCase();
  return severity === "error" || severity === "critical" || errorCode !== "NONE";
}

function pickLevel(value: number, warning: number, critical: number): ReliabilityAlertLevel | null {
  if (value >= critical) return "critical";
  if (value >= warning) return "warning";
  return null;
}

function isLowConfidenceRejectReason(reason: unknown): boolean {
  const text = String(reason || "").trim().toLowerCase();
  return text.startsWith("confidence ");
}

function isRiskRejectReason(reason: unknown): boolean {
  const text = String(reason || "").trim().toLowerCase();
  return text.startsWith("risk_block:");
}

export class ReliabilityDashboardService {
  private readonly thresholds: ReliabilityThresholds;
  private readonly alertCooldownMs: number;
  private readonly alertLastSentAt: Map<string, number> = new Map();

  constructor(
    private readonly logMonitor: LogMonitorService,
    private readonly orderManager: OrderManagerService,
    private readonly notifier?: AlertNotifierService,
    thresholds?: ReliabilityThresholds,
  ) {
    this.thresholds = thresholds || defaultThresholds();
    this.alertCooldownMs = toPosInt(process.env.RELIABILITY_ALERT_COOLDOWN_MS, 60_000);
  }

  private inWindow(log: any, sinceMs: number): boolean {
    const ts = Date.parse(String(log?.ts || ""));
    return Number.isFinite(ts) && ts >= sinceMs;
  }

  compute(windowMinutes: number = 60): ReliabilityPanelData {
    const safeWindow = Math.max(1, Math.min(24 * 60, Math.floor(Number(windowMinutes) || 60)));
    const now = Date.now();
    const since = now - safeWindow * 60_000;
    const logs = this.logMonitor.snapshot().filter((x) => this.inWindow(x, since));

    const errorLogs = logs.filter((x) => isFailureLog(x));
    const errorRate = logs.length > 0 ? errorLogs.length / logs.length : 0;

    const byTypeMap = new Map<string, number>();
    for (const log of errorLogs) {
      const key = String(log?.errorCode || "UNKNOWN");
      byTypeMap.set(key, (byTypeMap.get(key) || 0) + 1);
    }
    const errorRateByType: ErrorRateByType[] = Array.from(byTypeMap.entries())
      .map(([errorCode, count]) => ({
        errorCode,
        count,
        rate: logs.length > 0 ? round(count / logs.length) : 0,
      }))
      .sort((a, b) => b.count - a.count);

    const executionLogs = logs.filter(
      (x) =>
        String(x?.event || "") === "http_request_completed" &&
        String(x?.actionTaken || "").toUpperCase().startsWith("POST /EXECUTION"),
    );
    const executionFailed = executionLogs.filter((x) => isFailureLog(x));

    const staleFeedCount = logs.filter((x) => String(x?.event || "") === "data_freshness_stale").length;
    const freezeEvents = this.orderManager.getCircuitBreakerEvents(200).filter((x: any) => {
      const ts = Date.parse(String(x?.ts || ""));
      return Number.isFinite(ts) && ts >= since;
    });

    const orders = this.orderManager
      .listOrders("ALL")
      .filter((order: any) => Date.parse(String(order?.openedAt || "")) >= since);
    const rejectedOrders = orders.filter((order: any) => String(order?.status || "") === "REJECTED");
    const lowConfidenceRejected = rejectedOrders.filter((order: any) => isLowConfidenceRejectReason(order?.review?.reason));
    const riskRejected = rejectedOrders.filter((order: any) => isRiskRejectReason(order?.review?.reason));
    const lowConfidenceRejectRate = orders.length > 0 ? lowConfidenceRejected.length / orders.length : 0;
    const riskRejectRate = orders.length > 0 ? riskRejected.length / orders.length : 0;

    return {
      generatedAt: new Date(now).toISOString(),
      windowMinutes: safeWindow,
      totalLogs: logs.length,
      errorRateByType,
      executionFailureRate: {
        total: executionLogs.length,
        failed: executionFailed.length,
        rate: executionLogs.length > 0 ? round(executionFailed.length / executionLogs.length) : 0,
      },
      staleFeedCount,
      freezeEvents,
      breakerState: this.orderManager.getCircuitBreakerState(),
      orderQuality: {
        totalOrders: orders.length,
        rejectedOrders: rejectedOrders.length,
        lowConfidenceRejected: lowConfidenceRejected.length,
        riskRejected: riskRejected.length,
        lowConfidenceRejectRate: round(lowConfidenceRejectRate),
        riskRejectRate: round(riskRejectRate),
      },
      summary: {
        errorRate: round(errorRate),
      },
    };
  }

  evaluateAlerts(panels: ReliabilityPanelData): ReliabilityAlert[] {
    const alerts: ReliabilityAlert[] = [];
    const pushMetricAlert = (metric: string, value: number, warning: number, critical: number, title: string) => {
      const level = pickLevel(value, warning, critical);
      if (!level) return;
      alerts.push({
        id: `${metric}_${level}`,
        metric,
        level,
        title,
        message: `${metric}=${round(value)} (warn=${warning}, critical=${critical})`,
        context: {
          value: round(value),
          warning,
          critical,
          windowMinutes: panels.windowMinutes,
        },
        ts: new Date().toISOString(),
      });
    };

    pushMetricAlert(
      "error_rate",
      panels.summary.errorRate,
      this.thresholds.warning.errorRate,
      this.thresholds.critical.errorRate,
      "Reliability error rate threshold reached",
    );
    pushMetricAlert(
      "execution_failure_rate",
      panels.executionFailureRate.rate,
      this.thresholds.warning.executionFailureRate,
      this.thresholds.critical.executionFailureRate,
      "Execution failure rate threshold reached",
    );
    pushMetricAlert(
      "stale_feed_count",
      panels.staleFeedCount,
      this.thresholds.warning.staleFeedCount,
      this.thresholds.critical.staleFeedCount,
      "Stale feed count threshold reached",
    );
    pushMetricAlert(
      "freeze_event_count",
      panels.freezeEvents.length,
      this.thresholds.warning.freezeEventCount,
      this.thresholds.critical.freezeEventCount,
      "Freeze event frequency threshold reached",
    );
    pushMetricAlert(
      "low_confidence_reject_rate",
      panels.orderQuality.lowConfidenceRejectRate,
      this.thresholds.warning.lowConfidenceRejectRate,
      this.thresholds.critical.lowConfidenceRejectRate,
      "Low-confidence reject rate threshold reached",
    );
    pushMetricAlert(
      "risk_reject_rate",
      panels.orderQuality.riskRejectRate,
      this.thresholds.warning.riskRejectRate,
      this.thresholds.critical.riskRejectRate,
      "Risk reject rate threshold reached",
    );

    if (String(panels.breakerState?.mode || "") === "PAUSED") {
      alerts.push({
        id: "breaker_paused",
        metric: "breaker_state",
        level: "critical",
        title: "Circuit breaker is paused",
        message: `Breaker paused: ${String(panels.breakerState?.freezeReason || panels.breakerState?.pauseReason || "unknown")}`,
        context: {
          breaker: panels.breakerState,
        },
        ts: new Date().toISOString(),
      });
    }

    return alerts;
  }

  getThresholds(): ReliabilityThresholds {
    return this.thresholds;
  }

  async notifyAlerts(alerts: ReliabilityAlert[]): Promise<{
    delivered: number;
    suppressed: number;
    results: Array<{ id: string; delivered: boolean; channels: string[]; errors: string[] }>;
  }> {
    if (!this.notifier || !this.notifier.isEnabled() || alerts.length === 0) {
      return { delivered: 0, suppressed: alerts.length, results: [] };
    }

    const now = Date.now();
    const results: Array<{ id: string; delivered: boolean; channels: string[]; errors: string[] }> = [];
    let delivered = 0;
    let suppressed = 0;

    for (const alert of alerts) {
      const lastSent = this.alertLastSentAt.get(alert.id) || 0;
      if (now - lastSent < this.alertCooldownMs) {
        suppressed += 1;
        continue;
      }

      const res = await this.notifier.send(alert);
      if (res.delivered) {
        this.alertLastSentAt.set(alert.id, now);
        delivered += 1;
      }

      results.push({
        id: alert.id,
        delivered: res.delivered,
        channels: res.channels,
        errors: res.errors,
      });
    }

    return {
      delivered,
      suppressed,
      results,
    };
  }
}
