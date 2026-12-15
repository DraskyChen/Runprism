import { describe, expect, it, vi } from "vitest";

import type { HumanPrincipal } from "../src/application/auth.js";
import {
  CandidateNotFoundError,
  CandidateValidationError,
  createCandidateService,
  type CandidateRepository,
} from "../src/application/candidates.js";
import type { TraceCandidate } from "@runprism/contracts";

const principal: HumanPrincipal = {
  subject: "reviewer-1",
  displayName: "Reviewer One",
  email: null,
  role: "reviewer",
};

describe("candidate service", () => {
  it("returns database counts and a cursor page", async () => {
    const list = vi.fn().mockResolvedValue({
      counts: {
        active: 2,
        negativeFeedback: 1,
        reviewOpen: 1,
        runtimeFailure: 1,
        evaluationFailed: 1,
        evaluationBlocked: 0,
        dismissed: 1,
      },
      total: 2,
      items: [
        candidate({
          traceId: "trace-1",
          reasons: ["negative_feedback", "review_open"],
        }),
      ],
      nextCursor: {
        startedAt: "2026-11-24T09:00:00.000Z",
        traceId: "trace-1",
      },
    });
    const service = createCandidateService(repository({ list }), {
      now: () => new Date("2026-11-24T10:00:00.000Z"),
      windowHours: 720,
    });

    const result = await service.list({
      filter: "negative_feedback",
      search: "refund",
      limit: 1,
    });

    expect(list).toHaveBeenCalledWith({
      projectId: "00000000-0000-4000-8000-000000000001",
      startedAfter: "2026-10-25T10:00:00.000Z",
      filter: "negative_feedback",
      search: "refund",
      limit: 1,
    });
    expect(result.total).toBe(2);
    expect(result.counts).toEqual({
      active: 2,
      negativeFeedback: 1,
      reviewOpen: 1,
      runtimeFailure: 1,
      evaluationFailed: 1,
      evaluationBlocked: 0,
      dismissed: 1,
    });
    expect(result.nextCursor).not.toBeNull();
  });

  it("rejects unknown filters and malformed cursors", async () => {
    const service = createCandidateService(repository());
    await expect(
      service.list({ filter: "unknown" as "active" }),
    ).rejects.toBeInstanceOf(CandidateValidationError);
    await expect(
      service.list({ cursor: "not-a-cursor" }),
    ).rejects.toBeInstanceOf(CandidateValidationError);
  });

  it("normalizes and validates time window and run-scope filters", async () => {
    const list = vi.fn().mockResolvedValue({
      counts: {
        active: 1,
        negativeFeedback: 0,
        reviewOpen: 0,
        runtimeFailure: 1,
        evaluationFailed: 0,
        evaluationBlocked: 0,
        dismissed: 0,
      },
      total: 1,
      items: [],
      nextCursor: null,
    });
    const service = createCandidateService(repository({ list }), {
      now: () => new Date("2026-11-24T10:00:00.000Z"),
      windowHours: 720,
    });

    const result = await service.list({
      filter: "runtime_failure",
      startedAfter: "2026-11-23T10:00:00.000Z",
      startedBefore: "2026-11-24T10:00:00.000Z",
      environment: "prod",
      appName: " support-agent ",
      serviceVersion: " 1.4.0 ",
    });

    expect(list).toHaveBeenCalledWith({
      projectId: "00000000-0000-4000-8000-000000000001",
      startedAfter: "2026-11-23T10:00:00.000Z",
      startedBefore: "2026-11-24T10:00:00.000Z",
      environment: "prod",
      appName: "support-agent",
      serviceVersion: "1.4.0",
      filter: "runtime_failure",
      limit: 50,
    });
    expect(result.startedAfter).toBe("2026-11-23T10:00:00.000Z");
    expect(result.startedBefore).toBe("2026-11-24T10:00:00.000Z");

    await expect(
      service.list({
        startedAfter: "2026-11-24T10:00:00.000Z",
        startedBefore: "2026-11-23T10:00:00.000Z",
      }),
    ).rejects.toBeInstanceOf(CandidateValidationError);
    await expect(
      service.list({ startedAfter: "not-a-timestamp" }),
    ).rejects.toBeInstanceOf(CandidateValidationError);
    await expect(
      service.list({ environment: "invalid-env" }),
    ).rejects.toBeInstanceOf(CandidateValidationError);
  });

  it("records dismissals and restorations with the acting reviewer", async () => {
    const dismiss = vi.fn().mockResolvedValue(true);
    const restore = vi.fn().mockResolvedValue(true);
    const service = createCandidateService(
      repository({ dismiss, restore }),
      { now: () => new Date("2026-11-24T10:00:00.000Z") },
    );

    await expect(
      service.dismiss(" trace-1 ", principal, { reason: " duplicate " }),
    ).resolves.toEqual({ traceId: "trace-1", dismissed: true });
    expect(dismiss).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000001",
      "trace-1",
      principal,
      "duplicate",
      new Date("2026-11-24T10:00:00.000Z"),
    );

    await expect(service.restore("trace-1")).resolves.toEqual({
      traceId: "trace-1",
      dismissed: false,
    });

    const missing = createCandidateService(
      repository({ dismiss: vi.fn().mockResolvedValue(false) }),
    );
    await expect(
      missing.dismiss("missing", principal, {}),
    ).rejects.toBeInstanceOf(CandidateNotFoundError);
  });
});

function repository(
  overrides: Partial<CandidateRepository> = {},
): CandidateRepository {
  return {
    list: async () => ({
      counts: {
        active: 0,
        negativeFeedback: 0,
        reviewOpen: 0,
        runtimeFailure: 0,
        evaluationFailed: 0,
        evaluationBlocked: 0,
        dismissed: 0,
      },
      total: 0,
      items: [],
      nextCursor: null,
    }),
    dismiss: async () => true,
    restore: async () => true,
    ...overrides,
  };
}

function candidate(
  overrides: Partial<TraceCandidate> = {},
): TraceCandidate {
  return {
    traceId: "trace-1",
    runName: "refund-agent",
    sessionId: null,
    appName: "refund-app",
    serviceVersion: "1.0.0",
    taskType: "refund",
    model: "deepseek-flash",
    promptVersion: "refund-v1",
    evalCaseId: "refund-case-1",
    environment: "test",
    runStatus: "success",
    latencyMs: 100,
    costMicros: 1000,
    inputTokens: 10,
    outputTokens: 5,
    stepCount: 2,
    toolErrorCount: 0,
    reviewStatus: "unreviewed",
    startedAt: "2026-11-24T09:00:00.000Z",
    ingestState: "sealed_complete",
    reasons: ["negative_feedback"],
    feedbackTypes: ["thumbs_down"],
    reviewIssueArea: null,
    evaluationFailureCount: 0,
    evaluationBlockedCount: 0,
    datasetCount: 0,
    datasetEligible: true,
    dismissedAt: null,
    dismissedBy: null,
    ...overrides,
  };
}
