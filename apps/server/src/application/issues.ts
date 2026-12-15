import {
  DEFAULT_PROJECT_ID,
  ISSUE_RULE_VERSION,
  extractRuntimeIssueSignals,
  type Environment,
  type ExtractedRuntimeIssueSignal,
  type IssueCreateRequest,
  type IssueDatasetCaseLinkRequest,
  type IssueDatasetCaseLinkResponse,
  type IssueDetail,
  type IssueListQuery,
  type IssueListResponse,
  type IssueOutcome,
  type IssueSignalSource,
  type IssueStatus,
  type IssueStatusFilter,
  type IssueSyncResponse,
  type IssueTraceLinkRequest,
  type IssueTraceRemoveRequest,
  type IssueUpdateRequest,
  type RuntimeIssueTraceInput,
} from "@runprism/contracts";

import type { HumanPrincipal } from "./auth.js";

const VALID_ENVIRONMENTS = new Set<Environment>([
  "dev",
  "staging",
  "prod",
  "test",
]);
const VALID_STATUSES = new Set<IssueStatus>([
  "new",
  "investigating",
  "awaiting_verification",
  "verified",
  "reopened",
  "ignored",
]);
const VALID_STATUS_FILTERS = new Set<IssueStatusFilter>([
  "open",
  "all",
  ...VALID_STATUSES,
]);
const VALID_SIGNAL_SOURCES = new Set<IssueSignalSource>([
  "runtime_failure",
  "evaluation_failed",
  "negative_feedback",
  "review_open",
  "manual",
]);
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface NormalizedIssueListQuery {
  status: IssueStatusFilter;
  environment?: Environment;
  appName?: string;
  serviceVersion?: string;
  signalSource?: IssueSignalSource;
  startedAfter?: string;
  startedBefore?: string;
  search?: string;
  limit: number;
}

export interface IssueActor {
  subject: string;
  displayName: string;
}

export interface IssueUpdatePatch {
  status?: IssueStatus;
  isCritical?: boolean;
  title?: string;
  fixedServiceVersion?: string | null;
  verifiedAt?: string | null;
  verifiedReportUrl?: string | null;
  ignoredReason?: string | null;
  suspectedRecurrence?: boolean;
  note?: string;
}

export interface IssueSyncTraceRow extends RuntimeIssueTraceInput {}

export interface IssueRepository {
  list(
    query: NormalizedIssueListQuery,
    projectId: string,
  ): Promise<IssueListResponse>;
  getById(issueId: string, projectId: string): Promise<IssueDetail | null>;
  createManual(
    input: {
      title: string;
      signalSource: IssueSignalSource;
      environment: string;
      appName: string;
      operationName: string;
      errorType: string;
      errorTemplate: string;
      isCritical: boolean;
      traceId?: string;
      note?: string;
    },
    actor: IssueActor,
    projectId: string,
  ): Promise<IssueDetail>;
  update(
    issueId: string,
    patch: IssueUpdatePatch,
    previous: IssueDetail,
    actor: IssueActor,
    projectId: string,
  ): Promise<IssueDetail>;
  linkTrace(
    issueId: string,
    input: { traceId: string; outcome?: IssueOutcome; note?: string },
    actor: IssueActor,
    projectId: string,
  ): Promise<IssueDetail>;
  removeTrace(
    issueId: string,
    traceId: string,
    reason: string | null,
    actor: IssueActor,
    projectId: string,
  ): Promise<IssueDetail>;
  linkDatasetCase(
    issueId: string,
    input: IssueDatasetCaseLinkRequest,
    actor: IssueActor,
    projectId: string,
  ): Promise<IssueDatasetCaseLinkResponse>;
  listProjectRuntimeTraceInputs(
    projectId: string,
    limit: number,
  ): Promise<IssueSyncTraceRow[]>;
  upsertRuntimeSignals(
    trace: RuntimeIssueTraceInput,
    signals: ExtractedRuntimeIssueSignal[],
  ): Promise<{ issuesTouched: number; linksRecorded: number }>;
}

export interface IssueService {
  list(query: IssueListQuery, projectId?: string): Promise<IssueListResponse>;
  get(issueId: string, projectId?: string): Promise<IssueDetail>;
  create(
    request: IssueCreateRequest,
    principal: HumanPrincipal,
    projectId?: string,
  ): Promise<IssueDetail>;
  update(
    issueId: string,
    request: IssueUpdateRequest,
    principal: HumanPrincipal,
    projectId?: string,
  ): Promise<IssueDetail>;
  linkTrace(
    issueId: string,
    request: IssueTraceLinkRequest,
    principal: HumanPrincipal,
    projectId?: string,
  ): Promise<IssueDetail>;
  removeTrace(
    issueId: string,
    traceId: string,
    request: IssueTraceRemoveRequest,
    principal: HumanPrincipal,
    projectId?: string,
  ): Promise<IssueDetail>;
  linkDatasetCase(
    issueId: string,
    request: IssueDatasetCaseLinkRequest,
    principal: HumanPrincipal,
    projectId?: string,
  ): Promise<IssueDatasetCaseLinkResponse>;
  syncProject(
    projectId?: string,
    options?: { limit?: number },
  ): Promise<IssueSyncResponse>;
}

export class IssueValidationError extends Error {}
export class IssueNotFoundError extends Error {}
export class IssueConflictError extends Error {}

export function createIssueService(repository: IssueRepository): IssueService {
  return {
    async list(query, projectId = DEFAULT_PROJECT_ID) {
      return repository.list(normalizeIssueListQuery(query), projectId);
    },

    async get(issueId, projectId = DEFAULT_PROJECT_ID) {
      assertUuid(issueId, "issueId");
      const detail = await repository.getById(issueId, projectId);
      if (detail === null) {
        throw new IssueNotFoundError(`Issue ${issueId} was not found`);
      }
      return detail;
    },

    async create(request, principal, projectId = DEFAULT_PROJECT_ID) {
      const title = request.title?.trim() ?? "";
      if (title === "") {
        throw new IssueValidationError("title is required");
      }
      if (title.length > 180) {
        throw new IssueValidationError("title must be 180 characters or fewer");
      }
      const signalSource = request.signalSource ?? "manual";
      if (!VALID_SIGNAL_SOURCES.has(signalSource)) {
        throw new IssueValidationError(`invalid signalSource: ${signalSource}`);
      }
      const environment = normalizeOptionalString(request.environment) ?? "";
      if (
        environment !== "" &&
        !VALID_ENVIRONMENTS.has(environment as Environment)
      ) {
        throw new IssueValidationError(`invalid environment: ${environment}`);
      }
      const traceId = normalizeOptionalString(request.traceId);
      return repository.createManual(
        {
          title,
          signalSource,
          environment,
          appName: normalizeOptionalString(request.appName) ?? "",
          operationName: normalizeOptionalString(request.operationName) ?? "",
          errorType: normalizeOptionalString(request.errorType) ?? "",
          errorTemplate: normalizeOptionalString(request.errorTemplate) ?? "",
          isCritical: request.isCritical === true,
          ...(traceId !== undefined ? { traceId } : {}),
          ...(normalizeOptionalString(request.note) !== undefined
            ? { note: normalizeOptionalString(request.note) }
            : {}),
        },
        toActor(principal),
        projectId,
      );
    },

    async update(issueId, request, principal, projectId = DEFAULT_PROJECT_ID) {
      assertUuid(issueId, "issueId");
      const existing = await repository.getById(issueId, projectId);
      if (existing === null) {
        throw new IssueNotFoundError(`Issue ${issueId} was not found`);
      }

      const patch: IssueUpdatePatch = {};

      if (request.title !== undefined) {
        const title = request.title.trim();
        if (title === "" || title.length > 180) {
          throw new IssueValidationError(
            "title must be between 1 and 180 characters",
          );
        }
        patch.title = title;
      }

      if (request.isCritical !== undefined) {
        patch.isCritical = Boolean(request.isCritical);
      }

      if (request.fixedServiceVersion !== undefined) {
        patch.fixedServiceVersion =
          normalizeOptionalString(request.fixedServiceVersion) ?? null;
      }

      if (request.verifiedReportUrl !== undefined) {
        patch.verifiedReportUrl =
          normalizeOptionalString(request.verifiedReportUrl) ?? null;
      }

      if (request.ignoredReason !== undefined) {
        patch.ignoredReason =
          normalizeOptionalString(request.ignoredReason) ?? null;
      }

      if (request.clearSuspectedRecurrence === true) {
        patch.suspectedRecurrence = false;
      }

      const note = normalizeOptionalString(request.note);
      if (note !== undefined) {
        patch.note = note;
      }

      if (request.status !== undefined) {
        if (!VALID_STATUSES.has(request.status)) {
          throw new IssueValidationError(`invalid status: ${request.status}`);
        }
        const effectiveFixedVersion =
          patch.fixedServiceVersion !== undefined
            ? patch.fixedServiceVersion
            : existing.fixedServiceVersion;
        const effectiveIgnoredReason =
          patch.ignoredReason !== undefined
            ? patch.ignoredReason
            : existing.ignoredReason;

        if (request.status === "awaiting_verification") {
          if (effectiveFixedVersion === null || effectiveFixedVersion === "") {
            throw new IssueValidationError(
              "fixedServiceVersion is required before moving an issue to awaiting_verification",
            );
          }
          if (existing.linkedCaseCount < 1) {
            throw new IssueValidationError(
              "At least one linked regression case is required before moving an issue to awaiting_verification",
            );
          }
        }

        if (request.status === "verified") {
          if (effectiveFixedVersion === null || effectiveFixedVersion === "") {
            throw new IssueValidationError(
              "fixedServiceVersion is required before verifying an issue",
            );
          }
          patch.verifiedAt = new Date().toISOString();
          patch.suspectedRecurrence = false;
        }

        if (request.status === "ignored") {
          if (effectiveIgnoredReason === null || effectiveIgnoredReason === "") {
            throw new IssueValidationError(
              "ignoredReason is required when ignoring an issue",
            );
          }
        }

        if (
          request.status === "reopened" ||
          request.status === "investigating" ||
          request.status === "new"
        ) {
          patch.suspectedRecurrence = false;
        }

        patch.status = request.status;
      }

      if (Object.keys(patch).length === 0) {
        return existing;
      }

      return repository.update(
        issueId,
        patch,
        existing,
        toActor(principal),
        projectId,
      );
    },

    async linkTrace(
      issueId,
      request,
      principal,
      projectId = DEFAULT_PROJECT_ID,
    ) {
      assertUuid(issueId, "issueId");
      const traceId = request.traceId?.trim() ?? "";
      if (traceId === "") {
        throw new IssueValidationError("traceId is required");
      }
      if (
        request.outcome !== undefined &&
        request.outcome !== "failed" &&
        request.outcome !== "recovered"
      ) {
        throw new IssueValidationError(`invalid outcome: ${request.outcome}`);
      }
      return repository.linkTrace(
        issueId,
        {
          traceId,
          ...(request.outcome !== undefined ? { outcome: request.outcome } : {}),
          ...(normalizeOptionalString(request.note) !== undefined
            ? { note: normalizeOptionalString(request.note) }
            : {}),
        },
        toActor(principal),
        projectId,
      );
    },

    async removeTrace(
      issueId,
      traceId,
      request,
      principal,
      projectId = DEFAULT_PROJECT_ID,
    ) {
      assertUuid(issueId, "issueId");
      if (traceId.trim() === "") {
        throw new IssueValidationError("traceId is required");
      }
      return repository.removeTrace(
        issueId,
        traceId.trim(),
        normalizeOptionalString(request.reason) ?? null,
        toActor(principal),
        projectId,
      );
    },

    async linkDatasetCase(
      issueId,
      request,
      principal,
      projectId = DEFAULT_PROJECT_ID,
    ) {
      assertUuid(issueId, "issueId");
      assertUuid(request.datasetId, "datasetId");
      assertUuid(request.datasetRevisionId, "datasetRevisionId");
      const caseId = request.caseId?.trim() ?? "";
      if (caseId === "") {
        throw new IssueValidationError("caseId is required");
      }
      return repository.linkDatasetCase(
        issueId,
        {
          datasetId: request.datasetId,
          datasetRevisionId: request.datasetRevisionId,
          caseId,
          sourceTraceId: normalizeOptionalString(request.sourceTraceId) ?? null,
        },
        toActor(principal),
        projectId,
      );
    },

    async syncProject(projectId = DEFAULT_PROJECT_ID, options = {}) {
      const limit = Math.min(Math.max(options.limit ?? 500, 1), 2000);
      const traces = await repository.listProjectRuntimeTraceInputs(
        projectId,
        limit,
      );
      let issuesTouched = 0;
      let linksRecorded = 0;
      for (const trace of traces) {
        const signals = extractRuntimeIssueSignals(trace);
        if (signals.length === 0) {
          continue;
        }
        const result = await repository.upsertRuntimeSignals(trace, signals);
        issuesTouched += result.issuesTouched;
        linksRecorded += result.linksRecorded;
      }
      return {
        scannedTraces: traces.length,
        issuesTouched,
        linksRecorded,
      };
    },
  };
}

export function normalizeIssueListQuery(
  query: IssueListQuery,
): NormalizedIssueListQuery {
  const status = query.status ?? "open";
  if (!VALID_STATUS_FILTERS.has(status)) {
    throw new IssueValidationError(`invalid status filter: ${status}`);
  }
  const normalized: NormalizedIssueListQuery = {
    status,
    limit: normalizeLimit(query.limit),
  };

  if (query.environment !== undefined && (query.environment as string) !== "") {
    if (!VALID_ENVIRONMENTS.has(query.environment)) {
      throw new IssueValidationError(
        `invalid environment: ${String(query.environment)}`,
      );
    }
    normalized.environment = query.environment;
  }

  if (query.signalSource !== undefined && (query.signalSource as string) !== "") {
    if (!VALID_SIGNAL_SOURCES.has(query.signalSource)) {
      throw new IssueValidationError(
        `invalid signalSource: ${String(query.signalSource)}`,
      );
    }
    normalized.signalSource = query.signalSource;
  }

  const appName = normalizeOptionalString(query.appName);
  if (appName !== undefined) {
    normalized.appName = appName;
  }

  const serviceVersion = normalizeOptionalString(query.serviceVersion);
  if (serviceVersion !== undefined) {
    normalized.serviceVersion = serviceVersion;
  }

  const search = normalizeOptionalString(query.search);
  if (search !== undefined) {
    normalized.search = search;
  }

  const startedAfter = normalizeOptionalTimestamp(
    query.startedAfter,
    "startedAfter",
  );
  const startedBefore = normalizeOptionalTimestamp(
    query.startedBefore,
    "startedBefore",
  );
  if (
    startedAfter !== undefined &&
    startedBefore !== undefined &&
    new Date(startedAfter).getTime() >= new Date(startedBefore).getTime()
  ) {
    throw new IssueValidationError("startedAfter must be before startedBefore");
  }
  if (startedAfter !== undefined) {
    normalized.startedAfter = startedAfter;
  }
  if (startedBefore !== undefined) {
    normalized.startedBefore = startedBefore;
  }

  return normalized;
}

export function getIssueRuleVersion(): string {
  return ISSUE_RULE_VERSION;
}

function normalizeLimit(raw: number | string | undefined): number {
  if (raw === undefined || raw === "") {
    return 50;
  }
  const parsed = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 200) {
    throw new IssueValidationError("limit must be an integer between 1 and 200");
  }
  return parsed;
}

function normalizeOptionalString(
  value: string | null | undefined,
): string | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function normalizeOptionalTimestamp(
  value: string | undefined,
  field: string,
): string | undefined {
  const trimmed = normalizeOptionalString(value);
  if (trimmed === undefined) {
    return undefined;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new IssueValidationError(`${field} must be a valid ISO timestamp`);
  }
  return parsed.toISOString();
}

function assertUuid(value: string | undefined, field: string): void {
  if (value === undefined || !UUID_PATTERN.test(value)) {
    throw new IssueValidationError(`${field} must be a valid UUID`);
  }
}

function toActor(principal: HumanPrincipal): IssueActor {
  return {
    subject: principal.subject,
    displayName: principal.displayName,
  };
}
