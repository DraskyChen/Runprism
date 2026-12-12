import type {
  HumanReviewJudgmentRequest,
  ReviewIssueArea,
  ReviewItem,
  ReviewStatus,
  ReviewWriteRequest,
} from "@runprism/contracts";

import type { HumanPrincipal } from "./auth.js";
import { DEFAULT_PROJECT_ID } from "./projects.js";

export interface ReviewRepository {
  create(
    projectId: string,
    traceId: string,
    principal: HumanPrincipal,
    input: NormalizedReview,
  ): Promise<ReviewItem>;
}

export interface ReviewService {
  create(
    traceId: string,
    principal: HumanPrincipal,
    input: ReviewWriteRequest,
    projectId?: string,
  ): Promise<ReviewItem>;
}

export interface NormalizedReview {
  status: ReviewStatus;
  issueArea: ReviewIssueArea | null;
  comment: string | null;
  humanJudgment: HumanReviewJudgmentRequest | null;
}

export class ReviewValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReviewValidationError";
  }
}

export class ReviewTraceNotFoundError extends Error {
  constructor() {
    super("Trace not found");
    this.name = "ReviewTraceNotFoundError";
  }
}

const REVIEW_STATUSES = new Set<ReviewStatus>([
  "open",
  "resolved",
  "ignored",
]);
const ISSUE_AREAS = new Set<ReviewIssueArea>([
  "prompt",
  "model",
  "tool",
  "retrieval",
  "data",
  "infrastructure",
  "other",
]);
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createReviewService(
  repository: ReviewRepository,
): ReviewService {
  return {
    async create(
      traceId,
      principal,
      input,
      projectId = DEFAULT_PROJECT_ID,
    ) {
      const normalizedTraceId = traceId.trim();
      if (normalizedTraceId === "" || normalizedTraceId.length > 256) {
        throw new ReviewValidationError("Invalid traceId");
      }
      if (!REVIEW_STATUSES.has(input.status)) {
        throw new ReviewValidationError("Invalid review status");
      }
      if (input.issueArea !== undefined && !ISSUE_AREAS.has(input.issueArea)) {
        throw new ReviewValidationError("Invalid issueArea");
      }
      const comment = input.comment?.trim() ?? "";
      if (comment.length > 4000) {
        throw new ReviewValidationError(
          "comment must be at most 4000 characters",
        );
      }
      const humanJudgment = normalizeHumanJudgment(input.humanJudgment);
      return repository.create(
        projectId,
        normalizedTraceId,
        principal,
        {
          status: input.status,
          issueArea: input.issueArea ?? null,
          comment: comment === "" ? null : comment,
          humanJudgment,
        },
      );
    },
  };
}

function normalizeHumanJudgment(
  input: HumanReviewJudgmentRequest | undefined,
): HumanReviewJudgmentRequest | null {
  if (input === undefined) {
    return null;
  }
  if (typeof input !== "object" || input === null) {
    throw new ReviewValidationError("humanJudgment must be an object");
  }
  if (!UUID_PATTERN.test(input.evaluatorVersionId)) {
    throw new ReviewValidationError(
      "humanJudgment.evaluatorVersionId must be a UUID",
    );
  }
  if (
    typeof input.score !== "number" ||
    !Number.isFinite(input.score) ||
    input.score < 0 ||
    input.score > 1
  ) {
    throw new ReviewValidationError(
      "humanJudgment.score must be between 0 and 1",
    );
  }
  return {
    evaluatorVersionId: input.evaluatorVersionId,
    score: input.score,
  };
}
