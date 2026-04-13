export type GrokSentiment = {
  trend: "up" | "down" | "sideway";
  confidence: number;
  reason: string;
  xSignals?: Array<{
    actor: string;
    topic: string;
    summary: string;
    impact: "bullish" | "bearish" | "neutral";
    confidence: number;
    sourceHint?: string;
  }>;
  keyDrivers?: string[];
  riskFlags?: string[];
};

type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

type ChatCompletionRequest = {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  max_tokens?: number;
};

type ChatCompletionResponse = {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
  error?: {
    message?: string;
  };
};

export interface GrokProvider {
  ask(prompt: string): Promise<string>;
}

export class MockGrokService implements GrokProvider {
  async ask(_prompt: string): Promise<string> {
    return JSON.stringify({
      trend: "sideway",
      confidence: 0.62,
      reason: "mock_mode: neutral macro sentiment for dry-run",
      xSignals: [
        {
          actor: "Fed",
          topic: "rate guidance",
          summary: "No strong surprise in latest commentary",
          impact: "neutral",
          confidence: 0.58,
          sourceHint: "mock",
        },
      ],
      keyDrivers: ["mock_sentiment", "dry_run"],
      riskFlags: ["mock_data"],
    });
  }
}

export class RealGrokService implements GrokProvider {
  private readonly apiKey = process.env.GROK_API_KEY?.trim() || "";
  private readonly baseUrl = (process.env.GROK_BASE_URL || "https://api.x.ai/v1").replace(/\/$/, "");
  private readonly model = process.env.GROK_MODEL || "grok-3-mini";
  private readonly timeoutMs = Number(process.env.GROK_TIMEOUT_MS || 15000);

  async ask(prompt: string): Promise<string> {
    if (!this.apiKey) {
      throw new Error("GROK_API_KEY is missing. Set GROK_API_KEY to call Grok API.");
    }

    const body: ChatCompletionRequest = {
      model: this.model,
      messages: [
        {
          role: "system",
          content: "You are a trading sentiment assistant for XAUUSD. Return strict JSON only.",
        },
        { role: "user", content: prompt },
      ],
      temperature: 0.1,
      max_tokens: 300,
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const json = (await res.json()) as ChatCompletionResponse;

      if (!res.ok) {
        const message = json?.error?.message || `HTTP ${res.status}`;
        throw new Error(`Grok API error: ${message}`);
      }

      const content = json?.choices?.[0]?.message?.content?.trim();
      if (!content) {
        throw new Error("Grok API returned empty content.");
      }

      return content;
    } catch (error: any) {
      if (error?.name === "AbortError") {
        throw new Error(`Grok API timeout after ${this.timeoutMs}ms`);
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
}

export class GrokService {
  static fromEnv(): GrokProvider {
    const provider = (process.env.GROK_PROVIDER || "real").toLowerCase();
    if (provider === "mock") return new MockGrokService();
    return new RealGrokService();
  }
}
