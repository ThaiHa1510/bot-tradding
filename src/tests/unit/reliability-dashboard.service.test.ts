import assert from "node:assert/strict";
import test from "node:test";

import { LogMonitorService } from "../../services/log-monitor.service";
import { ReliabilityDashboardService } from "../../services/reliability-dashboard.service";

function makeOrderManagerMock() {
  return {
    listOrders: () => [
      {
        openedAt: new Date().toISOString(),
        status: "REJECTED",
        review: { reason: "confidence 0.79 < 0.80" },
      },
      {
        openedAt: new Date().toISOString(),
        status: "REJECTED",
        review: { reason: "risk_block: daily_loss 1 >= 1" },
      },
      {
        openedAt: new Date().toISOString(),
        status: "FILLED",
        review: { reason: "ok" },
      },
    ],
    getCircuitBreakerState: () => ({
      mode: "RUNNING",
      freezeReason: null,
      freezeMode: null,
    }),
    getCircuitBreakerEvents: () => [
      {
        ts: new Date().toISOString(),
        type: "FREEZE",
        mode: "AUTO",
        reason: "test",
      },
    ],
  };
}

test("ReliabilityDashboardService builds panels for error/stale/execution/freeze", () => {
  const logMonitor = new LogMonitorService(100);
  const nowIso = new Date().toISOString();
  logMonitor.push({
    ts: nowIso,
    event: "http_request_completed",
    actionTaken: "POST /execution",
    severity: "warn",
    errorCode: "OMS_HTTP_ERROR",
  });
  logMonitor.push({
    ts: nowIso,
    event: "http_request_completed",
    actionTaken: "POST /execution",
    severity: "info",
    errorCode: "NONE",
  });
  logMonitor.push({
    ts: nowIso,
    event: "data_freshness_stale",
    severity: "warn",
    errorCode: "DATA_FEED_STALE",
  });

  const svc = new ReliabilityDashboardService(logMonitor, makeOrderManagerMock() as any);
  const panels = svc.compute(60);

  assert.equal(panels.totalLogs, 3);
  assert.equal(panels.staleFeedCount, 1);
  assert.equal(panels.executionFailureRate.total, 2);
  assert.equal(panels.executionFailureRate.failed, 1);
  assert.equal(panels.freezeEvents.length, 1);
  assert.equal(panels.orderQuality.totalOrders, 3);
  assert.equal(panels.orderQuality.lowConfidenceRejected, 1);
  assert.equal(panels.orderQuality.riskRejected, 1);
  assert.ok(panels.errorRateByType.some((x) => x.errorCode === "OMS_HTTP_ERROR"));
});

test("ReliabilityDashboardService evaluates warning/critical alerts", () => {
  const logMonitor = new LogMonitorService(100);
  const nowIso = new Date().toISOString();

  for (let i = 0; i < 6; i++) {
    logMonitor.push({
      ts: nowIso,
      event: "http_request_completed",
      actionTaken: "POST /execution",
      severity: i < 4 ? "warn" : "info",
      errorCode: i < 4 ? "OMS_HTTP_ERROR" : "NONE",
    });
  }

  const svc = new ReliabilityDashboardService(logMonitor, makeOrderManagerMock() as any, undefined, {
    warning: {
      errorRate: 0.1,
      executionFailureRate: 0.3,
      staleFeedCount: 1,
      freezeEventCount: 1,
      lowConfidenceRejectRate: 0.2,
      riskRejectRate: 0.2,
    },
    critical: {
      errorRate: 0.4,
      executionFailureRate: 0.6,
      staleFeedCount: 3,
      freezeEventCount: 3,
      lowConfidenceRejectRate: 0.3,
      riskRejectRate: 0.3,
    },
  });

  const panels = svc.compute(60);
  const alerts = svc.evaluateAlerts(panels);
  assert.ok(alerts.some((a) => a.metric === "execution_failure_rate"));
  assert.ok(alerts.some((a) => a.metric === "freeze_event_count"));
  assert.ok(alerts.some((a) => a.metric === "low_confidence_reject_rate"));
  assert.ok(alerts.some((a) => a.metric === "risk_reject_rate"));
});
