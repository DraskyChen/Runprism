import type {
  Environment,
  EvaluationComparison,
  EvaluationPreflight,
  EvaluationPreflightRequest,
  EvaluationCreateRequest,
  EvaluationDetail,
  EvaluationSummary,
  EvaluationTraceSelector,
  EvaluationTrialRequest,
  EvaluationTrialResult,
  EvaluatorDefinition,
  EvaluatorTemplate,
  EvaluatorTemplateCreateRequest,
  LlmJudgeDefinition,
  RuleEvaluatorDefinition,
} from "@runprism/contracts";
import {
  evaluateRule,
  RuleEvaluationUnscorableError,
} from "@runprism/evaluators";

import type { HumanPrincipal } from "./auth.js";
import {
  ContentExpiredError,
  ContentNotFoundError,
  ContentStorageError,
  type ContentService,
} from "./content.js";

export interface NormalizedEvaluationTraceSelector {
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

export interface EvaluationTrialWork {
  datasetRevisionId: string;
  caseId: string;
  candidateTraceId: string;
  expectedOutputContentRef: string | null;
  candidateOutputContentRef: string | null;
  latencyMs: number | null;
  costMicros: number | null;
  toolErrorCount: number | null;
}

export interface EvaluationRepository {
  list(): Promise<EvaluationSummary[]>;
  listEvaluators(): Promise<EvaluatorTemplate[]>;
  createEvaluator(
    principal: HumanPrincipal,
    evaluator: EvaluatorDefinition,
  ): Promise<EvaluatorTemplate>;
  get(evaluationId: string): Promise<EvaluationDetail | null>;
  preflight(input: NormalizedEvaluationPreflight): Promise<EvaluationPreflight>;
  loadTrialWork(input: {
    datasetRevisionId: string;
    caseId: string;
    candidateTraceId: string;
  }): Promise<EvaluationTrialWork | null>;
  create(
    principal: HumanPrincipal,
    input: NormalizedEvaluationCreate,
  ): Promise<EvaluationDetail>;
  cancel(evaluationId: string): Promise<EvaluationDetail | null>;
}

export interface EvaluationService {
  list(): Promise<EvaluationSummary[]>;
  listEvaluators(): Promise<EvaluatorTemplate[]>;
  createEvaluator(
    principal: HumanPrincipal,
    input: EvaluatorTemplateCreateRequest,
  ): Promise<EvaluatorTemplate>;
  get(evaluationId: string): Promise<EvaluationDetail | null>;
  preflight(input: EvaluationPreflightRequest): Promise<EvaluationPreflight>;
  trial(
    principal: HumanPrincipal,
    input: EvaluationTrialRequest,
  ): Promise<EvaluationTrialResult>;
  create(
    principal: HumanPrincipal,
    input: EvaluationCreateRequest,
  ): Promise<EvaluationDetail>;
  cancel(evaluationId: string): Promise<EvaluationDetail | null>;
  compare(
    baselineId: string,
    candidateId: string,
  ): Promise<EvaluationComparison>;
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
    list() {
      return repository.list();
    },

    listEvaluators() {
      return repository.listEvaluators();
    },

    createEvaluator(principal, input) {
      if (typeof input !== "object" || input === null) {
        throw new EvaluationValidationError("Request body must be an object");
      }
      const evaluator = normalizeEvaluator(input.evaluator);
      assertEvaluatorAllowed(principal, evaluator, judgeEnabled);
      return repository.createEvaluator(principal, evaluator);
    },

    get(evaluationId) {
      if (!UUID_PATTERN.test(evaluationId)) {
        return Promise.resolve(null);
      }
      return repository.get(evaluationId);
    },

    preflight(input) {
      return repository.preflight(normalizeEvaluationPreflight(input, now()));
    },

    async trial(principal, input) {
      const normalized = normalizeEvaluationTrial(input);
      const work = await repository.loadTrialWork({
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

    create(principal, input) {
      if (typeof input !== "object" || input === null) {
        throw new EvaluationValidationError("Request body must be an object");
      }
      assertEvaluatorAllowed(principal, input.evaluator, judgeEnabled);
      return repository.create(
        principal,
        normalizeEvaluationCreate(input, now()),
      );
    },

    cancel(evaluationId) {
      if (!UUID_PATTERN.test(evaluationId)) {
        return Promise.resolve(null);
      }
      return repository.cancel(evaluationId);
    },

    async compare(baselineId, candidateId) {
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
        repository.get(baselineId),
        repository.get(candidateId),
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
