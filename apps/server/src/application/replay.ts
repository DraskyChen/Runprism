import { decryptAlertConfig, encryptAlertConfig } from "@runprism/alerts";
import type {
  ReplayConfigResponse,
  ReplayExecuteRequest,
  ReplayExecuteResponse,
  ReplayMessage,
  ReplayRequestSummary,
  ReplayRunRecord,
  ReplayTargetCreateRequest,
  ReplayTargetSummary,
  ReplayTargetUpdateRequest,
} from "@runprism/contracts";

import { canViewContent, type HumanPrincipal } from "./auth.js";
import { DEFAULT_PROJECT_ID } from "./projects.js";

export interface StoredReplayTarget extends ReplayTargetSummary {
  encryptedApiKey: string | null;
}

export interface NormalizedReplayTargetCreate {
  name: string;
  provider: string;
  baseUrl: string;
  encryptedApiKey: string | null;
  apiKeyPreview: string | null;
  allowedModels: string[];
  defaultModel: string;
  dailyRequestLimit: number;
  dailyBudgetMicros: number | null;
  trafficTag: string;
  enabled: boolean;
}

export interface NormalizedReplayTargetUpdate {
  name?: string;
  provider?: string;
  baseUrl?: string;
  encryptedApiKey?: string | null;
  apiKeyPreview?: string | null;
  allowedModels?: string[];
  defaultModel?: string;
  dailyRequestLimit?: number;
  dailyBudgetMicros?: number | null;
  trafficTag?: string;
  enabled?: boolean;
}

export interface ModelPriceRecord {
  currency: string;
  inputMicrosPerMillionTokens: bigint;
  outputMicrosPerMillionTokens: bigint;
  cachedInputMicrosPerMillionTokens: bigint;
}

export interface ReplayRunInsert {
  targetId: string;
  targetName: string;
  sourceTraceId: string | null;
  sourceSpanId: string | null;
  actorSubject: string;
  actorName: string;
  trafficTag: string;
  provider: string;
  baseUrl: string;
  model: string;
  requestSummary: ReplayRequestSummary;
  status: "completed" | "failed";
  errorMessage: string | null;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  costMicros: number | null;
  currency: string;
  finishReason: string | null;
}

export interface ReplayRepository {
  listTargets(projectId: string, now: Date): Promise<ReplayTargetSummary[]>;
  getTarget(
    projectId: string,
    targetId: string,
    now: Date,
  ): Promise<StoredReplayTarget | null>;
  createTarget(
    projectId: string,
    principal: HumanPrincipal,
    input: NormalizedReplayTargetCreate,
  ): Promise<ReplayTargetSummary>;
  updateTarget(
    projectId: string,
    targetId: string,
    input: NormalizedReplayTargetUpdate,
    now: Date,
  ): Promise<ReplayTargetSummary | null>;
  deleteTarget(projectId: string, targetId: string): Promise<boolean>;
  recordRun(
    projectId: string,
    input: ReplayRunInsert,
  ): Promise<ReplayRunRecord>;
  listRecentRuns(projectId: string, limit: number): Promise<ReplayRunRecord[]>;
  traceExistsInProject(projectId: string, traceId: string): Promise<boolean>;
  findModelPrice(
    provider: string,
    model: string,
    at: Date,
  ): Promise<ModelPriceRecord | null>;
}

export interface ReplayModelCompletionInput {
  baseUrl: string;
  apiKey: string | null;
  model: string;
  messages: ReplayMessage[];
  temperature: number | null;
  maxTokens: number | null;
  topP: number | null;
  trafficTag: string;
}

export interface ReplayModelCompletionOutput {
  outputText: string;
  modelUsed: string;
  finishReason: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
}

export interface ReplayModelExecutor {
  complete(
    input: ReplayModelCompletionInput,
  ): Promise<ReplayModelCompletionOutput>;
}

export interface ReplayService {
  getConfig(
    principal: HumanPrincipal,
    projectId?: string,
  ): Promise<ReplayConfigResponse>;
  createTarget(
    principal: HumanPrincipal,
    input: ReplayTargetCreateRequest,
    projectId?: string,
  ): Promise<ReplayTargetSummary>;
  updateTarget(
    targetId: string,
    input: ReplayTargetUpdateRequest,
    projectId?: string,
  ): Promise<ReplayTargetSummary>;
  deleteTarget(targetId: string, projectId?: string): Promise<void>;
  execute(
    principal: HumanPrincipal,
    input: ReplayExecuteRequest,
    projectId?: string,
  ): Promise<ReplayExecuteResponse>;
}

export class ReplayValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReplayValidationError";
  }
}

export class ReplayPermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReplayPermissionError";
  }
}

export class ReplayNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReplayNotFoundError";
  }
}

export class ReplayTargetDisabledError extends Error {
  constructor(message = "Replay target is disabled") {
    super(message);
    this.name = "ReplayTargetDisabledError";
  }
}

export class ReplayBudgetExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReplayBudgetExceededError";
  }
}

export class ReplayExecutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReplayExecutionError";
  }
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TRAFFIC_TAG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const MAX_MESSAGES = 50;
const MAX_TOTAL_CHARS = 200_000;

export function createReplayService(
  repository: ReplayRepository,
  executor: ReplayModelExecutor,
  options: {
    encryptionKey: string;
    now?: () => Date;
  },
): ReplayService {
  const now = options.now ?? (() => new Date());

  return {
    async getConfig(principal, projectId = DEFAULT_PROJECT_ID) {
      const currentTime = now();
      const [targets, recentRuns] = await Promise.all([
        repository.listTargets(projectId, currentTime),
        repository.listRecentRuns(projectId, 25),
      ]);
      return {
        targets,
        recentRuns,
        canReplay: canViewContent(principal.role),
        canManageTargets: principal.role === "admin",
      };
    },

    async createTarget(principal, input, projectId = DEFAULT_PROJECT_ID) {
      if (typeof input !== "object" || input === null) {
        throw new ReplayValidationError("Request body must be an object");
      }
      const name = requiredText(input.name, "name", 120);
      const provider = requiredText(input.provider, "provider", 64).toLowerCase();
      const baseUrl = normalizeBaseUrl(input.baseUrl);
      const defaultModel = requiredText(input.defaultModel, "defaultModel", 128);
      const allowedModels = normalizeAllowedModels(
        input.allowedModels,
        defaultModel,
      );
      const dailyRequestLimit = normalizePositiveInt(
        input.dailyRequestLimit ?? 50,
        "dailyRequestLimit",
        10_000,
      );
      const dailyBudgetMicros = normalizeOptionalBudget(input.dailyBudgetMicros);
      const trafficTag = normalizeTrafficTag(input.trafficTag);
      const enabled = input.enabled ?? true;
      if (typeof enabled !== "boolean") {
        throw new ReplayValidationError("enabled must be a boolean");
      }
      const apiKey = optionalSecret(input.apiKey);
      const encryptedApiKey =
        apiKey === null
          ? null
          : encryptAlertConfig({ apiKey }, options.encryptionKey);
      const apiKeyPreview = apiKey === null ? null : maskApiKey(apiKey);

      return repository.createTarget(projectId, principal, {
        name,
        provider,
        baseUrl,
        encryptedApiKey,
        apiKeyPreview,
        allowedModels,
        defaultModel,
        dailyRequestLimit,
        dailyBudgetMicros,
        trafficTag,
        enabled,
      });
    },

    async updateTarget(targetId, input, projectId = DEFAULT_PROJECT_ID) {
      if (!UUID_PATTERN.test(targetId)) {
        throw new ReplayNotFoundError("Replay target not found");
      }
      if (typeof input !== "object" || input === null) {
        throw new ReplayValidationError("Request body must be an object");
      }
      const currentTime = now();
      const existing = await repository.getTarget(projectId, targetId, currentTime);
      if (existing === null) {
        throw new ReplayNotFoundError("Replay target not found");
      }

      const update: NormalizedReplayTargetUpdate = {};
      if (input.name !== undefined) {
        update.name = requiredText(input.name, "name", 120);
      }
      if (input.provider !== undefined) {
        update.provider = requiredText(
          input.provider,
          "provider",
          64,
        ).toLowerCase();
      }
      if (input.baseUrl !== undefined) {
        update.baseUrl = normalizeBaseUrl(input.baseUrl);
      }
      const nextDefaultModel =
        input.defaultModel !== undefined
          ? requiredText(input.defaultModel, "defaultModel", 128)
          : existing.defaultModel;
      if (input.defaultModel !== undefined) {
        update.defaultModel = nextDefaultModel;
      }
      if (input.allowedModels !== undefined || input.defaultModel !== undefined) {
        const rawAllowed =
          input.allowedModels !== undefined
            ? input.allowedModels
            : existing.allowedModels;
        update.allowedModels = normalizeAllowedModels(
          rawAllowed,
          nextDefaultModel,
        );
      }
      if (input.dailyRequestLimit !== undefined) {
        update.dailyRequestLimit = normalizePositiveInt(
          input.dailyRequestLimit,
          "dailyRequestLimit",
          10_000,
        );
      }
      if (input.dailyBudgetMicros !== undefined) {
        update.dailyBudgetMicros = normalizeOptionalBudget(
          input.dailyBudgetMicros,
        );
      }
      if (input.trafficTag !== undefined) {
        update.trafficTag = normalizeTrafficTag(input.trafficTag);
      }
      if (input.enabled !== undefined) {
        if (typeof input.enabled !== "boolean") {
          throw new ReplayValidationError("enabled must be a boolean");
        }
        update.enabled = input.enabled;
      }
      if (input.clearApiKey === true) {
        update.encryptedApiKey = null;
        update.apiKeyPreview = null;
      } else if (input.apiKey !== undefined && input.apiKey !== null) {
        const apiKey = optionalSecret(input.apiKey);
        if (apiKey !== null) {
          update.encryptedApiKey = encryptAlertConfig(
            { apiKey },
            options.encryptionKey,
          );
          update.apiKeyPreview = maskApiKey(apiKey);
        }
      }

      const updated = await repository.updateTarget(
        projectId,
        targetId,
        update,
        currentTime,
      );
      if (updated === null) {
        throw new ReplayNotFoundError("Replay target not found");
      }
      return updated;
    },

    async deleteTarget(targetId, projectId = DEFAULT_PROJECT_ID) {
      if (!UUID_PATTERN.test(targetId)) {
        throw new ReplayNotFoundError("Replay target not found");
      }
      const deleted = await repository.deleteTarget(projectId, targetId);
      if (!deleted) {
        throw new ReplayNotFoundError("Replay target not found");
      }
    },

    async execute(principal, input, projectId = DEFAULT_PROJECT_ID) {
      if (!canViewContent(principal.role)) {
        throw new ReplayPermissionError(
          "Reviewer or admin content permission is required to run replay",
        );
      }
      if (typeof input !== "object" || input === null) {
        throw new ReplayValidationError("Request body must be an object");
      }
      if (typeof input.targetId !== "string" || !UUID_PATTERN.test(input.targetId)) {
        throw new ReplayNotFoundError("Replay target not found");
      }

      const currentTime = now();
      const target = await repository.getTarget(
        projectId,
        input.targetId,
        currentTime,
      );
      if (target === null) {
        throw new ReplayNotFoundError("Replay target not found");
      }
      if (!target.enabled) {
        throw new ReplayTargetDisabledError(
          `Replay target "${target.name}" is currently disabled`,
        );
      }

      const sourceTraceId = optionalId(input.sourceTraceId, "sourceTraceId", 128);
      const sourceSpanId = optionalId(input.sourceSpanId, "sourceSpanId", 128);
      if (sourceTraceId !== null) {
        const exists = await repository.traceExistsInProject(
          projectId,
          sourceTraceId,
        );
        if (!exists) {
          throw new ReplayNotFoundError("Source trace not found in this project");
        }
      }

      const model = requiredText(input.model, "model", 128);
      if (
        target.allowedModels.length > 0 &&
        !target.allowedModels.includes(model)
      ) {
        throw new ReplayValidationError(
          `Model "${model}" is not in the allowed models for target "${target.name}"`,
        );
      }

      if (target.todayRequestCount >= target.dailyRequestLimit) {
        throw new ReplayBudgetExceededError(
          `Daily replay request limit (${target.dailyRequestLimit}) reached for target "${target.name}"`,
        );
      }
      if (
        target.dailyBudgetMicros !== null &&
        target.todayCostMicros >= target.dailyBudgetMicros
      ) {
        throw new ReplayBudgetExceededError(
          `Daily replay cost budget reached for target "${target.name}"`,
        );
      }

      const messages = normalizeMessages(input.messages);
      const temperature = normalizeOptionalRange(
        input.temperature,
        "temperature",
        0,
        2,
      );
      const maxTokens = normalizeOptionalIntRange(
        input.maxTokens,
        "maxTokens",
        1,
        16_384,
      );
      const topP = normalizeOptionalRange(input.topP, "topP", 0, 1);

      const requestSummary: ReplayRequestSummary = {
        messageCount: messages.length,
        temperature,
        maxTokens,
        topP,
        toolExecutionDisabled: true,
      };

      const apiKey =
        target.encryptedApiKey === null
          ? null
          : decryptAlertConfig(target.encryptedApiKey, options.encryptionKey)
              .apiKey ?? null;

      const startedMs = Date.now();
      try {
        const completion = await executor.complete({
          baseUrl: target.baseUrl,
          apiKey,
          model,
          messages,
          temperature,
          maxTokens,
          topP,
          trafficTag: target.trafficTag,
        });
        const latencyMs = Math.max(0, Date.now() - startedMs);
        const price = await repository.findModelPrice(
          target.provider,
          completion.modelUsed,
          now(),
        );
        const costMicros =
          price !== null &&
          completion.inputTokens !== null &&
          completion.outputTokens !== null
            ? Number(
                computeReplayCostMicros(
                  completion.inputTokens,
                  completion.outputTokens,
                  completion.cachedInputTokens ?? 0,
                  price,
                ),
              )
            : null;
        const currency = price?.currency ?? "USD";

        const run = await repository.recordRun(projectId, {
          targetId: target.id,
          targetName: target.name,
          sourceTraceId,
          sourceSpanId,
          actorSubject: principal.subject,
          actorName: principal.displayName,
          trafficTag: target.trafficTag,
          provider: target.provider,
          baseUrl: target.baseUrl,
          model: completion.modelUsed,
          requestSummary,
          status: "completed",
          errorMessage: null,
          latencyMs,
          inputTokens: completion.inputTokens,
          outputTokens: completion.outputTokens,
          cachedInputTokens: completion.cachedInputTokens,
          costMicros,
          currency,
          finishReason: completion.finishReason,
        });

        return {
          run,
          outputText: completion.outputText,
          modelUsed: completion.modelUsed,
          finishReason: completion.finishReason,
          usage: {
            inputTokens: completion.inputTokens,
            outputTokens: completion.outputTokens,
            cachedInputTokens: completion.cachedInputTokens,
          },
          costMicros,
          currency,
          latencyMs,
          trafficTag: target.trafficTag,
          toolExecutionDisabled: true,
        };
      } catch (error) {
        const latencyMs = Math.max(0, Date.now() - startedMs);
        const errorMessage =
          error instanceof Error
            ? error.message.slice(0, 500)
            : "Replay execution failed";
        await repository.recordRun(projectId, {
          targetId: target.id,
          targetName: target.name,
          sourceTraceId,
          sourceSpanId,
          actorSubject: principal.subject,
          actorName: principal.displayName,
          trafficTag: target.trafficTag,
          provider: target.provider,
          baseUrl: target.baseUrl,
          model,
          requestSummary,
          status: "failed",
          errorMessage,
          latencyMs,
          inputTokens: null,
          outputTokens: null,
          cachedInputTokens: null,
          costMicros: null,
          currency: "USD",
          finishReason: null,
        });
        throw new ReplayExecutionError(errorMessage);
      }
    },
  };
}

export function computeReplayCostMicros(
  inputTokens: number,
  outputTokens: number,
  cachedInputTokens: number,
  price: ModelPriceRecord,
): bigint {
  const safeInput = Math.max(0, Math.trunc(inputTokens));
  const safeOutput = Math.max(0, Math.trunc(outputTokens));
  const safeCached = Math.min(safeInput, Math.max(0, Math.trunc(cachedInputTokens)));
  const cacheMissInput = safeInput - safeCached;
  return (
    proportionalCost(cacheMissInput, price.inputMicrosPerMillionTokens) +
    proportionalCost(safeCached, price.cachedInputMicrosPerMillionTokens) +
    proportionalCost(safeOutput, price.outputMicrosPerMillionTokens)
  );
}

function proportionalCost(tokens: number, microsPerMillion: bigint): bigint {
  if (tokens === 0 || microsPerMillion === 0n) {
    return 0n;
  }
  return (BigInt(tokens) * microsPerMillion + 500_000n) / 1_000_000n;
}

function normalizeMessages(raw: unknown): ReplayMessage[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ReplayValidationError("messages must contain at least one message");
  }
  if (raw.length > MAX_MESSAGES) {
    throw new ReplayValidationError(
      `messages must contain at most ${MAX_MESSAGES} entries`,
    );
  }
  let totalChars = 0;
  let hasNonEmpty = false;
  const messages: ReplayMessage[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) {
      throw new ReplayValidationError("Every message must be an object");
    }
    const record = item as Record<string, unknown>;
    if (
      record.role !== "system" &&
      record.role !== "user" &&
      record.role !== "assistant"
    ) {
      throw new ReplayValidationError(
        "Single-turn replay only allows system, user, or assistant messages (tool roles are disabled)",
      );
    }
    if (typeof record.content !== "string") {
      throw new ReplayValidationError("Message content must be a string");
    }
    totalChars += record.content.length;
    if (totalChars > MAX_TOTAL_CHARS) {
      throw new ReplayValidationError(
        `Total message length exceeds ${MAX_TOTAL_CHARS} characters`,
      );
    }
    if (record.content.trim() !== "") {
      hasNonEmpty = true;
    }
    messages.push({ role: record.role, content: record.content });
  }
  if (!hasNonEmpty) {
    throw new ReplayValidationError("At least one message must have non-empty content");
  }
  return messages;
}

function normalizeBaseUrl(raw: unknown): string {
  const value = requiredText(raw, "baseUrl", 500);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new ReplayValidationError("baseUrl must be a valid HTTP(S) URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new ReplayValidationError("baseUrl must use http:// or https://");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new ReplayValidationError(
      "baseUrl must not embed username or password credentials",
    );
  }
  return parsed.toString().replace(/\/+$/, "");
}

function normalizeAllowedModels(
  raw: unknown,
  defaultModel: string,
): string[] {
  if (raw === undefined) {
    return [defaultModel];
  }
  if (!Array.isArray(raw)) {
    throw new ReplayValidationError("allowedModels must be an array of strings");
  }
  const seen = new Set<string>();
  const models: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") {
      throw new ReplayValidationError("allowedModels entries must be strings");
    }
    const trimmed = entry.trim();
    if (trimmed === "") {
      continue;
    }
    if (trimmed.length > 128) {
      throw new ReplayValidationError("Model name must be at most 128 characters");
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      models.push(trimmed);
    }
  }
  if (models.length > 0 && !seen.has(defaultModel)) {
    models.unshift(defaultModel);
  }
  return models;
}

function normalizeTrafficTag(raw: unknown): string {
  if (raw === undefined || raw === null) {
    return "runprism_replay";
  }
  if (typeof raw !== "string") {
    throw new ReplayValidationError("trafficTag must be a string");
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return "runprism_replay";
  }
  if (!TRAFFIC_TAG_PATTERN.test(trimmed)) {
    throw new ReplayValidationError(
      "trafficTag must be 1-64 alphanumeric, dot, underscore, colon, or hyphen characters",
    );
  }
  return trimmed;
}

function normalizePositiveInt(
  raw: unknown,
  name: string,
  max: number,
): number {
  if (
    typeof raw !== "number" ||
    !Number.isInteger(raw) ||
    raw < 1 ||
    raw > max
  ) {
    throw new ReplayValidationError(`${name} must be an integer between 1 and ${max}`);
  }
  return raw;
}

function normalizeOptionalBudget(raw: unknown): number | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (
    typeof raw !== "number" ||
    !Number.isInteger(raw) ||
    raw < 0 ||
    raw > 100_000_000_000
  ) {
    throw new ReplayValidationError(
      "dailyBudgetMicros must be a non-negative integer or null",
    );
  }
  return raw;
}

function normalizeOptionalRange(
  raw: unknown,
  name: string,
  min: number,
  max: number,
): number | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < min || raw > max) {
    throw new ReplayValidationError(`${name} must be between ${min} and ${max}`);
  }
  return raw;
}

function normalizeOptionalIntRange(
  raw: unknown,
  name: string,
  min: number,
  max: number,
): number | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (
    typeof raw !== "number" ||
    !Number.isInteger(raw) ||
    raw < min ||
    raw > max
  ) {
    throw new ReplayValidationError(
      `${name} must be an integer between ${min} and ${max}`,
    );
  }
  return raw;
}

function requiredText(raw: unknown, name: string, maxLength: number): string {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (value === "" || value.length > maxLength) {
    throw new ReplayValidationError(`${name} must be 1-${maxLength} characters`);
  }
  return value;
}

function optionalId(
  raw: unknown,
  name: string,
  maxLength: number,
): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== "string") {
    throw new ReplayValidationError(`${name} must be a string`);
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return null;
  }
  if (trimmed.length > maxLength) {
    throw new ReplayValidationError(
      `${name} must be at most ${maxLength} characters`,
    );
  }
  return trimmed;
}

function optionalSecret(raw: unknown): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== "string") {
    throw new ReplayValidationError("apiKey must be a string");
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return null;
  }
  if (trimmed.length > 512) {
    throw new ReplayValidationError("apiKey is too long");
  }
  return trimmed;
}

function maskApiKey(apiKey: string): string {
  if (apiKey.length <= 8) {
    return "••••";
  }
  return `${apiKey.slice(0, 3)}…${apiKey.slice(-4)}`;
}
