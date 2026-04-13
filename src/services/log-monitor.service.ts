export type LogQueryFilters = {
  limit?: number;
  runId?: string;
  stage?: string;
  symbol?: string;
  severity?: string;
  errorCode?: string;
  event?: string;
};

export class LogMonitorService {
  private readonly logs: Record<string, any>[] = [];

  constructor(private readonly maxSize: number = 5000) {}

  push(log: Record<string, any>) {
    this.logs.push(log);
    if (this.logs.length > this.maxSize) {
      this.logs.splice(0, this.logs.length - this.maxSize);
    }
  }

  query(filters: LogQueryFilters = {}) {
    const limit = Number.isFinite(Number(filters.limit))
      ? Math.max(1, Math.min(2000, Math.floor(Number(filters.limit))))
      : 300;

    const data = this.logs.filter((item) => {
      if (filters.runId && String(item.runId || "") !== String(filters.runId)) return false;
      if (filters.stage && String(item.stage || "") !== String(filters.stage)) return false;
      if (filters.symbol && String(item.symbol || "") !== String(filters.symbol)) return false;
      if (filters.severity && String(item.severity || "") !== String(filters.severity)) return false;
      if (filters.errorCode && String(item.errorCode || "") !== String(filters.errorCode)) return false;
      if (filters.event && String(item.event || "") !== String(filters.event)) return false;
      return true;
    });

    return {
      total: data.length,
      items: data.slice(-limit).reverse(),
    };
  }

  snapshot(): Record<string, any>[] {
    return this.logs.slice();
  }
}
