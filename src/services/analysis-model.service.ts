import OpenAI from "openai";

export type AnalysisAdvice = {
  action?: "BUY" | "SELL" | "HOLD";
  confidence?: number;
  reasonAppend?: string;
  source: "mock" | "openai" | "deepseek";
};

export interface AnalysisModelService {
  advise(input: {
    symbol: string;
    grok: any;
    market: any;
    forecast15m: any;
    signal: any;
  }): Promise<AnalysisAdvice>;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.max(0, Math.min(1, value));
}

class MockAnalysisModelService implements AnalysisModelService {
  async advise(_input: {
    symbol: string;
    grok: any;
    market: any;
    forecast15m: any;
    signal: any;
  }): Promise<AnalysisAdvice> {
    return {
      reasonAppend: "mock analysis advisor: no override",
      source: "mock",
    };
  }
}

class OpenAICompatibleAnalysisModelService implements AnalysisModelService {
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

  async advise(input: {
    symbol: string;
    grok: any;
    market: any;
    forecast15m: any;
    signal: any;
  }): Promise<AnalysisAdvice> {
    if (!this.apiKey) {
      throw new Error(`${this.source.toUpperCase()} API key is missing`);
    }

    const prompt = [
      "You are an analysis advisor for XAUUSD.",
      "You may keep signal unchanged or suggest a safer override.",
      "Return strict JSON only:",
      '{"action":"BUY|SELL|HOLD|null","confidence":0-1|null,"reasonAppend":"short note"}',
      `symbol: ${input.symbol}`,
      `grok: ${JSON.stringify(input.grok)}`,
      `market: ${JSON.stringify(input.market)}`,
      `forecast15m: ${JSON.stringify(input.forecast15m)}`,
      `signal: ${JSON.stringify(input.signal)}`,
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
        : undefined;

    return {
      action,
      confidence: Number.isFinite(Number(parsed?.confidence))
        ? clamp01(Number(parsed.confidence))
        : undefined,
      reasonAppend:
        typeof parsed?.reasonAppend === "string"
          ? parsed.reasonAppend
          : `analysis advisor from ${this.source}`,
      source: this.source,
    };
  }
}

export class AnalysisModelFactory {
  static fromEnv(): AnalysisModelService | undefined {
    const provider = (process.env.ANALYSIS_MODEL_PROVIDER || "none").toLowerCase();
    if (provider === "none") return undefined;
    if (provider === "mock") return new MockAnalysisModelService();

    if (provider === "openai") {
      return new OpenAICompatibleAnalysisModelService(
        "openai",
        process.env.OPENAI_API_KEY?.trim() || "",
        (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, ""),
        process.env.OPENAI_MODEL || "gpt-4.1-mini",
        Number(process.env.ANALYSIS_MODEL_TIMEOUT_MS || 15000),
      );
    }

    if (provider === "deepseek") {
      return new OpenAICompatibleAnalysisModelService(
        "deepseek",
        process.env.DEEPSEEK_API_KEY?.trim() || "",
        (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com/v1").replace(/\/$/, ""),
        process.env.DEEPSEEK_MODEL || "deepseek-chat",
        Number(process.env.ANALYSIS_MODEL_TIMEOUT_MS || 15000),
      );
    }

    return undefined;
  }
}
