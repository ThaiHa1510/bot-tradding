export type TradeSide = "BUY" | "SELL";

export type PlaceOrderInput = {
  symbol: "XAUUSD";
  side: TradeSide;
  size: number;
  reason: string;
};

export type BrokerOrder = {
  id: string;
  symbol: "XAUUSD";
  side: TradeSide;
  size: number;
  status: "FILLED";
  executedAt: string;
};

export interface BrokerAdapter {
  placeOrder(input: PlaceOrderInput): Promise<BrokerOrder>;
}

export class MockBrokerAdapter implements BrokerAdapter {
  async placeOrder(input: PlaceOrderInput): Promise<BrokerOrder> {
    return {
      id: `ord_${Date.now()}`,
      symbol: input.symbol,
      side: input.side,
      size: input.size,
      status: "FILLED",
      executedAt: new Date().toISOString(),
    };
  }
}

export class HttpBrokerAdapter implements BrokerAdapter {
  private readonly baseUrl = (process.env.BROKER_API_BASE_URL || "").replace(/\/$/, "");
  private readonly apiKey = process.env.BROKER_API_KEY || "";

  private ensureConfig() {
    if (!this.baseUrl) throw new Error("BROKER_API_BASE_URL is missing for HttpBrokerAdapter");
  }

  async placeOrder(input: PlaceOrderInput): Promise<BrokerOrder> {
    this.ensureConfig();
    const res = await fetch(`${this.baseUrl}/orders`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body: JSON.stringify(input),
    });
    if (!res.ok) throw new Error(`Broker placeOrder HTTP ${res.status}`);
    return (await res.json()) as BrokerOrder;
  }
}
