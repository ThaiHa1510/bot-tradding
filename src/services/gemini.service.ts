export type GeminiTradeDecision = {
  action: "BUY" | "SELL" | "HOLD";
  confidence: number;
  reason: string;
};

type GeminiGenerateResponse = {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(Math.max(value, 0), 1);
}

export class GeminiService {
  private readonly apiKey = process.env.GEMINI_API_KEY?.trim() || "";
  private readonly model = process.env.GEMINI_MODEL || "gemini-1.5-flash";
  private readonly baseUrl =
    process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta";
  private readonly timeoutMs = Number(process.env.GEMINI_TIMEOUT_MS || 15000);

  async decideTrade(input: {
    signal: any;
    market: any;
    symbol: string;
  }): Promise<GeminiTradeDecision> {
    if (!this.apiKey) {
      throw new Error("GEMINI_API_KEY is missing.");
    }

    const prompt = [
      "You are a strict trading decision assistant.",
      "Given the input signal and market snapshot, decide action for immediate execution.",
      "Return strict JSON only:",
      '{"action":"BUY|SELL|HOLD","confidence":0-1,"reason":"short reason"}',
      "",
      `symbol: ${input.symbol}`,
      `signal: ${JSON.stringify(input.signal)}`,
      `market: ${JSON.stringify(input.market)}`,
    ].join("\n");

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const url = `${this.baseUrl}/models/${this.model}:generateContent?key=${this.apiKey}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 200,
          },
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new Error(`Gemini API HTTP ${res.status}`);
      }

      const data = (await res.json()) as GeminiGenerateResponse;
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!text) {
        throw new Error("Gemini API returned empty text.");
      }

      const parsed = JSON.parse(text);
      const action =
        parsed?.action === "BUY" || parsed?.action === "SELL" || parsed?.action === "HOLD"
          ? parsed.action
          : "HOLD";
      return {
        action,
        confidence: clamp01(Number(parsed?.confidence)),
        reason: typeof parsed?.reason === "string" ? parsed.reason : "No reason from Gemini.",
      };
    } catch (error: any) {
      if (error?.name === "AbortError") {
        throw new Error(`Gemini API timeout after ${this.timeoutMs}ms`);
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
}

