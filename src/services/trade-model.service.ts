import OpenAI from "openai";
import { GeminiService, GeminiTradeDecision } from "./gemini.service";

export type TradeModelDecision = GeminiTradeDecision & {
  source: "mock" | "gemini" | "openai" | "deepseek";
};

export interface TradeModelService {
  decideTrade(input: { signal: any; market: any; symbol: string }): Promise<TradeModelDecision>;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.max(0, Math.min(1, value));
}

class MockTradeModelService implements TradeModelService {
  async decideTrade(input: { signal: any; market: any; symbol: string }): Promise<TradeModelDecision> {
    const action =
      input?.signal?.action === "BUY" || input?.signal?.action === "SELL"
        ? input.signal.action
        : "HOLD";
    return {
      action,
      confidence: clamp01(Number(input?.signal?.confidence ?? 0.55)),
      reason: "mock trade model decision",
      source: "mock",
    };
  }
}

class GeminiTradeModelService implements TradeModelService {
  constructor(private readonly gemini: GeminiService) {}

  async decideTrade(input: { signal: any; market: any; symbol: string }): Promise<TradeModelDecision> {
    const out = await this.gemini.decideTrade(input);
    return { ...out, source: "gemini" };
  }
}

class OpenAICompatibleTradeModelService implements TradeModelService {
  private readonly client: OpenAI;

  constructor(
    private readonly source: "openai" | "deepseek",
    private readonly apiKey: string,
    private readonly baseUrl: string,
    private readonly model: string,
    private readonly timeoutMs: number,
  ) {
    this.client = new OpenAI({
      apiKey: this.apiKey,
      baseURL: this.baseUrl,
      timeout: this.timeoutMs,
    });
  }

  async decideTrade(input: { signal: any; market: any; symbol: string }): Promise<TradeModelDecision> {
    if (!this.apiKey) {
      throw new Error(`${this.source.toUpperCase()} API key is missing`);
    }

    const prompt = [
      "You are a strict trading decision assistant for XAUUSD.",
      "Return strict JSON only:",
      '{"action":"BUY|SELL|HOLD","confidence":0-1,"reason":"short reason"}',
      `symbol: ${input.symbol}`,
      `signal: ${JSON.stringify(input.signal)}`,
      `market: ${JSON.stringify(input.market)}`,
    ].join("\n");

    const response = await this.client.chat.completions.create({
      model: this.model,
      temperature: 0.1,
      messages: [
        { role: "system", content: "Return strict JSON only" },
        { role: "user", content: prompt },
      ],
    });

    const text = response.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error(`${this.source} API empty content`);

    const parsed = JSON.parse(text);
    const action =
      parsed?.action === "BUY" || parsed?.action === "SELL" || parsed?.action === "HOLD"
        ? parsed.action
        : "HOLD";

    return {
      action,
      confidence: clamp01(Number(parsed?.confidence)),
      reason: typeof parsed?.reason === "string" ? parsed.reason : `decision from ${this.source}`,
      source: this.source,
    };
  }
}

export class TradeModelFactory {
  static fromEnv(gemini?: GeminiService): TradeModelService | undefined {
    const provider = (process.env.TRADING_MODEL_PROVIDER || "gemini").toLowerCase();

    if (provider === "none") return undefined;
    if (provider === "mock") return new MockTradeModelService();

    if (provider === "gemini") {
      if (!gemini) return undefined;
      return new GeminiTradeModelService(gemini);
    }

    if (provider === "openai") {
      return new OpenAICompatibleTradeModelService(
        "openai",
        process.env.OPENAI_API_KEY?.trim() || "",
        (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, ""),
        process.env.OPENAI_MODEL || "gpt-4.1-mini",
        Number(process.env.TRADING_MODEL_TIMEOUT_MS || 15000),
      );
    }

    if (provider === "deepseek") {
      return new OpenAICompatibleTradeModelService(
        "deepseek",
        process.env.DEEPSEEK_API_KEY?.trim() || "",
        (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com/v1").replace(/\/$/, ""),
        process.env.DEEPSEEK_MODEL || "deepseek-chat",
        Number(process.env.TRADING_MODEL_TIMEOUT_MS || 15000),
      );
    }

    return undefined;
  }
}
