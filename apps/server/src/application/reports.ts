import {
  DEFAULT_PROJECT_ID,
  evaluateReleaseReport,
  normalizeReleaseGatePolicy,
  renderReleaseReportMarkdown,
  type EvaluatedReleaseReport,
  type ExperimentDetail,
  type ReleaseExperimentInput,
  type ReleaseGatePolicySnapshot,
  type ReleaseReportCreateRequest,
  type ReleaseReportDetail,
  type ReleaseReportListResponse,
  type ReleaseReportSourceIssue,
} from "@runprism/contracts";

import type { HumanPrincipal } from "./auth.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface ReleaseReportActor {
  subject: string;
  displayName: string;
}

export interface ReleaseReportInsertInput {
  projectId: string;
  title: string;
  baselineExperimentId: string | null;
  baselineExperimentName: string | null;
  candidateExperimentId: string;
  candidateExperimentName: string;
  datasetId: string | null;
  datasetName: string | null;
  datasetRevisionId: string | null;
  datasetRevision: number | null;
  sourceIssues: ReleaseReportSourceIssue[];
  gitCommit: string | null;
  pullRequestUrl: string | null;
  policy: ReleaseGatePolicySnapshot;
  evaluated: EvaluatedReleaseReport;
  actor: ReleaseReportActor;
}

export interface ReleaseReportRepository {
  list(projectId: string, limit: number): Promise<ReleaseReportListResponse>;
  getById(reportId: string, projectId: string): Promise<ReleaseReportDetail | null>;
  save(input: ReleaseReportInsertInput): Promise<ReleaseReportDetail>;
  listDatasetCaseIds(projectId: string, datasetRevisionId: string): Promise<string[]>;
  findSourceIssuesForDataset(
    projectId: string,
    datasetId: string,
    caseIds: string[],
  ): Promise<ReleaseReportSourceIssue[]>;
}

export interface ReleaseReportExperimentReader {
  getExperimentForProject(
    projectId: string,
    experimentId: string,
  ): Promise<ExperimentDetail | null>;
}

export interface ReleaseReportService {
  list(
    options?: { limit?: number },
    projectId?: string,
  ): Promise<ReleaseReportListResponse>;
  get(reportId: string, projectId?: string): Promise<ReleaseReportDetail>;
  getMarkdown(
    reportId: string,
    baseUrl: string,
    projectId?: string,
  ): Promise<string>;
  create(
    request: ReleaseReportCreateRequest,
    principal: HumanPrincipal,
    projectId?: string,
  ): Promise<ReleaseReportDetail>;
}

export class ReleaseReportValidationError extends Error {}
export class ReleaseReportNotFoundError extends Error {}

export function createReleaseReportService(
  repository: ReleaseReportRepository,
  experiments: ReleaseReportExperimentReader,
): ReleaseReportService {
  return {
    async list(options = {}, projectId = DEFAULT_PROJECT_ID) {
      const limit = normalizeLimit(options.limit);
      return repository.list(projectId, limit);
    },

    async get(reportId, projectId = DEFAULT_PROJECT_ID) {
      assertUuid(reportId, "reportId");
      const detail = await repository.getById(reportId, projectId);
      if (detail === null) {
        throw new ReleaseReportNotFoundError(
          `Release report ${reportId} was not found`,
        );
      }
      return detail;
    },

    async getMarkdown(reportId, baseUrl, projectId = DEFAULT_PROJECT_ID) {
      const detail = await this.get(reportId, projectId);
      return renderReleaseReportMarkdown({
        reportId: detail.reportId,
        projectId: detail.projectId,
        title: detail.title,
        baselineName: detail.baselineExperimentName,
        candidateName: detail.candidateExperimentName,
        datasetLabel:
          detail.datasetName !== null
            ? `${detail.datasetName}${detail.datasetRevision !== null ? ` · r${detail.datasetRevision}` : ""}`
            : "—",
        baseUrl,
        report: {
          verdict: detail.verdict,
          recommendedAction: detail.recommendedAction,
          comparable: detail.comparable,
          datasetRevisionMismatch: detail.datasetRevisionMismatch,
          policy: detail.policy,
          blockers: detail.blockers,
          gaps: detail.gaps,
          metrics: detail.metrics,
          evaluators: detail.evaluators,
          cases: detail.cases,
          promptDiff: detail.promptDiff,
        },
      });
    },

    async create(request, principal, projectId = DEFAULT_PROJECT_ID) {
      assertUuid(request.candidateExperimentId, "candidateExperimentId");
      const baselineId = normalizeOptionalUuid(
        request.baselineExperimentId,
        "baselineExperimentId",
      );
      if (baselineId !== null && baselineId === request.candidateExperimentId) {
        throw new ReleaseReportValidationError(
          "baselineExperimentId and candidateExperimentId must be distinct",
        );
      }

      let policy: ReleaseGatePolicySnapshot;
      try {
        policy = normalizeReleaseGatePolicy(request.policy);
      } catch (error) {
        throw new ReleaseReportValidationError(
          error instanceof Error ? error.message : "Invalid gate policy",
        );
      }

      const [candidateDetail, baselineDetail] = await Promise.all([
        experiments.getExperimentForProject(
          projectId,
          request.candidateExperimentId,
        ),
        baselineId !== null
          ? experiments.getExperimentForProject(projectId, baselineId)
          : Promise.resolve(null),
      ]);

      if (candidateDetail === null) {
        throw new ReleaseReportNotFoundError(
          `Candidate experiment ${request.candidateExperimentId} was not found`,
        );
      }
      if (baselineId !== null && baselineDetail === null) {
        throw new ReleaseReportNotFoundError(
          `Baseline experiment ${baselineId} was not found`,
        );
      }

      const datasetCaseIds = await repository.listDatasetCaseIds(
        projectId,
        candidateDetail.datasetRevisionId,
      );

      const evaluated = evaluateReleaseReport({
        baseline:
          baselineDetail !== null ? toReleaseExperimentInput(baselineDetail) : null,
        candidate: toReleaseExperimentInput(candidateDetail),
        datasetCaseIds,
        policy,
      });

      const caseIds = evaluated.cases.map((item) => item.caseId);
      const sourceIssues = await repository.findSourceIssuesForDataset(
        projectId,
        candidateDetail.datasetId,
        caseIds,
      );

      const title =
        normalizeOptionalText(request.title) ??
        (baselineDetail !== null
          ? `${candidateDetail.name} vs ${baselineDetail.name}`
          : `${candidateDetail.name} (initial run)`);

      return repository.save({
        projectId,
        title,
        baselineExperimentId: baselineDetail?.experimentId ?? null,
        baselineExperimentName: baselineDetail?.name ?? null,
        candidateExperimentId: candidateDetail.experimentId,
        candidateExperimentName: candidateDetail.name,
        datasetId: candidateDetail.datasetId,
        datasetName: candidateDetail.datasetName,
        datasetRevisionId: candidateDetail.datasetRevisionId,
        datasetRevision: candidateDetail.datasetRevision,
        sourceIssues,
        gitCommit: normalizeOptionalText(request.gitCommit),
        pullRequestUrl: normalizeOptionalText(request.pullRequestUrl),
        policy: evaluated.policy,
        evaluated,
        actor: {
          subject: principal.subject,
          displayName: principal.displayName,
        },
      });
    },
  };
}

function toReleaseExperimentInput(
  detail: ExperimentDetail,
): ReleaseExperimentInput {
  return {
    experimentId: detail.experimentId,
    name: detail.name,
    datasetId: detail.datasetId,
    datasetName: detail.datasetName,
    datasetRevisionId: detail.datasetRevisionId,
    datasetRevision: detail.datasetRevision,
    candidateAppName: detail.traceSelector.appName ?? null,
    candidateServiceVersion: detail.serviceVersion,
    candidatePromptVersion: detail.promptVersion,
    candidateEnvironment: detail.traceSelector.environment ?? null,
    status: detail.status,
    promptSnapshot:
      detail.promptSnapshot !== null
        ? {
            name: detail.promptSnapshot.name,
            content: detail.promptSnapshot.content,
            contentHash: detail.promptSnapshot.contentHash,
          }
        : null,
    evaluations: detail.evaluations.map((evaluation) => ({
      evaluatorId: evaluation.evaluatorVersionId ?? null,
      evaluatorName: evaluation.evaluatorName,
      evaluatorVersion: evaluation.evaluatorVersion,
      averageScore: evaluation.averageScore,
      scoredCases: evaluation.scoredCases,
      passedCases: evaluation.passedCases,
      totalCases: evaluation.totalCases,
      averageCostMicros: evaluation.averageCostMicros,
      p95LatencyMs: evaluation.p95LatencyMs,
      cases: evaluation.cases.map((item) => ({
        caseId: item.caseId,
        traceId: item.candidateTraceId,
        status: item.status,
        score: item.score,
        passed: item.passed,
        reason: item.reason,
      })),
    })),
  };
}

function assertUuid(value: string | undefined, field: string): void {
  if (value === undefined || !UUID_PATTERN.test(value)) {
    throw new ReleaseReportValidationError(`${field} must be a valid UUID`);
  }
}

function normalizeOptionalUuid(
  value: string | null | undefined,
  field: string,
): string | null {
  if (value === null || value === undefined || value.trim() === "") {
    return null;
  }
  const trimmed = value.trim();
  if (!UUID_PATTERN.test(trimmed)) {
    throw new ReleaseReportValidationError(`${field} must be a valid UUID`);
  }
  return trimmed;
}

function normalizeOptionalText(
  value: string | null | undefined,
): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function normalizeLimit(raw: number | string | undefined): number {
  if (raw === undefined || raw === "") {
    return 30;
  }
  const parsed = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
    throw new ReleaseReportValidationError(
      "limit must be an integer between 1 and 100",
    );
  }
  return parsed;
}
