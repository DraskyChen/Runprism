import type {
  PromptDiffLine,
  PromptRegistryResponse,
  PromptRegistryStatus,
  PromptVersionComparison,
  PromptVersionCreateRequest,
  PromptVersionDetail,
  PromptVersionSummary,
  PromptVersionUpdateRequest,
} from "@runprism/contracts";

import type { HumanPrincipal } from "./auth.js";
import { DEFAULT_PROJECT_ID } from "./projects.js";

export interface NormalizedPromptVersion {
  promptVersion: string;
  name: string;
  owner: string | null;
  description: string | null;
  status: PromptRegistryStatus;
  content: string | null;
}

export interface NormalizedPromptVersionUpdate {
  name?: string;
  owner?: string | null;
  description?: string | null;
  status?: PromptRegistryStatus;
}

export interface PromptRegistryRepository {
  list(projectId: string): Promise<PromptRegistryResponse>;
  get(
    projectId: string,
    promptVersion: string,
  ): Promise<PromptVersionDetail | null>;
  create(
    projectId: string,
    principal: HumanPrincipal,
    input: NormalizedPromptVersion,
  ): Promise<PromptVersionSummary>;
  update(
    projectId: string,
    principal: HumanPrincipal,
    promptVersion: string,
    input: NormalizedPromptVersionUpdate,
  ): Promise<PromptVersionDetail>;
}

export interface PromptRegistryService {
  list(projectId?: string): Promise<PromptRegistryResponse>;
  get(
    promptVersion: string,
    projectId?: string,
  ): Promise<PromptVersionDetail | null>;
  create(
    principal: HumanPrincipal,
    input: PromptVersionCreateRequest,
    projectId?: string,
  ): Promise<PromptVersionSummary>;
  update(
    principal: HumanPrincipal,
    promptVersion: string,
    input: PromptVersionUpdateRequest,
    projectId?: string,
  ): Promise<PromptVersionDetail>;
  compare(
    baselineVersion: string,
    candidateVersion: string,
    projectId?: string,
  ): Promise<PromptVersionComparison>;
}

export class PromptRegistryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PromptRegistryValidationError";
  }
}

export class PromptVersionConflictError extends Error {
  constructor() {
    super("This prompt version is already registered");
    this.name = "PromptVersionConflictError";
  }
}

export class PromptVersionNotFoundError extends Error {
  constructor() {
    super("Prompt version not found");
    this.name = "PromptVersionNotFoundError";
  }
}

const PROMPT_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function createPromptRegistryService(
  repository: PromptRegistryRepository,
): PromptRegistryService {
  return {
    list(projectId = DEFAULT_PROJECT_ID) {
      return repository.list(projectId);
    },
    get(promptVersion, projectId = DEFAULT_PROJECT_ID) {
      const normalized = normalizePromptVersion(promptVersion);
      return repository.get(projectId, normalized);
    },
    create(principal, input, projectId = DEFAULT_PROJECT_ID) {
      if (typeof input !== "object" || input === null) {
        throw new PromptRegistryValidationError(
          "Request body must be an object",
        );
      }
      const promptVersion = requiredText(
        input.promptVersion,
        "promptVersion",
        128,
      );
      if (!PROMPT_VERSION_PATTERN.test(promptVersion)) {
        throw new PromptRegistryValidationError(
          "promptVersion contains unsupported characters",
        );
      }
      const name = optionalText(input.name, "name", 120) ?? promptVersion;
      const owner =
        optionalText(input.owner, "owner", 120) ?? principal.displayName;
      const description = optionalText(
        input.description,
        "description",
        4000,
      );
      const status = input.status ?? "active";
      if (status !== "active" && status !== "deprecated") {
        throw new PromptRegistryValidationError(
          "status must be active or deprecated",
        );
      }
      const content = optionalContent(input.content);
      return repository.create(projectId, principal, {
        promptVersion,
        name,
        owner,
        description,
        status,
        content,
      });
    },
    update(
      principal,
      promptVersion,
      input,
      projectId = DEFAULT_PROJECT_ID,
    ) {
      const normalizedVersion = normalizePromptVersion(promptVersion);
      const normalized = normalizeUpdate(input);
      return repository.update(
        projectId,
        principal,
        normalizedVersion,
        normalized,
      );
    },
    async compare(
      baselineVersion,
      candidateVersion,
      projectId = DEFAULT_PROJECT_ID,
    ) {
      const baseline = normalizePromptVersion(baselineVersion);
      const candidate = normalizePromptVersion(candidateVersion);
      if (baseline === candidate) {
        throw new PromptRegistryValidationError(
          "baseline and candidate versions must be different",
        );
      }
      const [baselineDetail, candidateDetail] = await Promise.all([
        repository.get(projectId, baseline),
        repository.get(projectId, candidate),
      ]);
      if (baselineDetail === null || candidateDetail === null) {
        throw new PromptVersionNotFoundError();
      }
      return {
        baseline: baselineDetail.prompt,
        candidate: candidateDetail.prompt,
        diff: diffPromptContent(
          baselineDetail.content,
          candidateDetail.content,
        ),
      };
    },
  };
}

function normalizePromptVersion(value: string): string {
  const normalized = requiredText(value, "promptVersion", 128);
  if (!PROMPT_VERSION_PATTERN.test(normalized)) {
    throw new PromptRegistryValidationError(
      "promptVersion contains unsupported characters",
    );
  }
  return normalized;
}

function normalizeUpdate(
  input: PromptVersionUpdateRequest,
): NormalizedPromptVersionUpdate {
  if (typeof input !== "object" || input === null) {
    throw new PromptRegistryValidationError(
      "Request body must be an object",
    );
  }
  const update: NormalizedPromptVersionUpdate = {};
  if (input.name !== undefined) {
    update.name = requiredText(input.name, "name", 120);
  }
  if (input.owner !== undefined) {
    update.owner = nullableText(input.owner, "owner", 120);
  }
  if (input.description !== undefined) {
    update.description = nullableText(
      input.description,
      "description",
      4000,
    );
  }
  if (input.status !== undefined) {
    if (input.status !== "active" && input.status !== "deprecated") {
      throw new PromptRegistryValidationError(
        "status must be active or deprecated",
      );
    }
    update.status = input.status;
  }
  if (Object.keys(update).length === 0) {
    throw new PromptRegistryValidationError(
      "At least one metadata field must be updated",
    );
  }
  return update;
}

function requiredText(
  value: string | undefined,
  name: string,
  maxLength: number,
): string {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (normalized === "" || normalized.length > maxLength) {
    throw new PromptRegistryValidationError(
      `${name} must be 1-${maxLength} characters`,
    );
  }
  return normalized;
}

function optionalText(
  value: string | undefined,
  name: string,
  maxLength: number,
): string | null {
  if (value === undefined) {
    return null;
  }
  if (typeof value !== "string") {
    throw new PromptRegistryValidationError(`${name} must be text`);
  }
  const normalized = value.trim();
  if (normalized.length > maxLength) {
    throw new PromptRegistryValidationError(
      `${name} must be at most ${maxLength} characters`,
    );
  }
  return normalized === "" ? null : normalized;
}

function nullableText(
  value: string | null,
  name: string,
  maxLength: number,
): string | null {
  if (value === null) {
    return null;
  }
  if (typeof value !== "string") {
    throw new PromptRegistryValidationError(`${name} must be text`);
  }
  const normalized = value.trim();
  if (normalized.length > maxLength) {
    throw new PromptRegistryValidationError(
      `${name} must be at most ${maxLength} characters`,
    );
  }
  return normalized === "" ? null : normalized;
}

function optionalContent(value: string | undefined): string | null {
  if (value === undefined) {
    return null;
  }
  if (typeof value !== "string") {
    throw new PromptRegistryValidationError("content must be text");
  }
  if (value.length > 50_000) {
    throw new PromptRegistryValidationError(
      "content must be at most 50000 characters",
    );
  }
  return value.trim() === "" ? null : value;
}

function diffPromptContent(
  baseline: string | null,
  candidate: string | null,
): PromptDiffLine[] {
  if (baseline === null || candidate === null) {
    throw new PromptRegistryValidationError(
      "Both prompt versions need registered content for comparison",
    );
  }
  const before = baseline.split(/\r?\n/);
  const after = candidate.split(/\r?\n/);
  if (before.length * after.length > 1_500_000) {
    return [
      { kind: "removed", text: baseline },
      { kind: "added", text: candidate },
    ];
  }
  const table = Array.from({ length: before.length + 1 }, () =>
    Array<number>(after.length + 1).fill(0),
  );
  for (let left = before.length - 1; left >= 0; left -= 1) {
    for (let right = after.length - 1; right >= 0; right -= 1) {
      table[left]![right] =
        before[left] === after[right]
          ? (table[left + 1]?.[right + 1] ?? 0) + 1
          : Math.max(
              table[left + 1]?.[right] ?? 0,
              table[left]?.[right + 1] ?? 0,
            );
    }
  }
  const diff: PromptDiffLine[] = [];
  let left = 0;
  let right = 0;
  while (left < before.length || right < after.length) {
    if (
      left < before.length &&
      right < after.length &&
      before[left] === after[right]
    ) {
      diff.push({ kind: "equal", text: before[left] ?? "" });
      left += 1;
      right += 1;
    } else if (
      right < after.length &&
      (left === before.length ||
        (table[left]?.[right + 1] ?? 0) >=
          (table[left + 1]?.[right] ?? 0))
    ) {
      diff.push({ kind: "added", text: after[right] ?? "" });
      right += 1;
    } else {
      diff.push({ kind: "removed", text: before[left] ?? "" });
      left += 1;
    }
  }
  return diff;
}
