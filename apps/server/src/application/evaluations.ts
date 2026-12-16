import { createHash } from "node:crypto";

import type {
  AgentTrajectoryStep,
  Environment,
  EvaluationComparison,
  ExperimentCreateRequest,
  ExperimentComparison,
  ExperimentDetail,
  ExperimentSummary,
  EvaluationPreflight,
  EvaluationPreflightRequest,
  EvaluationCreateRequest,
  EvaluationDetail,
  EvaluationSummary,
  EvaluationTraceSelector,
  EvaluationTrialRequest,
  EvaluationTrialResult,
  EvaluatorDefinition,
  EvaluatorCalibration,
  EvaluatorTemplate,
  EvaluatorTemplateCreateRequest,
  LlmJudgeDefinition,
  RuleEvaluatorDefinition,
  ScoreConfig,
  ScoreConfigCreateRequest,
  ScoreDataType,
} from "@runprism/contracts";
import {
  evaluateRule,
  RuleEvaluationUnscorableError,
} from "@runprism/evaluators";

import type { HumanPrincipal } from "./auth.js";
import { DEFAULT_PROJECT_ID } from "./projects.js";
import {
  ContentExpiredError,
  ContentNotFoundError,
  ContentStorageError,
  type ContentService,
} from "./content.js";

export interface NormalizedEvaluationTraceSelector {
  credentialKind?: "project_token" | "browser";
  appName?: string;
  promptVersion?: string;
  serviceVersion?: string;
  environment?: Environment;
  startedAfter: string;
  startedBefore: string;
}

export interface NormalizedEvaluationCreate {
  datasetRevisionId: string;
  evaluator: EvaluatorDefinition;
  traceSelector: NormalizedEvaluationTraceSelector;
  candidateSelections: Map<string, string>;
}

export interface NormalizedEvaluationPreflight {
  datasetRevisionId: string;
  traceSelector: NormalizedEvaluationTraceSelector;
}

export interface NormalizedExperimentCreate {
  name: string;
  datasetRevisionId: string;
  evaluatorIds: string[];
  traceSelector: NormalizedEvaluationTraceSelector;
  candidateSelections: Map<string, string>;
  prompt?: {
    name: string;
    content: string;
    contentHash: string;
  };
}

export interface NormalizedScoreConfigCreate {
  name: string;
  dataType: ScoreDataType;
  config: Record<string, unknown>;
  passThreshold: number | null;
}

export interface EvaluationTrialWork {
  datasetRevisionId: string;
  caseId: string;
  candidateTraceId: string;
  expectedOutputContentRef: string | null;
  candidateOutputContentRef: string | null;
  latencyMs: number | null;
  costMicros: number | null;
  toolErrorCount: number | null;
  stepCount: number | null;
  trajectory: AgentTrajectoryStep[];
}

export interface EvaluationRepository {
  list(projectId: string): Promise<EvaluationSummary[]>;
  listEvaluators(projectId: string): Promise<EvaluatorTemplate[]>;
  getCalibration(
    projectId: string,
    evaluatorId: string,
  ): Promise<EvaluatorCalibration | null>;
  createEvaluator(
    projectId: string,
    principal: HumanPrincipal,
    evaluator: EvaluatorDefinition,
  ): Promise<EvaluatorTemplate>;
  get(
    projectId: string,
    evaluationId: string,
  ): Promise<EvaluationDetail | null>;
  preflight(
    projectId: string,
    input: NormalizedEvaluationPreflight,
  ): Promise<EvaluationPreflight>;
  loadTrialWork(input: {
    projectId: string;
    datasetRevisionId: string;
    caseId: string;
    candidateTraceId: string;
  }): Promise<EvaluationTrialWork | null>;
  create(
    projectId: string,
    principal: HumanPrincipal,
    input: NormalizedEvaluationCreate,
  ): Promise<EvaluationDetail>;
  cancel(
    projectId: string,
    evaluationId: string,
  ): Promise<EvaluationDetail | null>;
  listScoreConfigs(projectId: string): Promise<ScoreConfig[]>;
  createScoreConfig(
    projectId: string,
    principal: HumanPrincipal,
    input: NormalizedScoreConfigCreate,
  ): Promise<ScoreConfig>;
  listExperiments(projectId: string): Promise<ExperimentSummary[]>;
  getExperiment(
    projectId: string,
    experimentId: string,
  ): Promise<ExperimentDetail | null>;
  getExperimentForProject(
    projectId: string,
    experimentId: string,
  ): Promise<ExperimentDetail | null>;
  createExperiment(
    projectId: string,
    principal: HumanPrincipal,
    input: NormalizedExperimentCreate,
  ): Promise<ExperimentDetail>;
}

export interface EvaluationService {
  list(projectId?: string): Promise<EvaluationSummary[]>;
  listEvaluators(projectId?: string): Promise<EvaluatorTemplate[]>;
  getCalibration(
    evaluatorId: string,
    projectId?: string,
  ): Promise<EvaluatorCalibration | null>;
  createEvaluator(
    principal: HumanPrincipal,
    input: EvaluatorTemplateCreateRequest,
    projectId?: string,
  ): Promise<EvaluatorTemplate>;
  get(
    evaluationId: string,
    projectId?: string,
  ): Promise<EvaluationDetail | null>;
  preflight(
    input: EvaluationPreflightRequest,
    projectId?: string,
  ): Promise<EvaluationPreflight>;
  trial(
    principal: HumanPrincipal,
    input: EvaluationTrialRequest,
    projectId?: string,
  ): Promise<EvaluationTrialResult>;
  create(
    principal: HumanPrincipal,
    input: EvaluationCreateRequest,
    projectId?: string,
  ): Promise<EvaluationDetail>;
  cancel(
    evaluationId: string,
    projectId?: string,
  ): Promise<EvaluationDetail | null>;
  compare(
    baselineId: string,
    candidateId: string,
    projectId?: string,
  ): Promise<EvaluationComparison>;
  listScoreConfigs(projectId?: string): Promise<ScoreConfig[]>;
  createScoreConfig(
    principal: HumanPrincipal,
    input: ScoreConfigCreateRequest,
    projectId?: string,
  ): Promise<ScoreConfig>;
  listExperiments(projectId?: string): Promise<ExperimentSummary[]>;
  getExperiment(
    experimentId: string,
    projectId?: string,
  ): Promise<ExperimentDetail | null>;
  getExperimentForProject(
    projectId: string,
    experimentId: string,
  ): Promise<ExperimentDetail | null>;
  createExperiment(
    principal: HumanPrincipal,
    input: ExperimentCreateRequest,
    projectId?: string,
  ): Promise<ExperimentDetail>;
  compareExperiments(
    experimentIds: unknown,
    projectId?: string,
  ): Promise<ExperimentComparison>;
  compareExperimentsForProject(
    projectId: string,
    experimentIds: unknown,
  ): Promise<ExperimentComparison>;
}

export interface EvaluationServiceOptions {
  now?: () => Date;
  judgeEnabled?: boolean;
  content?: Pick<ContentService, "get">;
}

export class EvaluationValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvaluationValidationError";
  }
}

export class EvaluationNotFoundError extends Error {
  constructor() {
    super("Evaluation not found");
    this.name = "EvaluationNotFoundError";
  }
}

export class EvaluationCaseAmbiguousError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvaluationCaseAmbiguousError";
  }
}

export class EvaluationPermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvaluationPermissionError";
  }
}

export class EvaluationComparisonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvaluationComparisonError";
  }
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EVALUATOR_KINDS = new Set<EvaluatorDefinition["kind"]>([
  "exact",
  "contains",
  "regex",
  "json_valid",
  "max_latency_ms",
  "max_cost_micros",
  "max_tool_errors",
  "max_steps",
  "required_tool",
  "forbidden_tool",
  "max_duplicate_tool_calls",
  "llm_judge",
]);
const ENVIRONMENTS = new Set<Environment>(["prod", "staging", "dev", "test"]);

export function createEvaluationService(
  repository: EvaluationRepository,
  options: EvaluationServiceOptions = {},
): EvaluationService {
  const now = options.now ?? (() => new Date());
  const judgeEnabled = options.judgeEnabled ?? false;
  const content = options.content;
  return {
    list(projectId = DEFAULT_PROJECT_ID) {
      return repository.list(projectId);
    },

    listEvaluators(projectId = DEFAULT_PROJECT_ID) {
      return repository.listEvaluators(projectId);
    },
    getCalibration(evaluatorId, projectId = DEFAULT_PROJECT_ID) {
      if (!UUID_PATTERN.test(evaluatorId)) {
        return Promise.resolve(null);
      }
      return repository.getCalibration(projectId, evaluatorId);
    },

    createEvaluator(principal, input, projectId = DEFAULT_PROJECT_ID) {
      if (typeof input !== "object" || input === null) {
        throw new EvaluationValidationError("Request body must be an object");
      }
      const evaluator = normalizeEvaluator(input.evaluator);
      assertEvaluatorAllowed(principal, evaluator, judgeEnabled);
      return repository.createEvaluator(projectId, principal, evaluator);
    },

    get(evaluationId, projectId = DEFAULT_PROJECT_ID) {
      if (!UUID_PATTERN.test(evaluationId)) {
        return Promise.resolve(null);
      }
      return repository.get(projectId, evaluationId);
    },

    preflight(input, projectId = DEFAULT_PROJECT_ID) {
      return repository.preflight(
        projectId,
        normalizeEvaluationPreflight(input, now()),
      );
    },

    async trial(principal, input, projectId = DEFAULT_PROJECT_ID) {
      const normalized = normalizeEvaluationTrial(input);
      const work = await repository.loadTrialWork({
        projectId,
        datasetRevisionId: normalized.datasetRevisionId,
        caseId: normalized.caseId,
        candidateTraceId: normalized.candidateTraceId,
      });
      if (work === null) {
        throw new EvaluationValidationError(
          "Dataset case and candidate trace do not match this revision",
        );
      }
      if (content === undefined) {
        throw new EvaluationValidationError(
          "Content access is not configured for evaluator trials",
        );
      }
      const [expectedOutput, candidateOutput] = await Promise.all([
        readOptionalContent(
          content,
          principal,
          work.expectedOutputContentRef,
        ),
        readOptionalContent(
          content,
          principal,
          work.candidateOutputContentRef,
        ),
      ]);
      try {
        const result = evaluateRule(normalized.evaluator, {
          expectedOutput,
          candidateOutput,
          latencyMs: work.latencyMs,
          costMicros: work.costMicros,
          toolErrorCount: work.toolErrorCount,
          stepCount: work.stepCount,
          trajectory: work.trajectory,
        });
        return {
          datasetRevisionId: normalized.datasetRevisionId,
          caseId: normalized.caseId,
          candidateTraceId: normalized.candidateTraceId,
          evaluator: normalized.evaluator,
          status: "completed",
          score: result.score,
          pass: result.pass,
          reason: result.reason,
          expectedOutputPreview: preview(expectedOutput),
          candidateOutputPreview: preview(candidateOutput),
          latencyMs: work.latencyMs,
          costMicros: work.costMicros,
          toolErrorCount: work.toolErrorCount,
        };
      } catch (error) {
        if (!(error instanceof RuleEvaluationUnscorableError)) {
          throw error;
        }
        return {
          datasetRevisionId: normalized.datasetRevisionId,
          caseId: normalized.caseId,
          candidateTraceId: normalized.candidateTraceId,
          evaluator: normalized.evaluator,
          status: "unscorable",
          score: null,
          pass: null,
          reason: error.message,
          expectedOutputPreview: preview(expectedOutput),
          candidateOutputPreview: preview(candidateOutput),
          latencyMs: work.latencyMs,
          costMicros: work.costMicros,
          toolErrorCount: work.toolErrorCount,
        };
      }
    },

    create(principal, input, projectId = DEFAULT_PROJECT_ID) {
      if (typeof input !== "object" || input === null) {
        throw new EvaluationValidationError("Request body must be an object");
      }
      assertEvaluatorAllowed(principal, input.evaluator, judgeEnabled);
      return repository.create(
        projectId,
        principal,
        normalizeEvaluationCreate(input, now()),
      );
    },

    cancel(evaluationId, projectId = DEFAULT_PROJECT_ID) {
      if (!UUID_PATTERN.test(evaluationId)) {
        return Promise.resolve(null);
      }
      return repository.cancel(projectId, evaluationId);
    },

    async compare(
      baselineId,
      candidateId,
      projectId = DEFAULT_PROJECT_ID,
    ) {
      if (
        !UUID_PATTERN.test(baselineId) ||
        !UUID_PATTERN.test(candidateId) ||
        baselineId === candidateId
      ) {
        throw new EvaluationComparisonError(
          "Two distinct valid evaluation IDs are required",
        );
      }
      const [baseline, candidate] = await Promise.all([
        repository.get(projectId, baselineId),
        repository.get(projectId, candidateId),
      ]);
      if (baseline === null || candidate === null) {
        throw new EvaluationNotFoundError();
      }
      if (
        baseline.datasetRevisionId !== candidate.datasetRevisionId
      ) {
        throw new EvaluationComparisonError(
          "Evaluations must use the same dataset revision",
        );
      }
      if (
        baseline.evaluatorName !== candidate.evaluatorName ||
        baseline.evaluatorVersion !== candidate.evaluatorVersion
      ) {
        throw new EvaluationComparisonError(
          "Evaluations must use the same evaluator version",
        );
      }
      if (
        baseline.status !== "completed" ||
        candidate.status !== "completed"
      ) {
        throw new EvaluationComparisonError(
          "Both evaluations must be completed before comparison",
        );
      }

      const baselineCases = new Map(
        baseline.cases.map((evaluationCase) => [
          evaluationCase.caseId,
          evaluationCase,
        ]),
      );
      const candidateCases = new Map(
        candidate.cases.map((evaluationCase) => [
          evaluationCase.caseId,
          evaluationCase,
        ]),
      );
      const caseIds = [
        ...new Set([...baselineCases.keys(), ...candidateCases.keys()]),
      ].sort();
      const cases = caseIds.map((caseId) => {
        const baselineCase = baselineCases.get(caseId) ?? null;
        const candidateCase = candidateCases.get(caseId) ?? null;
        return {
          caseId,
          baseline: baselineCase,
          candidate: candidateCase,
          scoreDelta: delta(
            baselineCase?.score ?? null,
            candidateCase?.score ?? null,
          ),
          latencyDeltaMs: delta(
            baselineCase?.latencyMs ?? null,
            candidateCase?.latencyMs ?? null,
          ),
          costDeltaMicros: delta(
            baselineCase?.costMicros ?? null,
            candidateCase?.costMicros ?? null,
          ),
        };
      });
      return {
        baseline: summaryOnly(baseline),
        candidate: summaryOnly(candidate),
        pairedCases: cases.filter(
          (evaluationCase) =>
            evaluationCase.baseline !== null &&
            evaluationCase.candidate !== null,
        ).length,
        baselineOnlyCases: cases.filter(
          (evaluationCase) =>
            evaluationCase.baseline !== null &&
            evaluationCase.candidate === null,
        ).length,
        candidateOnlyCases: cases.filter(
          (evaluationCase) =>
            evaluationCase.baseline === null &&
            evaluationCase.candidate !== null,
        ).length,
        cases,
      };
    },

    listScoreConfigs(projectId = DEFAULT_PROJECT_ID) {
      return repository.listScoreConfigs(projectId);
    },

    createScoreConfig(principal, input, projectId = DEFAULT_PROJECT_ID) {
      return repository.createScoreConfig(
        projectId,
        principal,
        normalizeScoreConfig(input),
      );
    },

    listExperiments(projectId = DEFAULT_PROJECT_ID) {
      return repository.listExperiments(projectId);
    },

    getExperiment(experimentId, projectId = DEFAULT_PROJECT_ID) {
      if (!UUID_PATTERN.test(experimentId)) {
        return Promise.resolve(null);
      }
      return repository.getExperiment(projectId, experimentId);
    },

    getExperimentForProject(projectId, experimentId) {
      if (!UUID_PATTERN.test(projectId) || !UUID_PATTERN.test(experimentId)) {
        return Promise.resolve(null);
      }
      return repository.getExperimentForProject(projectId, experimentId);
    },

    createExperiment(principal, input, projectId = DEFAULT_PROJECT_ID) {
      return repository.createExperiment(
        projectId,
        principal,
        normalizeExperimentCreate(input, now()),
      );
    },

    async compareExperiments(
      experimentIds,
      projectId = DEFAULT_PROJECT_ID,
    ) {
      return this.compareExperimentsForProject(projectId, experimentIds);
    },

    async compareExperimentsForProject(projectId, experimentIds) {
      if (!UUID_PATTERN.test(projectId)) {
        throw new EvaluationComparisonError("projectId must be a UUID");
      }
      const ids = normalizeComparisonIds(experimentIds);
      const experiments = await Promise.all(
        ids.map((id) => repository.getExperimentForProject(projectId, id)),
      );
      return buildExperimentComparison(experiments);
    },
  };
}

function normalizeComparisonIds(experimentIds: unknown): string[] {
  if (
    !Array.isArray(experimentIds) ||
    experimentIds.length < 2 ||
    experimentIds.length > 5 ||
    new Set(experimentIds).size !== experimentIds.length ||
    experimentIds.some(
      (id) => typeof id !== "string" || !UUID_PATTERN.test(id),
    )
  ) {
    throw new EvaluationComparisonError(
      "Select 2-5 distinct valid experiment IDs",
    );
  }
  return experimentIds as string[];
}

function buildExperimentComparison(
  experiments: Array<ExperimentDetail | null>,
): ExperimentComparison {
  if (experiments.some((experiment) => experiment === null)) {
    throw new EvaluationNotFoundError();
  }
  const details = experiments as ExperimentDetail[];
  const revisionId = details[0]?.datasetRevisionId;
  const datasetRevisionMismatch =
    revisionId === undefined ||
    details.some((experiment) => experiment.datasetRevisionId !== revisionId);

  const evaluatorNames = [
    ...new Set(
      details.flatMap((experiment) =>
        experiment.evaluations.map((evaluation) => evaluation.evaluatorName),
      ),
    ),
  ].sort();

  const evaluatorVersionMismatches: Array<{
    evaluatorName: string;
    versionsByExperiment: Array<{
      experimentId: string;
      evaluatorVersionId: string | null;
      evaluatorVersion: number | null;
    }>;
  }> = [];

  const scoreComparisons = evaluatorNames.map((name) => {
    const evaluationsByExp = details.map((experiment) =>
      experiment.evaluations.find(
        (candidate) => candidate.evaluatorName === name,
      ),
    );
    const evaluatorVersionIds = evaluationsByExp.map(
      (evaluation) => evaluation?.evaluatorVersionId ?? null,
    );
    const evaluatorVersions = evaluationsByExp.map(
      (evaluation) => evaluation?.evaluatorVersion ?? null,
    );

    const distinctVersions = new Set(
      evaluationsByExp
        .filter((ev) => ev !== undefined)
        .map((ev) => `${ev.evaluatorVersionId ?? ""}:${ev.evaluatorVersion}`),
    );
    const hasVersionMismatch = distinctVersions.size > 1;
    if (hasVersionMismatch) {
      evaluatorVersionMismatches.push({
        evaluatorName: name,
        versionsByExperiment: details.map((experiment, idx) => ({
          experimentId: experiment.experimentId,
          evaluatorVersionId: evaluatorVersionIds[idx] ?? null,
          evaluatorVersion: evaluatorVersions[idx] ?? null,
        })),
      });
    }

    const experimentMeans = evaluationsByExp.map((evaluation) =>
      roundScoreMetric(evaluation?.averageScore ?? null),
    );
    const experimentPassRates = evaluationsByExp.map((evaluation) =>
      evaluation === undefined || evaluation.scoredCases === 0
        ? null
        : roundScoreMetric(evaluation.passedCases / evaluation.scoredCases),
    );
    const baseline = experimentMeans[0] ?? null;
    const allowDelta = !datasetRevisionMismatch && !hasVersionMismatch;
    return {
      name,
      evaluatorVersionIds,
      evaluatorVersions,
      experimentMeans,
      experimentPassRates,
      deltas: experimentMeans.map((mean, meanIndex) =>
        !allowDelta || meanIndex === 0 || mean === null || baseline === null
          ? null
          : roundScoreMetric(mean - baseline),
      ),
    };
  });

  const comparabilityReasons: string[] = [];
  if (datasetRevisionMismatch) {
    comparabilityReasons.push(
      "Experiments use different dataset revisions; cross-revision deltas are suppressed.",
    );
  }
  for (const mismatch of evaluatorVersionMismatches) {
    comparabilityReasons.push(
      `Evaluator "${mismatch.evaluatorName}" has different versions across experiments.`,
    );
  }

  const caseIds = [
    ...new Set(
      details.flatMap((experiment) =>
        experiment.evaluations.flatMap((evaluation) =>
          evaluation.cases.map((result) => result.caseId),
        ),
      ),
    ),
  ].sort();

  return {
    experiments: details.map(
      ({
        promptSnapshot: _prompt,
        traceSelector: _selector,
        evaluations: _evaluations,
        ...summary
      }) => summary,
    ),
    scores: scoreComparisons,
    cases: caseIds.map((caseId) => ({
      caseId,
      results: details.flatMap((experiment) =>
        experiment.evaluations.flatMap((evaluation) => {
          const result = evaluation.cases.find(
            (candidate) => candidate.caseId === caseId,
          );
          return result === undefined
            ? []
            : [
                {
                  experimentId: experiment.experimentId,
                  evaluatorVersionId: evaluation.evaluatorVersionId ?? null,
                  evaluatorVersion: evaluation.evaluatorVersion,
                  evaluatorName: evaluation.evaluatorName,
                  traceId: result.candidateTraceId,
                  status: result.status,
                  score: result.score,
                  passed: result.passed,
                  reason: result.reason,
                },
              ];
        }),
      ),
    })),
    promptSnapshots: details.map((experiment) => experiment.promptSnapshot),
    comparability: {
      comparable:
        !datasetRevisionMismatch && evaluatorVersionMismatches.length === 0,
      datasetRevisionMismatch,
      evaluatorVersionMismatches,
      reasons: comparabilityReasons,
    },
  };
}

function assertEvaluatorAllowed(
  principal: HumanPrincipal,
  evaluator: EvaluatorDefinition,
  judgeEnabled: boolean,
): void {
  if (evaluator?.kind !== "llm_judge") {
    return;
  }
  if (!judgeEnabled) {
    throw new EvaluationValidationError(
      "LLM Judge is disabled for this deployment",
    );
  }
  if (principal.role !== "admin") {
    throw new EvaluationPermissionError(
      "Administrator access is required for LLM Judge",
    );
  }
}

function summaryOnly(evaluation: EvaluationDetail): EvaluationSummary {
  const { traceSelector: _traceSelector, cases: _cases, ...summary } =
    evaluation;
  return summary;
}

function delta(
  baseline: number | null,
  candidate: number | null,
): number | null {
  return baseline === null || candidate === null
    ? null
    : candidate - baseline;
}

function roundScoreMetric(value: number | null): number | null {
  return value === null ? null : Math.round(value * 1_000_000) / 1_000_000;
}

export function normalizeEvaluationCreate(
  input: EvaluationCreateRequest,
  now: Date,
): NormalizedEvaluationCreate {
  if (typeof input !== "object" || input === null) {
    throw new EvaluationValidationError("Request body must be an object");
  }
  if (!UUID_PATTERN.test(input.datasetRevisionId)) {
    throw new EvaluationValidationError("datasetRevisionId must be a UUID");
  }
  return {
    datasetRevisionId: input.datasetRevisionId,
    evaluator: normalizeEvaluator(input.evaluator),
    traceSelector: normalizeSelector(input.traceSelector, now),
    candidateSelections: normalizeCandidateSelections(
      input.candidateSelections,
    ),
  };
}

export function normalizeEvaluationPreflight(
  input: EvaluationPreflightRequest,
  now: Date,
): NormalizedEvaluationPreflight {
  if (typeof input !== "object" || input === null) {
    throw new EvaluationValidationError("Request body must be an object");
  }
  if (!UUID_PATTERN.test(input.datasetRevisionId)) {
    throw new EvaluationValidationError("datasetRevisionId must be a UUID");
  }
  return {
    datasetRevisionId: input.datasetRevisionId,
    traceSelector: normalizeSelector(input.traceSelector, now),
  };
}

export function normalizeExperimentCreate(
  input: ExperimentCreateRequest,
  now: Date,
): NormalizedExperimentCreate {
  if (typeof input !== "object" || input === null) {
    throw new EvaluationValidationError("Request body must be an object");
  }
  if (!UUID_PATTERN.test(input.datasetRevisionId)) {
    throw new EvaluationValidationError("datasetRevisionId must be a UUID");
  }
  if (
    !Array.isArray(input.evaluatorIds) ||
    input.evaluatorIds.length === 0 ||
    input.evaluatorIds.length > 10
  ) {
    throw new EvaluationValidationError(
      "evaluatorIds must contain 1-10 evaluator versions",
    );
  }
  const evaluatorIds = [...new Set(input.evaluatorIds)];
  if (evaluatorIds.some((id) => !UUID_PATTERN.test(id))) {
    throw new EvaluationValidationError(
      "Every evaluatorId must be a UUID",
    );
  }
  return {
    name: requiredText(input.name, "name", 160),
    datasetRevisionId: input.datasetRevisionId,
    evaluatorIds,
    traceSelector: normalizeSelector(input.traceSelector, now),
    candidateSelections: normalizeCandidateSelections(
      input.candidateSelections,
    ),
    ...(input.prompt === undefined
      ? {}
      : { prompt: normalizeExperimentPrompt(input.prompt) }),
  };
}

function normalizeExperimentPrompt(input: {
  name: string;
  content: string;
}): NormalizedExperimentCreate["prompt"] {
  const name = requiredText(input.name, "prompt.name", 120);
  if (typeof input.content !== "string" || input.content.trim() === "") {
    throw new EvaluationValidationError("prompt.content must be non-empty");
  }
  if (Buffer.byteLength(input.content, "utf8") > 256 * 1024) {
    throw new EvaluationValidationError(
      "prompt.content must be at most 256 KiB",
    );
  }
  return {
    name,
    content: input.content,
    contentHash: createHash("sha256")
      .update(input.content, "utf8")
      .digest("hex"),
  };
}

export function normalizeScoreConfig(
  input: ScoreConfigCreateRequest,
): NormalizedScoreConfigCreate {
  if (typeof input !== "object" || input === null) {
    throw new EvaluationValidationError("Request body must be an object");
  }
  if (
    input.dataType !== "numeric" &&
    input.dataType !== "boolean" &&
    input.dataType !== "categorical"
  ) {
    throw new EvaluationValidationError("Unsupported score dataType");
  }
  const config = input.config ?? {};
  if (
    typeof config !== "object" ||
    config === null ||
    Array.isArray(config)
  ) {
    throw new EvaluationValidationError("config must be a JSON object");
  }
  const passThreshold = input.passThreshold ?? null;
  if (
    passThreshold !== null &&
    (!Number.isFinite(passThreshold) ||
      passThreshold < 0 ||
      passThreshold > 1)
  ) {
    throw new EvaluationValidationError(
      "passThreshold must be null or between 0 and 1",
    );
  }
  return {
    name: requiredText(input.name, "name", 120),
    dataType: input.dataType,
    config,
    passThreshold,
  };
}

function normalizeEvaluationTrial(input: EvaluationTrialRequest): {
  datasetRevisionId: string;
  caseId: string;
  candidateTraceId: string;
  evaluator: RuleEvaluatorDefinition;
} {
  if (typeof input !== "object" || input === null) {
    throw new EvaluationValidationError("Request body must be an object");
  }
  if (!UUID_PATTERN.test(input.datasetRevisionId)) {
    throw new EvaluationValidationError("datasetRevisionId must be a UUID");
  }
  const evaluator = normalizeEvaluator(input.evaluator);
  if (evaluator.kind === "llm_judge") {
    throw new EvaluationValidationError(
      "LLM Judge trials require a full evaluation run",
    );
  }
  return {
    datasetRevisionId: input.datasetRevisionId,
    caseId: requiredText(input.caseId, "caseId", 128),
    candidateTraceId: requiredText(
      input.candidateTraceId,
      "candidateTraceId",
      256,
    ),
    evaluator,
  };
}

function normalizeCandidateSelections(
  input: EvaluationCreateRequest["candidateSelections"],
): Map<string, string> {
  if (input === undefined) {
    return new Map();
  }
  if (!Array.isArray(input) || input.length > 200) {
    throw new EvaluationValidationError(
      "candidateSelections must contain at most 200 entries",
    );
  }
  const selections = new Map<string, string>();
  for (const [index, selection] of input.entries()) {
    if (typeof selection !== "object" || selection === null) {
      throw new EvaluationValidationError(
        `candidateSelections[${index}] must be an object`,
      );
    }
    const caseId = requiredText(
      selection.caseId,
      `candidateSelections[${index}].caseId`,
      128,
    );
    const traceId = requiredText(
      selection.traceId,
      `candidateSelections[${index}].traceId`,
      256,
    );
    if (selections.has(caseId)) {
      throw new EvaluationValidationError(
        `candidateSelections contains duplicate caseId ${caseId}`,
      );
    }
    selections.set(caseId, traceId);
  }
  return selections;
}

function normalizeEvaluator(
  input: EvaluatorDefinition,
): EvaluatorDefinition {
  if (typeof input !== "object" || input === null) {
    throw new EvaluationValidationError("evaluator must be an object");
  }
  const name = requiredText(input.name, "evaluator.name", 120);
  if (!Number.isInteger(input.version) || input.version <= 0) {
    throw new EvaluationValidationError(
      "evaluator.version must be a positive integer",
    );
  }
  if (!EVALUATOR_KINDS.has(input.kind)) {
    throw new EvaluationValidationError("Unsupported evaluator kind");
  }
  switch (input.kind) {
    case "exact":
      return {
        name,
        version: input.version,
        kind: input.kind,
        config: {
          ...(input.config.ignoreCase === undefined
            ? {}
            : { ignoreCase: input.config.ignoreCase }),
        },
      };
    case "contains":
      return {
        name,
        version: input.version,
        kind: input.kind,
        config: {
          value: requiredText(
            input.config.value,
            "evaluator.config.value",
            1000,
          ),
          ...(input.config.ignoreCase === undefined
            ? {}
            : { ignoreCase: input.config.ignoreCase }),
        },
      };
    case "regex":
      try {
        new RegExp(input.config.pattern, input.config.ignoreCase ? "i" : "");
      } catch {
        throw new EvaluationValidationError("evaluator regex is invalid");
      }
      return {
        name,
        version: input.version,
        kind: input.kind,
        config: {
          pattern: requiredText(
            input.config.pattern,
            "evaluator.config.pattern",
            500,
          ),
          ...(input.config.ignoreCase === undefined
            ? {}
            : { ignoreCase: input.config.ignoreCase }),
        },
      };
    case "json_valid":
      return { name, version: input.version, kind: input.kind, config: {} };
    case "max_latency_ms":
    case "max_cost_micros":
    case "max_tool_errors":
      if (
        typeof input.config.value !== "number" ||
        !Number.isFinite(input.config.value) ||
        input.config.value < 0
      ) {
        throw new EvaluationValidationError(
          "evaluator.config.value must be a non-negative number",
        );
      }
      return {
        name,
        version: input.version,
        kind: input.kind,
        config: { value: input.config.value },
      };
    case "max_steps":
      if (
        typeof input.config.value !== "number" ||
        !Number.isInteger(input.config.value) ||
        input.config.value < 0
      ) {
        throw new EvaluationValidationError(
          "evaluator.config.value must be a non-negative integer",
        );
      }
      return {
        name,
        version: input.version,
        kind: input.kind,
        config: { value: input.config.value },
      };
    case "required_tool":
    case "forbidden_tool":
      return {
        name,
        version: input.version,
        kind: input.kind,
        config: {
          toolName: requiredText(
            input.config.toolName,
            "evaluator.config.toolName",
            120,
          ),
        },
      };
    case "max_duplicate_tool_calls":
      if (
        typeof input.config.maxRepeats !== "number" ||
        !Number.isInteger(input.config.maxRepeats) ||
        input.config.maxRepeats < 1
      ) {
        throw new EvaluationValidationError(
          "evaluator.config.maxRepeats must be a positive integer",
        );
      }
      return {
        name,
        version: input.version,
        kind: input.kind,
        config: {
          maxRepeats: input.config.maxRepeats,
          ...(input.config.toolName === undefined
            ? {}
            : {
                toolName: requiredText(
                  input.config.toolName,
                  "evaluator.config.toolName",
                  120,
                ),
              }),
        },
      };
    case "llm_judge":
      return normalizeLlmJudge({ ...input, name });
  }
}

function normalizeLlmJudge(input: LlmJudgeDefinition): LlmJudgeDefinition {
  if (input.config.allowExternalContent !== true) {
    throw new EvaluationValidationError(
      "llm_judge requires allowExternalContent=true",
    );
  }
  const model = requiredText(input.config.model, "evaluator.config.model", 120);
  const rubric = requiredText(
    input.config.rubric,
    "evaluator.config.rubric",
    8000,
  );
  if (rubric.length < 20) {
    throw new EvaluationValidationError(
      "evaluator.config.rubric must be at least 20 characters",
    );
  }
  if (
    input.config.temperature !== undefined &&
    (!Number.isFinite(input.config.temperature) ||
      input.config.temperature < 0 ||
      input.config.temperature > 2)
  ) {
    throw new EvaluationValidationError(
      "evaluator.config.temperature must be between 0 and 2",
    );
  }
  if (
    input.config.includeTrajectory !== undefined &&
    typeof input.config.includeTrajectory !== "boolean"
  ) {
    throw new EvaluationValidationError(
      "evaluator.config.includeTrajectory must be boolean",
    );
  }
  return {
    name: input.name,
    version: input.version,
    kind: "llm_judge",
    config: {
      model,
      rubric,
      allowExternalContent: true,
      ...(input.config.temperature === undefined
        ? {}
        : { temperature: input.config.temperature }),
      ...(input.config.includeTrajectory === undefined
        ? {}
        : { includeTrajectory: input.config.includeTrajectory }),
    },
  };
}

function normalizeSelector(
  input: EvaluationTraceSelector,
  now: Date,
): NormalizedEvaluationTraceSelector {
  if (typeof input !== "object" || input === null) {
    throw new EvaluationValidationError("traceSelector must be an object");
  }
  if (
    input.environment !== undefined &&
    !ENVIRONMENTS.has(input.environment)
  ) {
    throw new EvaluationValidationError("Invalid traceSelector.environment");
  }
  if (input.credentialKind !== undefined && !["project_token", "browser"].includes(input.credentialKind)) throw new EvaluationValidationError("Invalid traceSelector.credentialKind");
  const startedBefore =
    parseDate(input.startedBefore, "traceSelector.startedBefore") ??
    now.toISOString();
  const startedAfter =
    parseDate(input.startedAfter, "traceSelector.startedAfter") ??
    new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  if (new Date(startedBefore) < new Date(startedAfter)) {
    throw new EvaluationValidationError(
      "traceSelector.startedBefore must be later than startedAfter",
    );
  }
  return {
    ...optionalEntry("credentialKind", input.credentialKind),
    ...optionalEntry(
      "appName",
      optionalText(input.appName, "traceSelector.appName", 256),
    ),
    ...optionalEntry(
      "promptVersion",
      optionalText(
        input.promptVersion,
        "traceSelector.promptVersion",
        256,
      ),
    ),
    ...optionalEntry(
      "serviceVersion",
      optionalText(
        input.serviceVersion,
        "traceSelector.serviceVersion",
        256,
      ),
    ),
    ...optionalEntry("environment", input.environment),
    startedAfter,
    startedBefore,
  };
}

function parseDate(
  value: string | undefined,
  name: string,
): string | undefined {
  const normalized = optionalText(value, name, 64);
  if (normalized === undefined) {
    return undefined;
  }
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) {
    throw new EvaluationValidationError(`${name} must be an ISO timestamp`);
  }
  return parsed.toISOString();
}

function requiredText(value: string, name: string, max: number): string {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (normalized === "" || normalized.length > max) {
    throw new EvaluationValidationError(`${name} must be 1-${max} characters`);
  }
  return normalized;
}

function optionalText(
  value: string | undefined,
  name: string,
  max: number,
): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new EvaluationValidationError(`${name} must be text`);
  }
  const normalized = value.trim();
  if (normalized.length > max) {
    throw new EvaluationValidationError(
      `${name} must be at most ${max} characters`,
    );
  }
  return normalized === "" ? undefined : normalized;
}

function optionalEntry<Key extends string, Value>(
  key: Key,
  value: Value | undefined,
): Partial<Record<Key, Value>> {
  return value === undefined ? {} : ({ [key]: value } as Record<Key, Value>);
}

async function readOptionalContent(
  content: Pick<ContentService, "get">,
  principal: HumanPrincipal,
  contentId: string | null,
): Promise<string | null> {
  if (contentId === null) {
    return null;
  }
  try {
    const stored = await content.get(contentId, principal.subject);
    const chunks: Buffer[] = [];
    for await (const chunk of stored.body) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString("utf8");
  } catch (error) {
    if (
      error instanceof ContentNotFoundError ||
      error instanceof ContentExpiredError ||
      error instanceof ContentStorageError
    ) {
      return null;
    }
    throw error;
  }
}

function preview(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  return value.length <= 4000 ? value : `${value.slice(0, 4000)}…`;
}
