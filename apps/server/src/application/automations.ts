import {
  isSpanType,
  type SpanType,
} from "@runprism/contracts";
import type {
  Environment,
  EvaluationAutomation,
  EvaluationAutomationBackfillRequest,
  EvaluationAutomationBackfillResponse,
  EvaluationAutomationCreateRequest,
  EvaluationAutomationPreviewRequest,
  EvaluationAutomationPreviewResponse,
  EvaluationAutomationSelector,
  EvaluationExecutionSummary,
  EvaluationSpanSelector,
  EvaluationDeepReviewRule,
  EvaluationDeepReviewRuleCreateRequest,
  EvaluatorTemplate,
  RunStatus,
} from "@runprism/contracts";

import type { HumanPrincipal } from "./auth.js";

export interface NormalizedAutomationSelector {
  appName?: string;
  promptVersion?: string;
  serviceVersion?: string;
  environment?: Environment;
  runStatus?: RunStatus;
}

export interface NormalizedSpanSelector {
  spanType?: SpanType;
  name?: string;
  status?: "UNSET" | "OK" | "ERROR";
}

export interface AutomationRepository {
  list(): Promise<EvaluationAutomation[]>;
  getEvaluator(evaluatorId: string): Promise<EvaluatorTemplate | null>;
  upsert(input: {
    principal: HumanPrincipal;
    evaluator: EvaluatorTemplate;
    selector: NormalizedAutomationSelector;
    targetType: "trace" | "span";
    spanSelector: NormalizedSpanSelector;
    sampleRate: number;
    enabled: boolean;
  }): Promise<EvaluationAutomation>;
  setEnabled(
    automationId: string,
    enabled: boolean,
  ): Promise<EvaluationAutomation | null>;
  backfill(input: {
    automationId: string;
    startedAfter: Date;
    startedBefore: Date;
  }): Promise<number>;
  preview(input: {
    evaluatorId: string;
    targetType: "trace" | "span";
    spanSelector: NormalizedSpanSelector;
    selector: NormalizedAutomationSelector;
    sampleRate: number;
  }): Promise<EvaluationAutomationPreviewResponse>;
  listExecutions(
    automationId: string,
    limit: number,
  ): Promise<EvaluationExecutionSummary[]>;
  retryExecution(executionId: string): Promise<boolean>;
  listDeepReviewRules(
    sourceAutomationId: string | undefined,
  ): Promise<EvaluationDeepReviewRule[]>;
  upsertDeepReviewRule(input: {
    principal: HumanPrincipal;
    sourceAutomationId: string;
    evaluator: EvaluatorTemplate;
    triggerOn: "failed" | "unscorable";
    sampleRate: number;
  }): Promise<EvaluationDeepReviewRule>;
  deleteDeepReviewRule(ruleId: string): Promise<boolean>;
}

export interface AutomationService {
  list(): Promise<EvaluationAutomation[]>;
  upsert(
    principal: HumanPrincipal,
    input: EvaluationAutomationCreateRequest,
  ): Promise<EvaluationAutomation>;
  setEnabled(
    principal: HumanPrincipal,
    automationId: string,
    enabled: boolean,
  ): Promise<EvaluationAutomation>;
  backfill(
    principal: HumanPrincipal,
    automationId: string,
    input: EvaluationAutomationBackfillRequest,
  ): Promise<EvaluationAutomationBackfillResponse>;
  preview(
    principal: HumanPrincipal,
    input: EvaluationAutomationPreviewRequest,
  ): Promise<EvaluationAutomationPreviewResponse>;
  listExecutions(
    automationId: string,
    limit?: number,
  ): Promise<EvaluationExecutionSummary[]>;
  retryExecution(
    principal: HumanPrincipal,
    executionId: string,
  ): Promise<void>;
  listDeepReviewRules(
    sourceAutomationId?: string,
  ): Promise<EvaluationDeepReviewRule[]>;
  createDeepReviewRule(
    principal: HumanPrincipal,
    input: EvaluationDeepReviewRuleCreateRequest,
  ): Promise<EvaluationDeepReviewRule>;
  deleteDeepReviewRule(
    principal: HumanPrincipal,
    ruleId: string,
  ): Promise<void>;
}

export interface AutomationServiceOptions {
  now?: () => Date;
  judgeEnabled?: boolean;
}

export class AutomationValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AutomationValidationError";
  }
}

export class AutomationNotFoundError extends Error {
  constructor() {
    super("Evaluation automation not found");
    this.name = "AutomationNotFoundError";
  }
}

export class AutomationPermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AutomationPermissionError";
  }
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ENVIRONMENTS = new Set<Environment>(["prod", "staging", "dev", "test"]);
const RUN_STATUSES = new Set<RunStatus>([
  "success",
  "failed",
  "partial",
  "cancelled",
  "timeout",
]);
const MAX_BACKFILL_DAYS = 90;
const DEFAULT_BACKFILL_DAYS = 7;

export function createAutomationService(
  repository: AutomationRepository,
  options: AutomationServiceOptions = {},
): AutomationService {
  const now = options.now ?? (() => new Date());
  const judgeEnabled = options.judgeEnabled ?? false;
  return {
    list() {
      return repository.list();
    },

    async upsert(principal, input) {
      if (typeof input !== "object" || input === null) {
        throw new AutomationValidationError("Request body must be an object");
      }
      const evaluatorId = requiredUuid(
        input.evaluatorId,
        "evaluatorId",
      );
      const evaluator = await repository.getEvaluator(evaluatorId);
      if (evaluator === null) {
        throw new AutomationNotFoundError();
      }
      assertEvaluatorAllowed(principal, evaluator, judgeEnabled);
      const target = normalizeTarget(
        input.targetType,
        input.spanSelector,
      );
      return repository.upsert({
        principal,
        evaluator,
        selector: normalizeSelector(input.selector),
        targetType: target.targetType,
        spanSelector: target.spanSelector,
        sampleRate: normalizeSampleRate(input.sampleRate),
        enabled: input.enabled ?? true,
      });
    },

    async setEnabled(principal, automationId, enabled) {
      const id = requiredUuid(automationId, "automationId");
      if (typeof enabled !== "boolean") {
        throw new AutomationValidationError("enabled must be boolean");
      }
      const automations = await repository.list();
      const automation = automations.find(
        (candidate) => candidate.automationId === id,
      );
      if (automation === undefined) {
        throw new AutomationNotFoundError();
      }
      if (automation.evaluatorKind === "llm_judge") {
        assertLlmEnabled(principal, judgeEnabled);
      }
      const updated = await repository.setEnabled(id, enabled);
      if (updated === null) {
        throw new AutomationNotFoundError();
      }
      return updated;
    },

    async backfill(principal, automationId, input) {
      const id = requiredUuid(automationId, "automationId");
      const automations = await repository.list();
      const automation = automations.find(
        (candidate) => candidate.automationId === id,
      );
      if (automation === undefined) {
        throw new AutomationNotFoundError();
      }
      if (automation.evaluatorKind === "llm_judge") {
        assertLlmEnabled(principal, judgeEnabled);
      }
      const window = normalizeBackfill(input, now());
      const queued = await repository.backfill({
        automationId: id,
        ...window,
      });
      return { automationId: id, queued };
    },

    async preview(principal, input) {
      if (typeof input !== "object" || input === null) {
        throw new AutomationValidationError("Request body must be an object");
      }
      const evaluatorId = requiredUuid(input.evaluatorId, "evaluatorId");
      const evaluator = await repository.getEvaluator(evaluatorId);
      if (evaluator === null) {
        throw new AutomationNotFoundError();
      }
      assertEvaluatorAllowed(principal, evaluator, judgeEnabled);
      const target = normalizeTarget(input.targetType, input.spanSelector);
      return repository.preview({
        evaluatorId,
        targetType: target.targetType,
        spanSelector: target.spanSelector,
        selector: normalizeSelector(input.selector),
        sampleRate: normalizeSampleRate(input.sampleRate),
      });
    },

    async listExecutions(automationId, limit = 50) {
      const id = requiredUuid(automationId, "automationId");
      const normalizedLimit = Math.min(Math.max(Math.trunc(limit), 1), 100);
      return repository.listExecutions(id, normalizedLimit);
    },

    async retryExecution(_principal, executionId) {
      const id = requiredUuid(executionId, "executionId");
      if (!(await repository.retryExecution(id))) {
        throw new AutomationNotFoundError();
      }
    },

    listDeepReviewRules(sourceAutomationId) {
      const normalized =
        sourceAutomationId === undefined
          ? undefined
          : requiredUuid(sourceAutomationId, "sourceAutomationId");
      return repository.listDeepReviewRules(normalized);
    },

    async createDeepReviewRule(principal, input) {
      if (typeof input !== "object" || input === null) {
        throw new AutomationValidationError("Request body must be an object");
      }
      const sourceAutomationId = requiredUuid(
        input.sourceAutomationId,
        "sourceAutomationId",
      );
      const evaluatorId = requiredUuid(input.evaluatorId, "evaluatorId");
      if (input.triggerOn !== "failed" && input.triggerOn !== "unscorable") {
        throw new AutomationValidationError(
          "triggerOn must be failed or unscorable",
        );
      }
      const automations = await repository.list();
      const source = automations.find(
        (automation) => automation.automationId === sourceAutomationId,
      );
      if (source === undefined) {
        throw new AutomationNotFoundError();
      }
      if (source.mode !== "realtime") {
        throw new AutomationValidationError(
          "Deep review rules require a realtime source automation",
        );
      }
      if (source.evaluatorId === evaluatorId) {
        throw new AutomationValidationError(
          "Deep review must use a different evaluator",
        );
      }
      const evaluator = await repository.getEvaluator(evaluatorId);
      if (evaluator === null) {
        throw new AutomationNotFoundError();
      }
      assertEvaluatorAllowed(principal, evaluator, judgeEnabled);
      return repository.upsertDeepReviewRule({
        principal,
        sourceAutomationId,
        evaluator,
        triggerOn: input.triggerOn,
        sampleRate: normalizeSampleRate(input.sampleRate),
      });
    },

    async deleteDeepReviewRule(_principal, ruleId) {
      const id = requiredUuid(ruleId, "ruleId");
      if (!(await repository.deleteDeepReviewRule(id))) {
        throw new AutomationNotFoundError();
      }
    },
  };
}

function assertEvaluatorAllowed(
  principal: HumanPrincipal,
  evaluator: EvaluatorTemplate,
  judgeEnabled: boolean,
): void {
  if (evaluator.evaluator.kind === "llm_judge") {
    assertLlmEnabled(principal, judgeEnabled);
  } else if (evaluator.evaluator.kind === "exact") {
    throw new AutomationValidationError(
      "Exact match evaluators require expected output and are available only in experiments",
    );
  }
}

function assertLlmEnabled(
  principal: HumanPrincipal,
  judgeEnabled: boolean,
): void {
  if (!judgeEnabled) {
    throw new AutomationValidationError(
      "LLM Judge is disabled for this deployment",
    );
  }
  if (principal.role !== "admin") {
    throw new AutomationPermissionError(
      "Administrator access is required for LLM Judge",
    );
  }
}

export function normalizeAutomationSelector(
  input: EvaluationAutomationSelector | undefined,
): NormalizedAutomationSelector {
  if (input === undefined) {
    return {};
  }
  if (typeof input !== "object" || input === null) {
    throw new AutomationValidationError("selector must be an object");
  }
  if (
    input.environment !== undefined &&
    !ENVIRONMENTS.has(input.environment)
  ) {
    throw new AutomationValidationError("Invalid selector.environment");
  }
  if (
    input.runStatus !== undefined &&
    !RUN_STATUSES.has(input.runStatus)
  ) {
    throw new AutomationValidationError("Invalid selector.runStatus");
  }
  return {
    ...optionalEntry(
      "appName",
      optionalText(input.appName, "selector.appName", 200),
    ),
    ...optionalEntry(
      "promptVersion",
      optionalText(input.promptVersion, "selector.promptVersion", 200),
    ),
    ...optionalEntry(
      "serviceVersion",
      optionalText(input.serviceVersion, "selector.serviceVersion", 200),
    ),
    ...(input.environment === undefined
      ? {}
      : { environment: input.environment }),
    ...(input.runStatus === undefined ? {} : { runStatus: input.runStatus }),
  };
}

function normalizeSampleRate(input: number): number {
  if (
    typeof input !== "number" ||
    !Number.isFinite(input) ||
    input < 0 ||
    input > 1
  ) {
    throw new AutomationValidationError(
      "sampleRate must be between 0 and 1",
    );
  }
  return Math.round(input * 10_000) / 10_000;
}

function normalizeBackfill(
  input: EvaluationAutomationBackfillRequest,
  now: Date,
): { startedAfter: Date; startedBefore: Date } {
  if (input !== undefined && (typeof input !== "object" || input === null)) {
    throw new AutomationValidationError("Request body must be an object");
  }
  const startedBefore =
    parseDate(input?.startedBefore, "startedBefore") ?? now;
  const startedAfter =
    parseDate(input?.startedAfter, "startedAfter") ??
    new Date(startedBefore.getTime() - DEFAULT_BACKFILL_DAYS * 86_400_000);
  if (startedAfter >= startedBefore) {
    throw new AutomationValidationError(
      "startedAfter must be before startedBefore",
    );
  }
  if (
    startedBefore.getTime() - startedAfter.getTime() >
    MAX_BACKFILL_DAYS * 86_400_000
  ) {
    throw new AutomationValidationError(
      `Backfill windows are limited to ${MAX_BACKFILL_DAYS} days`,
    );
  }
  return { startedAfter, startedBefore };
}

function normalizeSelector(
  input: EvaluationAutomationSelector | undefined,
): NormalizedAutomationSelector {
  return normalizeAutomationSelector(input);
}

function normalizeTarget(
  targetType: "trace" | "span" | undefined,
  input: EvaluationSpanSelector | undefined,
): {
  targetType: "trace" | "span";
  spanSelector: NormalizedSpanSelector;
} {
  const normalizedTarget = targetType ?? "trace";
  if (normalizedTarget !== "trace" && normalizedTarget !== "span") {
    throw new AutomationValidationError("targetType must be trace or span");
  }
  if (normalizedTarget === "trace") {
    return { targetType: "trace", spanSelector: {} };
  }
  if (input !== undefined && (typeof input !== "object" || input === null)) {
    throw new AutomationValidationError("spanSelector must be an object");
  }
  const statuses = new Set(["UNSET", "OK", "ERROR"]);
  if (
    input?.spanType !== undefined &&
    !isSpanType(input.spanType)
  ) {
    throw new AutomationValidationError("Invalid spanSelector.spanType");
  }
  if (input?.status !== undefined && !statuses.has(input.status)) {
    throw new AutomationValidationError("Invalid spanSelector.status");
  }
  return {
    targetType: "span",
    spanSelector: {
      ...(input?.spanType === undefined ? {} : { spanType: input.spanType }),
      ...optionalEntry(
        "name",
        optionalText(input?.name, "spanSelector.name", 200),
      ),
      ...(input?.status === undefined ? {} : { status: input.status }),
    },
  };
}

function requiredUuid(value: string, name: string): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new AutomationValidationError(`${name} must be a UUID`);
  }
  return value;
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
    throw new AutomationValidationError(`${name} must be text`);
  }
  const normalized = value.trim();
  if (normalized.length > max) {
    throw new AutomationValidationError(
      `${name} must be at most ${max} characters`,
    );
  }
  return normalized === "" ? undefined : normalized;
}

function parseDate(
  value: string | undefined,
  name: string,
): Date | undefined {
  if (value === undefined) {
    return undefined;
  }
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) {
    throw new AutomationValidationError(`${name} must be a valid date`);
  }
  return parsed;
}

function optionalEntry<K extends string, V>(
  key: K,
  value: V | undefined,
): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}
