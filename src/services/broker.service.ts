import {
  BrokerAdapter,
  BrokerOrder,
  HttpBrokerAdapter,
  MockBrokerAdapter,
  PlaceOrderInput,
  TradeSide,
} from "../adapters/broker.adapter";

export type { BrokerOrder, PlaceOrderInput, TradeSide } from "../adapters/broker.adapter";

export class BrokerService {
  constructor(private readonly adapter: BrokerAdapter = new MockBrokerAdapter()) {}

  static fromEnv(): BrokerService {
    const kind = (process.env.BROKER_ADAPTER || "mock").toLowerCase();
    if (kind === "http") return new BrokerService(new HttpBrokerAdapter());
    return new BrokerService(new MockBrokerAdapter());
  }

  async placeOrder(input: PlaceOrderInput): Promise<BrokerOrder> {
    return this.adapter.placeOrder(input);
  }
}
