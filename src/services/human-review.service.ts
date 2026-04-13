import {
  HttpHumanReviewAdapter,
  HumanReviewAdapter,
  HumanReviewRequest,
  HumanReviewResult,
  MockHumanReviewAdapter,
} from "../adapters/human-review.adapter";

export type { HumanReviewRequest, HumanReviewResult } from "../adapters/human-review.adapter";

export class HumanReviewService {
  constructor(private readonly adapter: HumanReviewAdapter = new MockHumanReviewAdapter()) {}

  static fromEnv(): HumanReviewService {
    const kind = (process.env.HUMAN_REVIEW_ADAPTER || "mock").toLowerCase();
    if (kind === "http") return new HumanReviewService(new HttpHumanReviewAdapter());
    return new HumanReviewService(new MockHumanReviewAdapter());
  }

  async review(req: HumanReviewRequest): Promise<HumanReviewResult> {
    return this.adapter.review(req);
  }
}
