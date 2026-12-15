import type {
  TraceCandidate,
  TraceCandidateActionResponse,
  TraceCandidateCounts,
  TraceCandidateDismissRequest,
  TraceCandidateFilter,
  TraceCandidateListQuery,
  TraceCandidateListResponse,
} from "@runprism/contracts";

import type { HumanPrincipal } from "./auth.js";
import { DEFAULT_PROJECT_ID } from "./projects.js";

export interface CandidateCursor {
  startedAt: string;
  traceId: string;
}

export interface NormalizedCandidateListQuery {
  projectId: string;
  startedAfter: string;
  startedBefore?: string;
  environment?: string;
  appName?: string;
  serviceVersion?: string;
  filter: TraceCandidateFilter;
  search?: string;
  cursor?: CandidateCursor;
  limit: number;
}

export interface CandidateRepositoryPage {
  counts: TraceCandidateCounts;
  total: number;
  items: TraceCandidate[];
  nextCursor: CandidateCursor | null;
}

export interface CandidateRepository {
  list(
    query: NormalizedCandidateListQuery,
  ): Promise<CandidateRepositoryPage>;
  dismiss(
    projectId: string,
    traceId: string,
    principal: HumanPrincipal,
    reason: string | null,
    now: Date,
  ): Promise<boolean>;
  restore(projectId: string, traceId: string): Promise<boolean>;
}

export interface CandidateService {
  list(
    query: TraceCandidateListQuery,
    projectId?: string,
  ): Promise<TraceCandidateListResponse>;
  dismiss(
    traceId: string,
    principal: HumanPrincipal,
    input: TraceCandidateDismissRequest,
    projectId?: string,
  ): Promise<TraceCandidateActionResponse>;
  restore(
    traceId: string,
    projectId?: string,
  ): Promise<TraceCandidateActionResponse>;
}

export interface CandidateServiceOptions {
  now?: () => Date;
  windowHours?: number;
}

export class CandidateNotFoundError extends Error {
  constructor() {
    super("Candidate trace not found");
    this.name = "CandidateNotFoundError";
  }
}

export class CandidateValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CandidateValidationError";
  }
}

export function createCandidateService(
  repository: CandidateRepository,
  options: CandidateServiceOptions = {},
): CandidateService {
  const now = options.now ?? (() => new Date());
  const windowHours = options.windowHours ?? 24 * 30;
  return {
    async list(query, projectId = DEFAULT_PROJECT_ID) {
      const generatedAt = now();
      const normalized = normalizeCandidateListQuery(
        query,
        generatedAt,
        windowHours,
        projectId,
      );
      const page = await repository.list(normalized);
      return {
        windowHours,
        startedAfter: normalized.startedAfter,
        startedBefore: normalized.startedBefore ?? null,
        generatedAt: generatedAt.toISOString(),
        counts: page.counts,
        total: page.total,
        items: page.items,
        nextCursor:
          page.nextCursor === null
            ? null
            : encodeCandidateCursor(page.nextCursor),
      };
    },

    async dismiss(
      traceId,
      principal,
      input,
      projectId = DEFAULT_PROJECT_ID,
    ) {
      const normalizedTraceId = traceId.trim();
      if (normalizedTraceId === "" || normalizedTraceId.length > 256) {
        throw new CandidateValidationError("traceId must be 1-256 characters");
      }
      const reason = optionalText(input?.reason, "reason", 1000);
      const updated = await repository.dismiss(
        projectId,
        normalizedTraceId,
        principal,
        reason,
        now(),
      );
      if (!updated) {
        throw new CandidateNotFoundError();
      }
      return { traceId: normalizedTraceId, dismissed: true };
    },

    async restore(traceId, projectId = DEFAULT_PROJECT_ID) {
      const normalizedTraceId = traceId.trim();
      if (normalizedTraceId === "" || normalizedTraceId.length > 256) {
        throw new CandidateValidationError("traceId must be 1-256 characters");
      }
      const restored = await repository.restore(
        projectId,
        normalizedTraceId,
      );
      if (!restored) {
        throw new CandidateNotFoundError();
      }
      return { traceId: normalizedTraceId, dismissed: false };
    },
  };
}

const CANDIDATE_FILTERS = new Set<TraceCandidateFilter>([
  "active",
  "negative_feedback",
  "review_open",
  "runtime_failure",
  "evaluation_failed",
  "evaluation_blocked",
  "dismissed",
]);

const CANDIDATE_ENVIRONMENTS = new Set(["prod", "staging", "dev", "test"]);

export function normalizeCandidateListQuery(
  query: TraceCandidateListQuery,
  now: Date,
  windowHours: number,
  projectId = DEFAULT_PROJECT_ID,
): NormalizedCandidateListQuery {
  const filter = query.filter ?? "active";
  if (!CANDIDATE_FILTERS.has(filter)) {
    throw new CandidateValidationError("Invalid candidate filter");
  }
  const parsedStartedAfter = optionalTimestamp(
    query.startedAfter,
    "startedAfter",
  );
  const parsedStartedBefore = optionalTimestamp(
    query.startedBefore,
    "startedBefore",
  );
  const startedAfterDate =
    parsedStartedAfter ??
    new Date(now.getTime() - windowHours * 60 * 60 * 1000);
  if (
    parsedStartedBefore !== null &&
    parsedStartedBefore.getTime() <= startedAfterDate.getTime()
  ) {
    throw new CandidateValidationError(
      "startedBefore must be later than startedAfter",
    );
  }
  const environment = optionalEnvironment(query.environment);
  const appName = optionalText(query.appName, "appName", 256);
  const serviceVersion = optionalText(
    query.serviceVersion,
    "serviceVersion",
    256,
  );
  const search = optionalText(query.search, "search", 256);
  const requestedLimit = Number(query.limit ?? 50);
  const limit = Number.isFinite(requestedLimit)
    ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 100)
    : 50;
  return {
    projectId,
    startedAfter: startedAfterDate.toISOString(),
    ...(parsedStartedBefore === null
      ? {}
      : { startedBefore: parsedStartedBefore.toISOString() }),
    ...(environment === null ? {} : { environment }),
    ...(appName === null ? {} : { appName }),
    ...(serviceVersion === null ? {} : { serviceVersion }),
    filter,
    ...(search === null ? {} : { search }),
    ...(query.cursor === undefined
      ? {}
      : { cursor: decodeCandidateCursor(query.cursor) }),
    limit,
  };
}

export function encodeCandidateCursor(cursor: CandidateCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function decodeCandidateCursor(value: string): CandidateCursor {
  try {
    const parsed = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    ) as unknown;
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("startedAt" in parsed) ||
      !("traceId" in parsed) ||
      typeof parsed.startedAt !== "string" ||
      typeof parsed.traceId !== "string" ||
      Number.isNaN(new Date(parsed.startedAt).getTime()) ||
      parsed.traceId === ""
    ) {
      throw new Error("invalid candidate cursor");
    }
    return {
      startedAt: new Date(parsed.startedAt).toISOString(),
      traceId: parsed.traceId,
    };
  } catch {
    throw new CandidateValidationError("Invalid candidate cursor");
  }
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
    throw new CandidateValidationError(`${name} must be text`);
  }
  const normalized = value.trim();
  if (normalized.length > maxLength) {
    throw new CandidateValidationError(
      `${name} must be at most ${maxLength} characters`,
    );
  }
  return normalized === "" ? null : normalized;
}

function optionalTimestamp(
  value: string | undefined,
  name: string,
): Date | null {
  const normalized = optionalText(value, name, 64);
  if (normalized === null) {
    return null;
  }
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) {
    throw new CandidateValidationError(`${name} must be an ISO timestamp`);
  }
  return parsed;
}

function optionalEnvironment(value: string | undefined): string | null {
  const normalized = optionalText(value, "environment", 32);
  if (normalized === null || normalized === "all") {
    return null;
  }
  if (!CANDIDATE_ENVIRONMENTS.has(normalized)) {
    throw new CandidateValidationError("Invalid environment filter");
  }
  return normalized;
}
