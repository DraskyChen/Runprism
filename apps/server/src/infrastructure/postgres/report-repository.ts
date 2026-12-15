import type { Pool } from "pg";

import type {
  EvaluatedReleaseReport,
  IssueStatus,
  ReleaseEnforcementMode,
  ReleaseGatePolicySnapshot,
  ReleaseReportDetail,
  ReleaseReportListResponse,
  ReleaseReportSourceIssue,
  ReleaseReportSummary,
  ReleaseVerdict,
} from "@runprism/contracts";

import type {
  ReleaseReportInsertInput,
  ReleaseReportRepository,
} from "../../application/reports.js";

interface StoredReportPayload {
  baselineExperimentName: string | null;
  candidateExperimentName: string;
  datasetName: string | null;
  datasetRevision: number | null;
  sourceIssues: ReleaseReportSourceIssue[];
  evaluated: EvaluatedReleaseReport;
}

interface ReportRow {
  id: string;
  project_id: string;
  title: string;
  verdict: ReleaseVerdict;
  enforcement_mode: ReleaseEnforcementMode;
  baseline_experiment_id: string | null;
  candidate_experiment_id: string;
  dataset_id: string | null;
  dataset_revision_id: string | null;
  source_issue_ids: string[] | null;
  git_commit: string | null;
  pull_request_url: string | null;
  policy_snapshot: ReleaseGatePolicySnapshot;
  report_payload: StoredReportPayload;
  created_by_name: string;
  created_at: Date;
}

export function createPostgresReleaseReportRepository(
  pool: Pool,
): ReleaseReportRepository {
  return {
    async list(
      projectId: string,
      limit: number,
    ): Promise<ReleaseReportListResponse> {
      const [itemsResult, countResult] = await Promise.all([
        pool.query<ReportRow>(
          `select
            id, project_id, title, verdict, enforcement_mode,
            baseline_experiment_id, candidate_experiment_id,
            dataset_id, dataset_revision_id, source_issue_ids,
            git_commit, pull_request_url, policy_snapshot, report_payload,
            created_by_name, created_at
           from release_reports
           where project_id = $1
           order by created_at desc, id desc
           limit $2`,
          [projectId, limit],
        ),
        pool.query<{ total: string }>(
          `select count(*)::text as total
           from release_reports
           where project_id = $1`,
          [projectId],
        ),
      ]);

      return {
        items: itemsResult.rows.map(mapSummary),
        total: Number(countResult.rows[0]?.total ?? 0),
      };
    },

    async getById(
      reportId: string,
      projectId: string,
    ): Promise<ReleaseReportDetail | null> {
      const result = await pool.query<ReportRow>(
        `select
          id, project_id, title, verdict, enforcement_mode,
          baseline_experiment_id, candidate_experiment_id,
          dataset_id, dataset_revision_id, source_issue_ids,
          git_commit, pull_request_url, policy_snapshot, report_payload,
          created_by_name, created_at
         from release_reports
         where project_id = $1 and id = $2`,
        [projectId, reportId],
      );
      const row = result.rows[0];
      return row === undefined ? null : mapDetail(row);
    },

    async save(input: ReleaseReportInsertInput): Promise<ReleaseReportDetail> {
      const payload: StoredReportPayload = {
        baselineExperimentName: input.baselineExperimentName,
        candidateExperimentName: input.candidateExperimentName,
        datasetName: input.datasetName,
        datasetRevision: input.datasetRevision,
        sourceIssues: input.sourceIssues,
        evaluated: input.evaluated,
      };
      const sourceIssueIds = input.sourceIssues.map((item) => item.issueId);

      const inserted = await pool.query<ReportRow>(
        `insert into release_reports (
          project_id, title, verdict, enforcement_mode,
          baseline_experiment_id, candidate_experiment_id,
          dataset_id, dataset_revision_id, source_issue_ids,
          git_commit, pull_request_url, policy_snapshot, report_payload,
          created_by_subject, created_by_name
        ) values (
          $1, $2, $3, $4,
          $5, $6,
          $7, $8, $9::uuid[],
          $10, $11, $12::jsonb, $13::jsonb,
          $14, $15
        )
        returning
          id, project_id, title, verdict, enforcement_mode,
          baseline_experiment_id, candidate_experiment_id,
          dataset_id, dataset_revision_id, source_issue_ids,
          git_commit, pull_request_url, policy_snapshot, report_payload,
          created_by_name, created_at`,
        [
          input.projectId,
          input.title,
          input.evaluated.verdict,
          input.policy.enforcementMode,
          input.baselineExperimentId,
          input.candidateExperimentId,
          input.datasetId,
          input.datasetRevisionId,
          sourceIssueIds,
          input.gitCommit,
          input.pullRequestUrl,
          JSON.stringify(input.policy),
          JSON.stringify(payload),
          input.actor.subject,
          input.actor.displayName,
        ],
      );

      return mapDetail(inserted.rows[0]!);
    },

    async listDatasetCaseIds(
      projectId: string,
      datasetRevisionId: string,
    ): Promise<string[]> {
      const result = await pool.query<{ case_id: string }>(
        `select distinct di.case_id
         from dataset_items di
         join dataset_revisions dr on dr.id = di.dataset_revision_id
         join datasets d on d.id = dr.dataset_id
         where d.project_id = $1 and dr.id = $2
         order by di.case_id asc`,
        [projectId, datasetRevisionId],
      );
      return result.rows.map((row) => row.case_id);
    },

    async findSourceIssuesForDataset(
      projectId: string,
      datasetId: string,
      caseIds: string[],
    ): Promise<ReleaseReportSourceIssue[]> {
      if (caseIds.length === 0) {
        return [];
      }
      const result = await pool.query<{
        issue_id: string;
        title: string;
        status: IssueStatus;
        is_critical: boolean;
        case_ids: string[];
      }>(
        `select
          i.id as issue_id,
          i.title,
          i.status,
          i.is_critical,
          array_agg(distinct idi.case_id order by idi.case_id) as case_ids
         from issue_dataset_items idi
         join issues i
           on i.id = idi.issue_id and i.project_id = idi.project_id
         where idi.project_id = $1
           and idi.dataset_id = $2
           and idi.case_id = any($3::text[])
         group by i.id, i.title, i.status, i.is_critical
         order by i.is_critical desc, i.last_seen_at desc`,
        [projectId, datasetId, caseIds],
      );
      return result.rows.map((row) => ({
        issueId: row.issue_id,
        title: row.title,
        status: row.status,
        isCritical: row.is_critical,
        caseIds: row.case_ids,
      }));
    },
  };
}

function buildSharePath(reportId: string, projectId: string): string {
  return `/console?view=reports&reportId=${encodeURIComponent(reportId)}&projectId=${encodeURIComponent(projectId)}`;
}

function mapSummary(row: ReportRow): ReleaseReportSummary {
  const payload = row.report_payload;
  const metrics = payload.evaluated.metrics;
  return {
    reportId: row.id,
    projectId: row.project_id,
    title: row.title,
    verdict: row.verdict,
    enforcementMode: row.enforcement_mode,
    baselineExperimentId: row.baseline_experiment_id,
    baselineExperimentName: payload.baselineExperimentName,
    candidateExperimentId: row.candidate_experiment_id,
    candidateExperimentName: payload.candidateExperimentName,
    datasetId: row.dataset_id,
    datasetName: payload.datasetName,
    datasetRevisionId: row.dataset_revision_id,
    datasetRevision: payload.datasetRevision,
    effectiveCoverage: metrics.effectiveCoverage,
    comparablePairCount: metrics.comparablePairCount,
    expectedPairCount: metrics.expectedPairCount,
    regressedCaseCount: metrics.regressedCaseCount,
    regressedPairCount: metrics.regressedPairCount,
    missingPairCount: metrics.missingPairCount,
    criticalFailedCaseCount: metrics.criticalFailedCaseCount,
    gitCommit: row.git_commit,
    pullRequestUrl: row.pull_request_url,
    sourceIssueCount: payload.sourceIssues.length,
    sharePath: buildSharePath(row.id, row.project_id),
    createdBy: row.created_by_name,
    createdAt: row.created_at.toISOString(),
  };
}

function mapDetail(row: ReportRow): ReleaseReportDetail {
  const payload = row.report_payload;
  const evaluated = payload.evaluated;
  return {
    ...mapSummary(row),
    recommendedAction: evaluated.recommendedAction,
    comparable: evaluated.comparable,
    datasetRevisionMismatch: evaluated.datasetRevisionMismatch,
    policy: row.policy_snapshot,
    blockers: evaluated.blockers,
    gaps: evaluated.gaps,
    metrics: evaluated.metrics,
    evaluators: evaluated.evaluators,
    cases: evaluated.cases,
    promptDiff: evaluated.promptDiff,
    sourceIssues: payload.sourceIssues,
  };
}
