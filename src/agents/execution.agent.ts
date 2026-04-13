export const executionAgent = {
  name: "execution-agent",

  async run(ctx: any) {
    const { signal } = ctx.state.analysis;
    if (signal.action === "HOLD") return;

    const price = ctx.state.analysis.market.price;
    const atr = ctx.state.analysis.market.atr || 2;

    const riskPerTrade = 0.01; // 1%
    const balance = ctx.state.account.balance;

    const slDistance = atr * 1.5;
    const tpDistance = slDistance * 2;

    const lot = (balance * riskPerTrade) / slDistance;

    const order = {
      symbol: "XAUUSD",
      action: signal.action,
      lot,
      sl:
        signal.action === "BUY"
          ? price - slDistance
          : price + slDistance,
      tp:
        signal.action === "BUY"
          ? price + tpDistance
          : price - tpDistance,
    };

    await ctx.services.broker.placeOrder(order);

    return { order };
  },
};