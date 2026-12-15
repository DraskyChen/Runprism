import type {
  CandidateReason,
  Environment,
  FeedbackType,
  ReviewIssueArea,
  ReviewState,
  RunStatus,
  TraceCandidate,
  TraceIngestState,
} from "@runprism/contracts";
import {
  isRunStatus,
  isTraceIngestState,
  normalizeTaskType,
} from "@runprism/contracts";
import type { Pool } from "pg";

import type { HumanPrincipal } from "../../application/auth.js";
import type {
  CandidateRepository,
  CandidateRepositoryPage,
} from "../../application/candidates.js";

export function createPostgresCandidateRepository(
  pool: Pool,
): CandidateRepository {
  return {
    async list(query): Promise<CandidateRepositoryPage> {
      const scope = buildCandidateScopeClause(query);
      const cte = candidateRowsCte(scope.whereSql);
      const [countsResult, pageResult] = await Promise.all([
        pool.query<CandidateCountsRow>(
          `${cte}
           select
             count(*) filter (
               where ${ACTIVE_CANDIDATE_CONDITION}
             )::integer as active,
             count(*) filter (
               where ${ACTIVE_CANDIDATE_CONDITION}
                 and 'negative_feedback' = any(reasons)
             )::integer as negative_feedback,
             count(*) filter (
               where ${ACTIVE_CANDIDATE_CONDITION}
                 and 'review_open' = any(reasons)
             )::integer as review_open,
             count(*) filter (
               where ${ACTIVE_CANDIDATE_CONDITION}
                 and 'runtime_failure' = any(reasons)
             )::integer as runtime_failure,
             count(*) filter (
               where ${ACTIVE_CANDIDATE_CONDITION}
                 and 'evaluation_failed' = any(reasons)
             )::integer as evaluation_failed,
             count(*) filter (
               where ${ACTIVE_CANDIDATE_CONDITION}
                 and 'evaluation_blocked' = any(reasons)
             )::integer as evaluation_blocked,
             count(*) filter (
               where dismissed_at is not null
             )::integer as dismissed
           from candidate_rows`,
          scope.values,
        ),
        candidatePage(pool, query, scope, cte),
      ]);
      const hasNextPage = pageResult.rows.length > query.limit;
      const rows = pageResult.rows.slice(0, query.limit);
      return {
        counts: mapCandidateCounts(
          countsResult.rows[0] ?? emptyCandidateCounts(),
        ),
        total: pageResult.total,
        items: rows.map(mapCandidate),
        nextCursor:
          hasNextPage
            ? candidateCursor(rows.at(-1))
            : null,
      };
    },

    async dismiss(projectId, traceId, principal, reason, now) {
      const result = await pool.query(
        `insert into trace_candidate_dismissals (
           project_id, trace_id, dismissed_by_subject, dismissed_by_name,
           reason, created_at
         )
         select project_id, trace_id, $2, $3, $4, $5
         from traces
         where trace_id = $1 and project_id = $6
         on conflict (trace_id) do update set
           dismissed_by_subject = excluded.dismissed_by_subject,
           dismissed_by_name = excluded.dismissed_by_name,
           reason = excluded.reason,
           created_at = excluded.created_at`,
        [
          traceId,
          principal.subject,
          principal.displayName,
          reason,
          now,
          projectId,
        ],
      );
      return (result.rowCount ?? 0) > 0;
    },

    async restore(projectId, traceId) {
      const result = await pool.query(
        `delete from trace_candidate_dismissals
         where project_id = $1 and trace_id = $2`,
        [projectId, traceId],
      );
      return (result.rowCount ?? 0) > 0;
    },
  };
}

const ACTIVE_CANDIDATE_CONDITION = `
  dismissed_at is null
  and dataset_count = 0
  and review_status is distinct from 'resolved'
  and cardinality(reasons) > 0
`;

function buildCandidateScopeClause(
  query: Parameters<CandidateRepository["list"]>[0],
): { whereSql: string; values: unknown[] } {
  const conditions = ["t.project_id = $1", "t.start_time >= $2"];
  const values: unknown[] = [query.projectId, query.startedAfter];
  if (query.startedBefore !== undefined) {
    values.push(query.startedBefore);
    conditions.push(`t.start_time < $${values.length}`);
  }
  if (query.environment !== undefined) {
    values.push(query.environment);
    conditions.push(`t.environment = $${values.length}`);
  }
  if (query.appName !== undefined) {
    values.push(query.appName);
    conditions.push(`t.app_name = $${values.length}`);
  }
  if (query.serviceVersion !== undefined) {
    values.push(query.serviceVersion);
    conditions.push(`t.service_version = $${values.length}`);
  }
  return {
    whereSql: conditions.join(" and "),
    values,
  };
}

function candidateRowsCte(whereSql: string): string {
  return `with negative_feedback as (
  select trace_id, array_agg(distinct type order by type) as feedback_types
  from feedback
  where type in ('thumbs_down', 'retry', 'abandon')
  group by trace_id
),
latest_review as (
  select distinct on (trace_id)
    trace_id, status, issue_area
  from trace_reviews
  order by trace_id, created_at desc, id desc
),
evaluation_summary as (
  select
    candidate_trace_id as trace_id,
    count(*) filter (
      where status = 'failed'
        or (status = 'completed' and passed = false)
    )::integer as evaluation_failure_count,
    count(*) filter (
      where status in ('missing', 'unscorable')
    )::integer as evaluation_blocked_count
  from evaluation_cases
  where candidate_trace_id is not null
  group by candidate_trace_id
),
dataset_membership as (
  select
    i.source_trace_id as trace_id,
    count(distinct r.dataset_id)::integer as dataset_count
  from dataset_items i
  join dataset_revisions r on r.id = i.dataset_revision_id
  join datasets ds on ds.id = r.dataset_id
  where ds.project_id = $1
  group by i.source_trace_id
),
root_content as (
  select
    t.trace_id, s.input_content_ref, s.output_content_ref
  from traces t
  join spans s
    on s.trace_id = t.trace_id and s.span_id = t.root_span_id
),
candidate_rows as (
  select
    t.trace_id, t.run_name, t.session_id, t.app_name,
    t.service_version, t.task_type, t.model, t.prompt_version,
    t.eval_case_id, t.environment, t.run_status, t.duration_ms,
    t.cost_micros, t.input_tokens, t.output_tokens, t.step_count,
    t.tool_error_count, t.start_time, t.ingest_state,
    coalesce(nf.feedback_types, '{}'::text[]) as feedback_types,
    lr.status as review_status, lr.issue_area as review_issue_area,
    coalesce(es.evaluation_failure_count, 0)::integer
      as evaluation_failure_count,
    coalesce(es.evaluation_blocked_count, 0)::integer
      as evaluation_blocked_count,
    coalesce(dm.dataset_count, 0)::integer as dataset_count,
    (
      t.ingest_state = 'sealed_complete'
      and rc.input_content_ref is not null
      and rc.output_content_ref is not null
    ) as dataset_eligible,
    d.created_at as dismissed_at,
    d.dismissed_by_name,
    array_remove(array[
      case when nf.trace_id is not null then 'negative_feedback' end,
      case when lr.status = 'open' then 'review_open' end,
      case
        when coalesce(t.tool_error_count, 0) > 0
          or t.run_status in ('failed', 'timeout', 'partial')
        then 'runtime_failure'
      end,
      case
        when coalesce(es.evaluation_failure_count, 0) > 0
        then 'evaluation_failed'
      end,
      case
        when coalesce(es.evaluation_blocked_count, 0) > 0
        then 'evaluation_blocked'
      end
    ], null) as reasons
  from traces t
  left join negative_feedback nf on nf.trace_id = t.trace_id
  left join latest_review lr on lr.trace_id = t.trace_id
  left join evaluation_summary es on es.trace_id = t.trace_id
  left join dataset_membership dm on dm.trace_id = t.trace_id
  left join root_content rc on rc.trace_id = t.trace_id
  left join trace_candidate_dismissals d
    on d.trace_id = t.trace_id and d.project_id = t.project_id
  where ${whereSql}
)`;
}

async function candidatePage(
  pool: Pool,
  query: Parameters<CandidateRepository["list"]>[0],
  scope: { whereSql: string; values: unknown[] },
  cte: string,
): Promise<{ rows: CandidateRow[]; total: number }> {
  const values: unknown[] = [...scope.values];
  const conditions: string[] = [];
  if (query.filter === "dismissed") {
    conditions.push("dismissed_at is not null");
  } else if (query.filter === "active") {
    conditions.push(ACTIVE_CANDIDATE_CONDITION);
  } else {
    values.push(query.filter);
    conditions.push(
      `${ACTIVE_CANDIDATE_CONDITION}
       and $${values.length} = any(reasons)`,
    );
  }
  if (query.search !== undefined) {
    values.push(`%${query.search}%`);
    const search = `$${values.length}`;
    conditions.push(`(
      coalesce(run_name, '') ilike ${search}
      or coalesce(app_name, '') ilike ${search}
      or coalesce(prompt_version, '') ilike ${search}
      or coalesce(environment, '') ilike ${search}
      or trace_id ilike ${search}
    )`);
  }
  const filteredWhere = conditions.join(" and ");
  if (query.cursor !== undefined) {
    values.push(query.cursor.startedAt, query.cursor.traceId);
    conditions.push(
      `(start_time, trace_id) < ($${values.length - 1}, $${values.length})`,
    );
  }
  values.push(query.limit + 1);
  const [page, total] = await Promise.all([
    pool.query<CandidateRow>(
      `${cte}
       select *
       from candidate_rows
       where ${conditions.join(" and ")}
       order by start_time desc, trace_id desc
       limit $${values.length}`,
      values,
    ),
    pool.query<{ total: number }>(
      `${cte}
       select count(*)::integer as total
       from candidate_rows
       where ${filteredWhere}`,
      values.slice(0, values.length - 1 - (query.cursor === undefined ? 0 : 2)),
    ),
  ]);
  return { rows: page.rows, total: total.rows[0]?.total ?? 0 };
}

function candidateCursor(row: CandidateRow | undefined) {
  return row?.start_time === null || row?.start_time === undefined
    ? null
    : {
        startedAt: row.start_time.toISOString(),
        traceId: row.trace_id,
      };
}

interface CandidateCountsRow {
  active: number;
  negative_feedback: number;
  review_open: number;
  runtime_failure: number;
  evaluation_failed: number;
  evaluation_blocked: number;
  dismissed: number;
}

function emptyCandidateCounts(): CandidateCountsRow {
  return {
    active: 0,
    negative_feedback: 0,
    review_open: 0,
    runtime_failure: 0,
    evaluation_failed: 0,
    evaluation_blocked: 0,
    dismissed: 0,
  };
}

function mapCandidateCounts(row: CandidateCountsRow) {
  return {
    active: row.active,
    negativeFeedback: row.negative_feedback,
    reviewOpen: row.review_open,
    runtimeFailure: row.runtime_failure,
    evaluationFailed: row.evaluation_failed,
    evaluationBlocked: row.evaluation_blocked,
    dismissed: row.dismissed,
  };
}

interface CandidateRow {
  trace_id: string;
  run_name: string | null;
  session_id: string | null;
  app_name: string | null;
  service_version: string | null;
  task_type: string | null;
  model: string | null;
  prompt_version: string | null;
  eval_case_id: string | null;
  environment: string | null;
  run_status: string | null;
  duration_ms: string | null;
  cost_micros: string | null;
  input_tokens: string | null;
  output_tokens: string | null;
  step_count: number | null;
  tool_error_count: number | null;
  start_time: Date | null;
  ingest_state: string;
  feedback_types: string[];
  review_status: string | null;
  review_issue_area: string | null;
  evaluation_failure_count: number;
  evaluation_blocked_count: number;
  dataset_count: number;
  dataset_eligible: boolean;
  dismissed_at: Date | null;
  dismissed_by_name: string | null;
  reasons: string[];
}

function mapCandidate(row: CandidateRow): TraceCandidate {
  return {
    traceId: row.trace_id,
    runName: row.run_name ?? "Untitled agent run",
    sessionId: row.session_id,
    appName: row.app_name,
    serviceVersion: row.service_version,
    taskType:
      row.task_type === null ? null : normalizeTaskType(row.task_type),
    model: row.model,
    promptVersion: row.prompt_version,
    evalCaseId: row.eval_case_id,
    environment: normalizeEnvironment(row.environment),
    runStatus: normalizeRunStatus(row.run_status),
    latencyMs: numberOrNull(row.duration_ms),
    costMicros: numberOrNull(row.cost_micros),
    inputTokens: numberOrNull(row.input_tokens),
    outputTokens: numberOrNull(row.output_tokens),
    stepCount: row.step_count,
    toolErrorCount: row.tool_error_count,
    reviewStatus: normalizeReviewState(row.review_status),
    startedAt: row.start_time?.toISOString() ?? null,
    ingestState: isTraceIngestState(row.ingest_state)
      ? row.ingest_state
      : "open",
    reasons: row.reasons.filter(isCandidateReason),
    feedbackTypes: row.feedback_types.filter(isFeedbackType),
    reviewIssueArea: isReviewIssueArea(row.review_issue_area)
      ? row.review_issue_area
      : null,
    evaluationFailureCount: row.evaluation_failure_count,
    evaluationBlockedCount: row.evaluation_blocked_count,
    datasetCount: row.dataset_count,
    datasetEligible: row.dataset_eligible,
    dismissedAt: row.dismissed_at?.toISOString() ?? null,
    dismissedBy: row.dismissed_by_name,
  };
}

function numberOrNull(value: string | null): number | null {
  return value === null ? null : Number(value);
}

function normalizeEnvironment(value: string | null): Environment | null {
  return value === "prod" ||
    value === "staging" ||
    value === "dev" ||
    value === "test"
    ? value
    : null;
}

function normalizeRunStatus(value: string | null): RunStatus | null {
  return value !== null && isRunStatus(value) ? value : null;
}

function normalizeReviewState(value: string | null): ReviewState {
  if (value === "open" || value === "resolved" || value === "ignored") {
    return value;
  }
  return "unreviewed";
}

function isCandidateReason(value: string): value is CandidateReason {
  return (
    value === "negative_feedback" ||
    value === "review_open" ||
    value === "runtime_failure" ||
    value === "evaluation_failed" ||
    value === "evaluation_blocked"
  );
}

function isFeedbackType(value: string): value is FeedbackType {
  return (
    value === "thumbs_up" ||
    value === "thumbs_down" ||
    value === "retry" ||
    value === "abandon" ||
    value === "comment"
  );
}

function isReviewIssueArea(value: string | null): value is ReviewIssueArea {
  return (
    value === "prompt" ||
    value === "model" ||
    value === "tool" ||
    value === "retrieval" ||
    value === "data" ||
    value === "infrastructure" ||
    value === "other"
  );
}
