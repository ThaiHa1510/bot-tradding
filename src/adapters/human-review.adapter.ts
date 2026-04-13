export type HumanReviewRequest = {
  runId: string;
  symbol: string;
  action: "BUY" | "SELL" | "HOLD";
  confidence: number;
  reason: string;
  riskLevel?: "LOW" | "MEDIUM" | "HIGH";
  forceRequired?: boolean;
  forceReason?: string;
};

export type HumanReviewResult = {
  required: boolean;
  approved: boolean;
  reason: string;
};

export interface HumanReviewAdapter {
  review(req: HumanReviewRequest): Promise<HumanReviewResult>;
}

export class MockHumanReviewAdapter implements HumanReviewAdapter {
  private readonly mode = (process.env.HUMAN_REVIEW_MODE || "auto").toLowerCase();
  private readonly threshold = Number(process.env.HUMAN_REVIEW_CONFIDENCE_THRESHOLD || 0.62);
  private readonly defaultDecision = (
    process.env.HUMAN_REVIEW_DEFAULT_DECISION || "reject"
  ).toLowerCase();

  async review(req: HumanReviewRequest): Promise<HumanReviewResult> {
    const forced = req.forceRequired === true;
    const required = forced || req.confidence < this.threshold || req.riskLevel === "HIGH";

    if (!required) {
      return {
        required: false,
        approved: true,
        reason: "review_not_required",
      };
    }

    if (this.mode === "auto") {
      return {
        required: true,
        approved: true,
        reason: forced
          ? `auto_mode_auto_approved_forced:${req.forceReason || "policy_required"}`
          : "auto_mode_auto_approved",
      };
    }

    const approved = this.defaultDecision === "approve";
    return {
      required: true,
      approved,
      reason: forced
        ? approved
          ? `forced_required_mode_default_approve:${req.forceReason || "policy_required"}`
          : `forced_required_mode_default_reject:${req.forceReason || "policy_required"}`
        : approved
          ? "required_mode_default_approve"
          : "required_mode_default_reject",
    };
  }
}

export class HttpHumanReviewAdapter implements HumanReviewAdapter {
  private readonly baseUrl = (process.env.HUMAN_REVIEW_API_BASE_URL || "").replace(/\/$/, "");
  private readonly apiKey = process.env.HUMAN_REVIEW_API_KEY || "";

  private ensureConfig() {
    if (!this.baseUrl) {
      throw new Error("HUMAN_REVIEW_API_BASE_URL is missing for HttpHumanReviewAdapter");
    }
  }

  async review(req: HumanReviewRequest): Promise<HumanReviewResult> {
    this.ensureConfig();

    const res = await fetch(`${this.baseUrl}/review`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body: JSON.stringify(req),
    });

    if (!res.ok) {
      throw new Error(`Human review HTTP ${res.status}`);
    }

    return (await res.json()) as HumanReviewResult;
  }
}
