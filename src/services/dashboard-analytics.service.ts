import { ManagedOrder } from "./order-manager.service";

export type BacktestSummary = {
  total: number;
  wins: number;
  losses: number;
  winRate: number;
  avgPnl: number;
  totalPnl: number;
  expectancy: number;
  avgWin: number;
  avgLoss: number;
  profitFactor: number;
};

function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function pnlOf(order: ManagedOrder): number {
  const realized = toNum(order.realizedPnl);
  const unrealized = toNum(order.unrealizedPnl);
  return order.status === "CLOSED" ? realized : realized + unrealized;
}

function round(v: number): number {
  return Number(v.toFixed(4));
}

export class DashboardAnalyticsService {
  buildBacktestSummary(orders: ManagedOrder[]): BacktestSummary {
    const pnls = orders.map((order) => pnlOf(order));
    const wins = pnls.filter((x) => x > 0);
    const losses = pnls.filter((x) => x < 0);

    const total = pnls.length;
    const winCount = wins.length;
    const lossCount = losses.length;
    const totalPnl = pnls.reduce((sum, x) => sum + x, 0);
    const avgPnl = total > 0 ? totalPnl / total : 0;
    const avgWin = winCount > 0 ? wins.reduce((s, x) => s + x, 0) / winCount : 0;
    const avgLoss = lossCount > 0 ? losses.reduce((s, x) => s + x, 0) / lossCount : 0;
    const grossProfit = wins.reduce((s, x) => s + x, 0);
    const grossLossAbs = Math.abs(losses.reduce((s, x) => s + x, 0));
    const winRate = total > 0 ? winCount / total : 0;
    const expectancy = winRate * avgWin + (1 - winRate) * avgLoss;

    return {
      total,
      wins: winCount,
      losses: lossCount,
      winRate: round(winRate),
      avgPnl: round(avgPnl),
      totalPnl: round(totalPnl),
      expectancy: round(expectancy),
      avgWin: round(avgWin),
      avgLoss: round(avgLoss),
      profitFactor: grossLossAbs > 0 ? round(grossProfit / grossLossAbs) : round(grossProfit),
    };
  }

  compareVariants(ordersA: ManagedOrder[], ordersB: ManagedOrder[]) {
    const a = this.buildBacktestSummary(ordersA);
    const b = this.buildBacktestSummary(ordersB);

    return {
      variantA: a,
      variantB: b,
      diff: {
        totalPnl: round(a.totalPnl - b.totalPnl),
        winRate: round(a.winRate - b.winRate),
        expectancy: round(a.expectancy - b.expectancy),
        profitFactor: round(a.profitFactor - b.profitFactor),
      },
      winner:
        a.expectancy > b.expectancy
          ? "A"
          : b.expectancy > a.expectancy
            ? "B"
            : "DRAW",
    };
  }
}
