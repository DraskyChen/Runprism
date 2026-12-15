import { createHash } from "node:crypto";
import { Readable } from "node:stream";

import type { ExperimentDetail } from "@runprism/contracts";
import { describe, expect, it, vi } from "vitest";

import type { HumanPrincipal } from "../src/application/auth.js";
import {
  EvaluationComparisonError,
  EvaluationPermissionError,
  EvaluationValidationError,
  createEvaluationService,
  normalizeEvaluationCreate,
  type EvaluationRepository,
} from "../src/application/evaluations.js";

const principal: HumanPrincipal = {
  subject: "reviewer-1",
  displayName: "Reviewer One",
  email: null,
  role: "reviewer",
};

describe("evaluation service", () => {
  it("creates one experiment request with multiple evaluator versions", async () => {
    const createExperiment = vi.fn().mockResolvedValue({
      ...experimentDetail(),
    });
    const evaluations = createEvaluationService(
      repository({ createExperiment }),
    );

    await evaluations.createExperiment(principal, {
      name: " release comparison ",
      datasetRevisionId: "00000000-0000-4000-8000-000000000001",
      evaluatorIds: [
        "00000000-0000-4000-8000-000000000010",
        "00000000-0000-4000-8000-000000000011",
        "00000000-0000-4000-8000-000000000012",
      ],
      traceSelector: {
        promptVersion: " prompt-v3 ",
      },
    });

    expect(createExperiment).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000001",
      principal,
      expect.objectContaining({
        name: "release comparison",
        evaluatorIds: [
          "00000000-0000-4000-8000-000000000010",
          "00000000-0000-4000-8000-000000000011",
          "00000000-0000-4000-8000-000000000012",
        ],
        traceSelector: expect.objectContaining({
          promptVersion: "prompt-v3",
        }),
      }),
    );
  });

  it("normalizes and fingerprints an immutable prompt snapshot", async () => {
    const promptContent =
      "You are a support agent.\nUse only the supplied evidence.\n";
    const createExperiment = vi.fn().mockResolvedValue({
      ...experimentDetail(),
    });
    const evaluations = createEvaluationService(
      repository({ createExperiment }),
    );

    await evaluations.createExperiment(principal, {
      name: "prompt-variant",
      datasetRevisionId: "00000000-0000-4000-8000-000000000001",
      evaluatorIds: ["00000000-0000-4000-8000-000000000010"],
      traceSelector: {},
      prompt: {
        name: " support-agent ",
        content: promptContent,
      },
    });

    expect(createExperiment).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000001",
      principal,
      expect.objectContaining({
        prompt: {
          name: "support-agent",
          content: promptContent,
          contentHash: createHash("sha256")
            .update(promptContent, "utf8")
            .digest("hex"),
        },
      }),
    );
  });

  it("compares 2-5 experiments with score deltas, cases, and prompt snapshots", async () => {
    const baseline = experimentDetail({
      experimentId: "00000000-0000-4000-8000-000000000040",
      name: "baseline",
      evaluations: [
        evaluationDetail({
          evaluatorName: "quality",
          averageScore: 0.5,
          scoredCases: 2,
          passedCases: 1,
          cases: [
            evaluationCase(0.25, false, 100, 50, { caseId: "case-1" }),
            evaluationCase(0.75, true, 90, 40, { caseId: "case-2" }),
          ],
        }),
      ],
      promptSnapshot: promptSnapshot("baseline prompt"),
    });
    const candidate = experimentDetail({
      experimentId: "00000000-0000-4000-8000-000000000041",
      name: "candidate",
      evaluations: [
        evaluationDetail({
          evaluatorName: "quality",
          averageScore: 0.75,
          scoredCases: 2,
          passedCases: 2,
          cases: [
            evaluationCase(0.5, false, 80, 45, { caseId: "case-1" }),
            evaluationCase(1, true, 70, 35, { caseId: "case-2" }),
          ],
        }),
      ],
      promptSnapshot: promptSnapshot("candidate prompt"),
    });
    const safety = experimentDetail({
      experimentId: "00000000-0000-4000-8000-000000000042",
      name: "safety variant",
      evaluations: [
        evaluationDetail({
          evaluatorName: "safety",
          averageScore: 0.8,
          scoredCases: 1,
          passedCases: 1,
          cases: [evaluationCase(0.8, true, 60, 30, { caseId: "case-1" })],
        }),
      ],
      promptSnapshot: promptSnapshot("safety prompt"),
    });
    const experiments = new Map(
      [baseline, candidate, safety].map((experiment) => [
        experiment.experimentId,
        experiment,
      ]),
    );
    const evaluations = createEvaluationService(
      repository({
        getExperimentForProject: vi.fn(
          async (_projectId: string, id: string) =>
            experiments.get(id) ?? null,
        ),
      }),
    );

    const comparison = await evaluations.compareExperiments([
      baseline.experimentId,
      candidate.experimentId,
      safety.experimentId,
    ]);

    expect(comparison.experiments.map((experiment) => experiment.name)).toEqual(
      ["baseline", "candidate", "safety variant"],
    );
    expect(comparison.scores).toEqual([
      expect.objectContaining({
        name: "quality",
        experimentMeans: [0.5, 0.75, null],
        experimentPassRates: [0.5, 1, null],
        deltas: [null, 0.25, null],
      }),
      expect.objectContaining({
        name: "safety",
        experimentMeans: [null, null, 0.8],
        experimentPassRates: [null, null, 1],
        deltas: [null, null, null],
      }),
    ]);
    expect(comparison.cases.find((item) => item.caseId === "case-1")).toEqual({
      caseId: "case-1",
      results: [
        expect.objectContaining({
          experimentId: baseline.experimentId,
          evaluatorName: "quality",
          score: 0.25,
        }),
        expect.objectContaining({
          experimentId: candidate.experimentId,
          evaluatorName: "quality",
          score: 0.5,
        }),
        expect.objectContaining({
          experimentId: safety.experimentId,
          evaluatorName: "safety",
          score: 0.8,
        }),
      ],
    });
    expect(
      comparison.promptSnapshots.map((snapshot) => snapshot?.content),
    ).toEqual(["baseline prompt", "candidate prompt", "safety prompt"]);
  });

  it("rejects invalid comparison IDs and reports structured revision mismatch without throwing", async () => {
    const getExperimentForProject = vi.fn(async (_projectId: string, id: string) =>
      experimentDetail({
        experimentId: id,
        datasetRevisionId:
          id === "00000000-0000-4000-8000-000000000052"
            ? "00000000-0000-4000-8000-000000000002"
            : "00000000-0000-4000-8000-000000000001",
      }),
    );
    const evaluations = createEvaluationService(
      repository({ getExperimentForProject }),
    );

    await expect(
      evaluations.compareExperiments(undefined),
    ).rejects.toBeInstanceOf(EvaluationComparisonError);
    await expect(
      evaluations.compareExperiments([
        "00000000-0000-4000-8000-000000000051",
        "00000000-0000-4000-8000-000000000051",
      ]),
    ).rejects.toBeInstanceOf(EvaluationComparisonError);
    await expect(
      evaluations.compareExperiments([
        "00000000-0000-4000-8000-000000000051",
        "not-an-experiment-id",
      ]),
    ).rejects.toBeInstanceOf(EvaluationComparisonError);

    const crossRevision = await evaluations.compareExperiments([
      "00000000-0000-4000-8000-000000000051",
      "00000000-0000-4000-8000-000000000052",
    ]);
    expect(crossRevision.comparability?.comparable).toBe(false);
    expect(crossRevision.comparability?.datasetRevisionMismatch).toBe(true);
    expect(
      crossRevision.scores.every((score) =>
        score.deltas.every((deltaValue) => deltaValue === null),
      ),
    ).toBe(true);
  });

  it("loads project-scoped experiment comparisons through the project repository", async () => {
    const baseline = experimentDetail({
      experimentId: "00000000-0000-4000-8000-000000000061",
    });
    const candidate = experimentDetail({
      experimentId: "00000000-0000-4000-8000-000000000062",
    });
    const getExperimentForProject = vi.fn(async (_projectId, id: string) =>
      id === baseline.experimentId ? baseline : candidate,
    );
    const evaluations = createEvaluationService(
      repository({ getExperimentForProject }),
    );

    const comparison = await evaluations.compareExperimentsForProject(
      "00000000-0000-4000-8000-000000000001",
      [baseline.experimentId, candidate.experimentId],
    );

    expect(comparison.experiments).toHaveLength(2);
    expect(getExperimentForProject).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000001",
      baseline.experimentId,
    );
  });

  it("normalizes a configurable score dimension", async () => {
    const createScoreConfig = vi.fn().mockResolvedValue({
      scoreConfigId: "00000000-0000-4000-8000-000000000030",
      name: "tool-success",
      dataType: "boolean",
      config: {},
      passThreshold: 1,
      createdBy: "Reviewer One",
      createdAt: "2026-12-10T00:00:00.000Z",
      updatedAt: "2026-12-10T00:00:00.000Z",
    });
    const evaluations = createEvaluationService(
      repository({ createScoreConfig }),
    );

    await evaluations.createScoreConfig(principal, {
      name: " tool-success ",
      dataType: "boolean",
      passThreshold: 1,
    });

    expect(createScoreConfig).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000001",
      principal,
      {
      name: "tool-success",
      dataType: "boolean",
      config: {},
      passThreshold: 1,
      },
    );
  });

  it("normalizes a bounded trace selector and evaluator version", () => {
    const normalized = normalizeEvaluationCreate(
      {
        datasetRevisionId: "00000000-0000-4000-8000-000000000001",
        evaluator: {
          name: " contains-refund ",
          version: 1,
          kind: "contains",
          config: { value: " refund ", ignoreCase: true },
        },
        traceSelector: {
          appName: " refund-agent ",
          promptVersion: " refund-v2 ",
          environment: "test",
          startedAfter: "2026-11-22T10:00:00.000Z",
          startedBefore: "2026-11-22T12:00:00.000Z",
        },
      },
      new Date("2026-11-22T13:00:00.000Z"),
    );

    expect(normalized).toEqual({
      datasetRevisionId: "00000000-0000-4000-8000-000000000001",
      evaluator: {
        name: "contains-refund",
        version: 1,
        kind: "contains",
        config: { value: "refund", ignoreCase: true },
      },
      traceSelector: {
        appName: "refund-agent",
        promptVersion: "refund-v2",
        environment: "test",
        startedAfter: "2026-11-22T10:00:00.000Z",
        startedBefore: "2026-11-22T12:00:00.000Z",
      },
      candidateSelections: new Map(),
    });
  });

  it("normalizes trajectory-aware rules and Judge options", () => {
    const normalized = normalizeEvaluationCreate(
      {
        datasetRevisionId: "00000000-0000-4000-8000-000000000001",
        evaluator: {
          name: "duplicate-tools",
          version: 1,
          kind: "max_duplicate_tool_calls",
          config: {
            maxRepeats: 2,
            toolName: " search_orders ",
          },
        },
        traceSelector: {},
      },
      new Date("2026-11-22T13:00:00.000Z"),
    );

    expect(normalized.evaluator).toMatchObject({
      kind: "max_duplicate_tool_calls",
      config: {
        maxRepeats: 2,
        toolName: "search_orders",
      },
    });
    expect(
      normalizeEvaluationCreate(
        {
          datasetRevisionId: "00000000-0000-4000-8000-000000000001",
          evaluator: {
            name: "trajectory-judge",
            version: 1,
            kind: "llm_judge",
            config: {
              model: "deepseek-flash",
              rubric:
                "Require a valid tool sequence and a grounded final answer.",
              allowExternalContent: true,
              includeTrajectory: true,
            },
          },
          traceSelector: {},
        },
        new Date("2026-11-22T13:00:00.000Z"),
      ).evaluator,
    ).toMatchObject({
      kind: "llm_judge",
      config: { includeTrajectory: true },
    });
  });

  it("loads project-scoped evaluator calibration", async () => {
    const getCalibration = vi.fn().mockResolvedValue({
      evaluatorId: "00000000-0000-4000-8000-000000000010",
      evaluatorName: "quality",
      evaluatorVersion: 1,
      evaluatorKind: "llm_judge",
      scoreConfigId: "00000000-0000-4000-8000-000000000020",
      scoreConfigName: "quality",
      passThreshold: 0.8,
      totalJudged: 4,
      agreed: 3,
      agreementRate: 0.75,
      confusionMatrix: {
        humanPassJudgePass: 2,
        humanPassJudgeFail: 0,
        humanFailJudgePass: 1,
        humanFailJudgeFail: 1,
      },
      disagreementSamples: [],
    });
    const evaluations = createEvaluationService(
      repository({ getCalibration }),
    );

    await expect(
      evaluations.getCalibration(
        "00000000-0000-4000-8000-000000000010",
        "00000000-0000-4000-8000-000000000001",
      ),
    ).resolves.toMatchObject({ agreementRate: 0.75, totalJudged: 4 });
    expect(getCalibration).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000010",
    );
  });

  it("applies a 24 hour candidate window by default", () => {
    const normalized = normalizeEvaluationCreate(
      {
        datasetRevisionId: "00000000-0000-4000-8000-000000000001",
        evaluator: {
          name: "valid-json",
          version: 1,
          kind: "json_valid",
          config: {},
        },
        traceSelector: {},
      },
      new Date("2026-11-22T13:00:00.000Z"),
    );

    expect(normalized.traceSelector).toEqual({
      startedAfter: "2026-11-21T13:00:00.000Z",
      startedBefore: "2026-11-22T13:00:00.000Z",
    });
  });

  it("rejects invalid regexes before persistence", () => {
    expect(() =>
      normalizeEvaluationCreate(
        {
          datasetRevisionId: "00000000-0000-4000-8000-000000000001",
          evaluator: {
            name: "bad-regex",
            version: 1,
            kind: "regex",
            config: { pattern: "(" },
          },
          traceSelector: {},
        },
        new Date(),
      ),
    ).toThrow(EvaluationValidationError);
  });

  it("lists and creates normalized evaluator templates", async () => {
    const template = {
      evaluatorId: "00000000-0000-4000-8000-000000000020",
      evaluator: {
        name: "contains-refund",
        version: 1,
        kind: "contains" as const,
        config: { value: "refund" },
      },
      createdBy: "Reviewer One",
      createdAt: "2026-11-24T10:00:00.000Z",
    };
    const listEvaluators = vi.fn().mockResolvedValue([template]);
    const createEvaluator = vi.fn().mockResolvedValue(template);
    const evaluations = createEvaluationService(
      repository({ listEvaluators, createEvaluator }),
    );

    await expect(evaluations.listEvaluators()).resolves.toEqual([template]);
    await evaluations.createEvaluator(principal, {
      evaluator: {
        name: " contains-refund ",
        version: 1,
        kind: "contains",
        config: { value: " refund " },
      },
    });

    expect(createEvaluator).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000001",
      principal,
      {
      name: "contains-refund",
      version: 1,
      kind: "contains",
      config: { value: "refund" },
      },
    );
  });

  it("delegates run creation with the requesting principal", async () => {
    const create = vi.fn().mockResolvedValue(evaluationDetail());
    const evaluations = createEvaluationService(
      repository({ create }),
      { now: () => new Date("2026-11-22T13:00:00.000Z") },
    );

    await evaluations.create(principal, {
      datasetRevisionId: "00000000-0000-4000-8000-000000000001",
      evaluator: {
        name: "exact",
        version: 1,
        kind: "exact",
        config: {},
      },
      traceSelector: {},
    });

    expect(create).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000001",
      principal,
      expect.objectContaining({
        datasetRevisionId: "00000000-0000-4000-8000-000000000001",
        traceSelector: {
          startedAfter: "2026-11-21T13:00:00.000Z",
          startedBefore: "2026-11-22T13:00:00.000Z",
        },
        candidateSelections: new Map(),
      }),
    );
  });

  it("normalizes explicit candidate selections and delegates preflight", async () => {
    const preflight = vi.fn().mockResolvedValue({
      datasetId: "00000000-0000-4000-8000-000000000003",
      datasetName: "Refund regressions",
      datasetRevisionId: "00000000-0000-4000-8000-000000000001",
      datasetRevision: 1,
      totalCases: 0,
      readyCases: 0,
      missingCases: 0,
      ambiguousCases: 0,
      cases: [],
    });
    const create = vi.fn().mockResolvedValue(evaluationDetail());
    const evaluations = createEvaluationService(
      repository({ create, preflight }),
      { now: () => new Date("2026-11-22T13:00:00.000Z") },
    );

    await evaluations.preflight({
      datasetRevisionId: "00000000-0000-4000-8000-000000000001",
      traceSelector: { promptVersion: " refund-v3 " },
    });
    await evaluations.create(principal, {
      datasetRevisionId: "00000000-0000-4000-8000-000000000001",
      evaluator: {
        name: "exact",
        version: 1,
        kind: "exact",
        config: {},
      },
      traceSelector: {},
      candidateSelections: [
        {
          caseId: " case-1 ",
          traceId: " trace-1 ",
        },
      ],
    });

    expect(preflight).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000001",
      {
        datasetRevisionId: "00000000-0000-4000-8000-000000000001",
        traceSelector: {
          promptVersion: "refund-v3",
          startedAfter: "2026-11-21T13:00:00.000Z",
          startedBefore: "2026-11-22T13:00:00.000Z",
        },
      },
    );
    expect(create).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000001",
      principal,
      expect.objectContaining({
        candidateSelections: new Map([["case-1", "trace-1"]]),
      }),
    );
  });

  it("evaluates a deterministic rule against one selected case", async () => {
    const loadTrialWork = vi.fn().mockResolvedValue({
      datasetRevisionId: "00000000-0000-4000-8000-000000000001",
      caseId: "refund-case-1",
      candidateTraceId: "trace-candidate-1",
      expectedOutputContentRef: "expected-content",
      candidateOutputContentRef: "candidate-content",
      latencyMs: 240,
      costMicros: 80,
      toolErrorCount: 0,
    });
    const get = vi.fn(async (contentId: string) => ({
      metadata: {
        contentId,
        objectKey: `content/${contentId}.txt`,
        ownerApp: "test",
        contentKind: "test",
        mediaType: "text/plain",
        captureMode: "full" as const,
        sizeBytes: 20,
        sha256: "hash",
        redactionRuleVersion: "v1",
        encryption: "managed",
        status: "available" as const,
        expiresAt: null,
      },
      body: Readable.from([
        Buffer.from(
          contentId === "expected-content"
            ? "Refund approved"
            : "The refund was approved.",
        ),
      ]),
    }));
    const evaluations = createEvaluationService(
      repository({ loadTrialWork }),
      { content: { get } },
    );

    const result = await evaluations.trial(principal, {
      datasetRevisionId: "00000000-0000-4000-8000-000000000001",
      caseId: "refund-case-1",
      candidateTraceId: "trace-candidate-1",
      evaluator: {
        name: "contains",
        version: 1,
        kind: "contains",
        config: { value: "approved", ignoreCase: true },
      },
    });

    expect(result).toMatchObject({
      status: "completed",
      score: 1,
      pass: true,
      latencyMs: 240,
      costMicros: 80,
    });
    expect(loadTrialWork).toHaveBeenCalledWith({
      projectId: "00000000-0000-4000-8000-000000000001",
      datasetRevisionId: "00000000-0000-4000-8000-000000000001",
      caseId: "refund-case-1",
      candidateTraceId: "trace-candidate-1",
    });
  });

  it("requires an enabled deployment and admin role for LLM Judge", async () => {
    const create = vi.fn().mockResolvedValue(evaluationDetail());
    const repository = { create };
    const disabled = createEvaluationService(repository, {
      judgeEnabled: false,
    });

    expect(() =>
      disabled.create(principal, {
        datasetRevisionId: "00000000-0000-4000-8000-000000000001",
        evaluator: judgeDefinition(),
        traceSelector: {},
      }),
    ).toThrow(EvaluationValidationError);

    const enabled = createEvaluationService(repository, {
      judgeEnabled: true,
    });
    expect(() =>
      enabled.create(principal, {
        datasetRevisionId: "00000000-0000-4000-8000-000000000001",
        evaluator: judgeDefinition(),
        traceSelector: {},
      }),
    ).toThrow(EvaluationPermissionError);

    await enabled.create(
      { ...principal, subject: "admin-1", role: "admin" },
      {
        datasetRevisionId: "00000000-0000-4000-8000-000000000001",
        evaluator: judgeDefinition(),
        traceSelector: {},
      },
    );
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("compares paired cases from the same evaluator version", async () => {
    const baseline = evaluationDetail({
      evaluationId: "00000000-0000-4000-8000-000000000010",
      status: "completed",
      passedCases: 0,
      scoredCases: 1,
      averageScore: 0.25,
      cases: [evaluationCase(0.25, false, 120, 100)],
    });
    const candidate = evaluationDetail({
      evaluationId: "00000000-0000-4000-8000-000000000011",
      status: "completed",
      passedCases: 1,
      scoredCases: 1,
      averageScore: 0.9,
      cases: [evaluationCase(0.9, true, 80, 70)],
    });
    const mismatched = evaluationDetail({
      evaluationId: "00000000-0000-4000-8000-000000000012",
      evaluatorVersion: 2,
    });
    const evaluations = createEvaluationService(
      repository({
        get: vi.fn(async (_projectId: string, id: string) => {
          if (id === baseline.evaluationId) {
            return baseline;
          }
          return id === candidate.evaluationId ? candidate : mismatched;
        }),
      }),
    );

    const comparison = await evaluations.compare(
      baseline.evaluationId,
      candidate.evaluationId,
    );

    expect(comparison).toMatchObject({
      pairedCases: 1,
      baselineOnlyCases: 0,
      candidateOnlyCases: 0,
      cases: [
        {
          caseId: "case-1",
          scoreDelta: 0.65,
          latencyDeltaMs: -40,
          costDeltaMicros: -30,
        },
      ],
    });

    await expect(
      evaluations.compare(
        baseline.evaluationId,
        mismatched.evaluationId,
      ),
    ).rejects.toBeInstanceOf(EvaluationComparisonError);
  });
});

function repository(
  overrides: Partial<EvaluationRepository> = {},
): EvaluationRepository {
  return {
    list: async () => [],
    listEvaluators: async () => [],
    createEvaluator: async (_principal, evaluator) => ({
      evaluatorId: "00000000-0000-4000-8000-000000000020",
      evaluator,
      createdBy: "Reviewer One",
      createdAt: "2026-11-24T10:00:00.000Z",
    }),
    get: async () => null,
    loadTrialWork: async () => null,
    preflight: async () => ({
      datasetId: "00000000-0000-4000-8000-000000000003",
      datasetName: "Refund regressions",
      datasetRevisionId: "00000000-0000-4000-8000-000000000001",
      datasetRevision: 1,
      totalCases: 0,
      readyCases: 0,
      missingCases: 0,
      ambiguousCases: 0,
      cases: [],
    }),
    create: async () => evaluationDetail(),
    cancel: async () => evaluationDetail(),
    listScoreConfigs: async () => [],
    createScoreConfig: async (_principal, input) => ({
      scoreConfigId: "00000000-0000-4000-8000-000000000030",
      ...input,
      config: input.config,
      createdBy: "Reviewer One",
      createdAt: "2026-12-10T00:00:00.000Z",
      updatedAt: "2026-12-10T00:00:00.000Z",
    }),
    listExperiments: async () => [],
    getExperiment: async () => null,
    getExperimentForProject: async () => null,
    createExperiment: async () => experimentDetail(),
    ...overrides,
  };
}

function experimentDetail(
  overrides: Partial<ExperimentDetail> = {},
): ExperimentDetail {
  return {
    experimentId: "00000000-0000-4000-8000-000000000040",
    name: "release comparison",
    datasetId: "00000000-0000-4000-8000-000000000003",
    datasetName: "Refund regressions",
    datasetRevisionId: "00000000-0000-4000-8000-000000000001",
    datasetRevision: 1,
    promptVersion: "prompt-v3",
    serviceVersion: null,
    status: "queued" as const,
    evaluatorCount: 3,
    totalCases: 3,
    scoredCases: 0,
    passedCases: 0,
    failedCases: 0,
    requestedBy: "Reviewer One",
    createdAt: "2026-12-10T00:00:00.000Z",
    completedAt: null,
    promptSnapshot: null,
    traceSelector: {},
    evaluations: [],
    ...overrides,
  };
}

function promptSnapshot(content: string) {
  return {
    name: "support-agent",
    contentHash: createHash("sha256").update(content).digest("hex"),
    content,
    createdAt: "2026-12-10T00:00:00.000Z",
  };
}

function judgeDefinition() {
  return {
    name: "quality-judge",
    version: 1,
    kind: "llm_judge" as const,
    config: {
      model: "deepseek-flash",
      rubric: "Pass when the answer is complete and grounded in the input.",
      allowExternalContent: true as const,
      temperature: 0,
    },
  };
}

function evaluationDetail(
  overrides: Partial<ReturnType<typeof baseEvaluationDetail>> = {},
) {
  return {
    ...baseEvaluationDetail(),
    ...overrides,
  };
}

function baseEvaluationDetail() {
  return {
    evaluationId: "00000000-0000-4000-8000-000000000002",
    datasetId: "00000000-0000-4000-8000-000000000003",
    datasetName: "Refund regressions",
    datasetRevisionId: "00000000-0000-4000-8000-000000000001",
    datasetRevision: 1,
    evaluatorName: "exact",
    evaluatorVersion: 1,
    evaluatorKind: "exact" as const,
    evaluator: {
      name: "exact",
      version: 1,
      kind: "exact" as const,
      config: {},
    },
    candidateAppName: "refund-agent" as string | null,
    candidatePromptVersion: "refund-v2" as string | null,
    candidateServiceVersion: "1.4.0" as string | null,
    candidateEnvironment: "test" as "prod" | "staging" | "dev" | "test" | null,
    status: "queued" as
      | "queued"
      | "running"
      | "completed"
      | "failed"
      | "cancelled",
    totalCases: 1,
    scoredCases: 0,
    passedCases: 0,
    failedCases: 0,
    missingCases: 0,
    unscorableCases: 0,
    erroredCases: 0,
    averageScore: null as number | null,
    averageCostMicros: null as number | null,
    p50LatencyMs: null as number | null,
    p95LatencyMs: null as number | null,
    requestedBy: "Reviewer One",
    createdAt: "2026-11-22T13:00:00.000Z",
    startedAt: null as string | null,
    completedAt: null as string | null,
    lastError: null as string | null,
    traceSelector: {},
    cases: [] as ReturnType<typeof evaluationCase>[],
  };
}

function evaluationCase(
  score: number,
  passed: boolean,
  latencyMs: number,
  costMicros: number,
  overrides: Partial<ReturnType<typeof baseEvaluationCase>> = {},
) {
  return {
    ...baseEvaluationCase(score, passed, latencyMs, costMicros),
    ...overrides,
  };
}

function baseEvaluationCase(
  score: number,
  passed: boolean,
  latencyMs: number,
  costMicros: number,
) {
  return {
    evaluationCaseId: `case-result-${score}-${passed}`,
    datasetItemId: "item-1",
    caseId: "case-1",
    candidateTraceId: "trace-1",
    status: "completed" as const,
    score,
    passed,
    reason: "result",
    error: null,
    judgeCall: null,
    latencyMs,
    costMicros,
  };
}
