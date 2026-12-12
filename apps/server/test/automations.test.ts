import { describe, expect, it, vi } from "vitest";

import type { HumanPrincipal } from "../src/application/auth.js";
import {
  AutomationPermissionError,
  AutomationValidationError,
  createAutomationService,
  normalizeAutomationSelector,
  type AutomationRepository,
} from "../src/application/automations.js";

const evaluatorId = "00000000-0000-4000-8000-000000000020";
const automationId = "00000000-0000-4000-8000-000000000030";

const principal: HumanPrincipal = {
  subject: "reviewer-1",
  displayName: "Reviewer One",
  email: null,
  role: "reviewer",
};

describe("automation service", () => {
  it("normalizes selector fields and saves a realtime rule", async () => {
    const upsert = vi.fn().mockResolvedValue(automation());
    const service = createAutomationService(
      repository({
        getEvaluator: vi.fn().mockResolvedValue(ruleEvaluator()),
        upsert,
      }),
    );

    await service.upsert(principal, {
      evaluatorId,
      selector: {
        appName: " support-agent ",
        environment: "prod",
        runStatus: "failed",
      },
      sampleRate: 0.1,
    });

    expect(upsert).toHaveBeenCalledWith({
      projectId: "00000000-0000-4000-8000-000000000001",
      principal,
      evaluator: ruleEvaluator(),
      selector: {
        appName: "support-agent",
        environment: "prod",
        runStatus: "failed",
      },
      targetType: "trace",
      spanSelector: {},
      sampleRate: 0.1,
      enabled: true,
    });
  });

  it("requires admin access for an LLM judge automation", async () => {
    const service = createAutomationService(
      repository({
        getEvaluator: vi.fn().mockResolvedValue(judgeEvaluator()),
      }),
      { judgeEnabled: true },
    );

    await expect(
      service.upsert(principal, {
        evaluatorId,
        selector: {},
        sampleRate: 1,
      }),
    ).rejects.toBeInstanceOf(AutomationPermissionError);
  });

  it("rejects invalid sampling and unsupported run statuses", () => {
    expect(() =>
      normalizeAutomationSelector({
        runStatus: "invalid" as never,
      }),
    ).toThrow(AutomationValidationError);

    const service = createAutomationService(
      repository({
        getEvaluator: vi.fn().mockResolvedValue(ruleEvaluator()),
      }),
    );
    return expect(
      service.upsert(principal, {
        evaluatorId,
        selector: {},
        sampleRate: 2,
      }),
    ).rejects.toBeInstanceOf(AutomationValidationError);
  });

  it("does not allow exact match without an expected output", async () => {
    const service = createAutomationService(
      repository({
        getEvaluator: vi.fn().mockResolvedValue({
          ...ruleEvaluator(),
          evaluator: {
            name: "exact",
            version: 1,
            kind: "exact",
            config: {},
          },
        }),
      }),
    );

    await expect(
      service.upsert(principal, {
        evaluatorId,
        selector: {},
        sampleRate: 1,
      }),
    ).rejects.toBeInstanceOf(AutomationValidationError);
  });

  it("queues a bounded historical backfill", async () => {
    const backfill = vi.fn().mockResolvedValue(12);
    const service = createAutomationService(
      repository({
        list: vi.fn().mockResolvedValue([automation()]),
        backfill,
      }),
      { now: () => new Date("2026-12-03T10:00:00.000Z") },
    );

    await expect(
      service.backfill(principal, automationId, {}),
    ).resolves.toEqual({ automationId, queued: 12 });

    expect(backfill).toHaveBeenCalledWith({
      projectId: "00000000-0000-4000-8000-000000000001",
      automationId,
      startedAfter: new Date("2026-11-26T10:00:00.000Z"),
      startedBefore: new Date("2026-12-03T10:00:00.000Z"),
    });
  });

  it("adds a deep review rule after a realtime failure", async () => {
    const upsertDeepReviewRule = vi.fn().mockResolvedValue({
      ruleId: "00000000-0000-4000-8000-000000000040",
      sourceAutomationId: automationId,
      evaluatorId: "00000000-0000-4000-8000-000000000021",
      evaluatorName: "correctness",
      evaluatorVersion: 1,
      evaluatorKind: "llm_judge",
      triggerOn: "failed",
      sampleRate: 1,
      enabled: true,
      createdAt: "2026-12-03T09:00:00.000Z",
    });
    const service = createAutomationService(
      repository({
        list: vi.fn().mockResolvedValue([automation()]),
        getEvaluator: vi.fn().mockResolvedValue({
          ...judgeEvaluator(),
          evaluatorId: "00000000-0000-4000-8000-000000000021",
        }),
        upsertDeepReviewRule,
      }),
      { judgeEnabled: true },
    );

    await service.createDeepReviewRule(
      { ...principal, role: "admin" },
      {
        sourceAutomationId: automationId,
        evaluatorId: "00000000-0000-4000-8000-000000000021",
        triggerOn: "failed",
        sampleRate: 1,
      },
    );

    expect(upsertDeepReviewRule).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceAutomationId: automationId,
        triggerOn: "failed",
        sampleRate: 1,
      }),
    );
  });

  it("normalizes a span target and estimates preview volume", async () => {
    const preview = vi.fn().mockResolvedValue({
      matched: 100,
      eligible: 90,
      sampled: 9,
      estimatedJudgeCostMicros: null,
    });
    const service = createAutomationService(
      repository({
        getEvaluator: vi.fn().mockResolvedValue(ruleEvaluator()),
        preview,
      }),
    );

    await expect(
      service.preview(principal, {
        evaluatorId,
        targetType: "span",
        spanSelector: { spanType: "llm.call", status: "ERROR" },
        selector: {},
        sampleRate: 0.1,
      }),
    ).resolves.toEqual({
      matched: 100,
      eligible: 90,
      sampled: 9,
      estimatedJudgeCostMicros: null,
    });

    expect(preview).toHaveBeenCalledWith({
      projectId: "00000000-0000-4000-8000-000000000001",
      evaluatorId,
      targetType: "span",
      spanSelector: { spanType: "llm.call", status: "ERROR" },
      selector: {},
      sampleRate: 0.1,
    });
  });
});

function repository(
  overrides: Partial<AutomationRepository> = {},
): AutomationRepository {
  return {
    list: vi.fn().mockResolvedValue([]),
    getEvaluator: vi.fn().mockResolvedValue(null),
    upsert: vi.fn(),
    setEnabled: vi.fn(),
    backfill: vi.fn(),
    listDeepReviewRules: vi.fn().mockResolvedValue([]),
    upsertDeepReviewRule: vi.fn(),
    deleteDeepReviewRule: vi.fn(),
    preview: vi.fn(),
    listExecutions: vi.fn().mockResolvedValue([]),
    retryExecution: vi.fn(),
    ...overrides,
  };
}

function ruleEvaluator() {
  return {
    evaluatorId,
    evaluator: {
      name: "valid-json",
      version: 1,
      kind: "json_valid" as const,
      config: {},
    },
    createdBy: "Reviewer One",
    createdAt: "2026-12-03T09:00:00.000Z",
  };
}

function judgeEvaluator() {
  return {
    evaluatorId,
    evaluator: {
      name: "correctness",
      version: 1,
      kind: "llm_judge" as const,
      config: {
        model: "deepseek-flash",
        rubric: "Return a grounded correctness decision.",
        allowExternalContent: true as const,
      },
    },
    createdBy: "Admin",
    createdAt: "2026-12-03T09:00:00.000Z",
  };
}

function automation() {
  return {
    automationId,
    evaluatorId,
    evaluatorName: "valid-json",
    evaluatorVersion: 1,
    evaluatorKind: "json_valid" as const,
    mode: "realtime" as const,
    targetType: "trace" as const,
    spanSelector: {},
    selector: {},
    sampleRate: 1,
    enabled: true,
    lastScanAt: "2026-12-03T09:00:00.000Z",
    createdAt: "2026-12-03T09:00:00.000Z",
    stats: {
      pending: 0,
      running: 0,
      completed: 0,
      unscorable: 0,
      failed: 0,
      deepReviews: 0,
    },
  };
}
