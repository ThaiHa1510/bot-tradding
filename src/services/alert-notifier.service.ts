import axios from "axios";

export type ReliabilityAlertLevel = "warning" | "critical";

export type ReliabilityAlertPayload = {
  id: string;
  level: ReliabilityAlertLevel;
  title: string;
  message: string;
  context?: Record<string, any>;
  ts: string;
};

type AlertNotifierConfig = {
  enabled: boolean;
  telegramBotToken: string;
  telegramChatId: string;
  slackWebhookUrl: string;
  webhookUrl: string;
  timeoutMs: number;
};

function toBool(v: string | undefined, fallback: boolean): boolean {
  if (v == null || v === "") return fallback;
  const x = String(v).trim().toLowerCase();
  if (x === "true" || x === "1" || x === "yes") return true;
  if (x === "false" || x === "0" || x === "no") return false;
  return fallback;
}

function toPosInt(v: string | undefined, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.floor(n);
}

export class AlertNotifierService {
  constructor(private readonly config: AlertNotifierConfig) {}

  static fromEnv(): AlertNotifierService {
    return new AlertNotifierService({
      enabled: toBool(process.env.RELIABILITY_ALERTS_ENABLED, false),
      telegramBotToken: process.env.TELEGRAM_BOT_TOKEN?.trim() || "",
      telegramChatId: process.env.TELEGRAM_CHAT_ID?.trim() || "",
      slackWebhookUrl: process.env.SLACK_WEBHOOK_URL?.trim() || "",
      webhookUrl: process.env.RELIABILITY_ALERT_WEBHOOK_URL?.trim() || "",
      timeoutMs: toPosInt(process.env.RELIABILITY_ALERT_TIMEOUT_MS, 3000),
    });
  }

  isEnabled(): boolean {
    return this.config.enabled;
  }

  async send(alert: ReliabilityAlertPayload): Promise<{
    delivered: boolean;
    channels: string[];
    errors: string[];
  }> {
    if (!this.config.enabled) {
      return { delivered: false, channels: [], errors: ["alerts_disabled"] };
    }

    const channels: string[] = [];
    const errors: string[] = [];

    const message = `[${alert.level.toUpperCase()}] ${alert.title}\n${alert.message}\n${alert.ts}`;

    if (this.config.telegramBotToken && this.config.telegramChatId) {
      try {
        await axios.post(
          `https://api.telegram.org/bot${this.config.telegramBotToken}/sendMessage`,
          {
            chat_id: this.config.telegramChatId,
            text: message,
          },
          { timeout: this.config.timeoutMs },
        );
        channels.push("telegram");
      } catch (error: any) {
        errors.push(`telegram:${error?.message || "unknown_error"}`);
      }
    }

    if (this.config.slackWebhookUrl) {
      try {
        await axios.post(
          this.config.slackWebhookUrl,
          {
            text: message,
            alert,
          },
          { timeout: this.config.timeoutMs },
        );
        channels.push("slack");
      } catch (error: any) {
        errors.push(`slack:${error?.message || "unknown_error"}`);
      }
    }

    if (this.config.webhookUrl) {
      try {
        await axios.post(
          this.config.webhookUrl,
          {
            kind: "reliability_alert",
            alert,
          },
          { timeout: this.config.timeoutMs },
        );
        channels.push("webhook");
      } catch (error: any) {
        errors.push(`webhook:${error?.message || "unknown_error"}`);
      }
    }

    return {
      delivered: channels.length > 0,
      channels,
      errors,
    };
  }
}
