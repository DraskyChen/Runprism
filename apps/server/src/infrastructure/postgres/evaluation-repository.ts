import type {
  Environment,
  EvaluationCaseResult,
  EvaluationCaseStatus,
  EvaluationDetail,
  EvaluationPreflight,
  EvaluationPreflightCase,
  EvaluationStatus,
  EvaluationSummary,
  EvaluationTraceSelector,
  EvaluatorDefinition,
  EvaluatorTemplate,
} from "@runprism/contracts";
import type { Pool, PoolClient } from "pg";

import type { HumanPrincipal } from "../../application/auth.js";
import {
  EvaluationCaseAmbiguousError,
  EvaluationNotFoundError,
  EvaluationValidationError,
  type EvaluationRepository,
  type EvaluationTrialWork,
  type NormalizedEvaluationCreate,
  type NormalizedEvaluationPreflight,
} from "../../application/evaluations.js";

export function createPostgresEvaluationRepository(
  pool: Pool,
): EvaluationRepository {
  return {
    async list() {
      const result = await pool.query<EvaluationSummaryRow>(summaryQuery(), [
        null,
      ]);
      return result.rows.map(mapEvaluationSummary);
    },

    async listEvaluators() {
      const result = await pool.query<EvaluatorRow>(
        `select
          id, name, version, kind, config,
          created_by_name, created_at
         from evaluator_versions
         order by name, version desc`,
      );
      return result.rows.map(mapEvaluatorTemplate);
    },

    async createEvaluator(principal, evaluator) {
      const client = await pool.connect();
      try {
        const row = await ensureEvaluatorVersion(client, principal, evaluator);
        return mapEvaluatorTemplate(row);
      } finally {
        client.release();
      }
    },

    async get(evaluationId) {
      return loadEvaluation(pool, evaluationId);
    },

    async preflight(input) {
      const dataset = await loadDatasetRevision(pool, input.datasetRevisionId);
      const items = await loadDatasetItems(pool, input.datasetRevisionId);
      const candidates = await loadCandidateTraces(pool, input, items);
      const cases = items.map((item) => {
        const matches = candidates.get(item.case_id) ?? [];
        const status =
          matches.length === 0
            ? "missing"
            : matches.length === 1
              ? "ready"
              : "ambiguous";
        return {
          datasetItemId: item.id,
          caseId: item.case_id,
          status,
          candidates: matches.map((candidate) => ({
            traceId: candidate.trace_id,
            appName: candidate.app_name,
            promptVersion: candidate.prompt_version,
            serviceVersion: candidate.service_version,
            environment: candidate.environment,
            startedAt: candidate.start_time?.toISOString() ?? null,
            outputAvailable: candidate.output_content_ref !== null,
            selected: status === "ready",
          })),
        } satisfies EvaluationPreflightCase;
      });
      return {
        datasetId: dataset.dataset_id,
        datasetName: dataset.dataset_name,
        datasetRevisionId: dataset.revision_id,
        datasetRevision: dataset.revision,
        totalCases: cases.length,
        readyCases: cases.filter((evaluationCase) => evaluationCase.status === "ready")
          .length,
        missingCases: cases.filter(
          (evaluationCase) => evaluationCase.status === "missing",
        ).length,
        ambiguousCases: cases.filter(
          (evaluationCase) => evaluationCase.status === "ambiguous",
        ).length,
        cases,
      } satisfies EvaluationPreflight;
    },

    async loadTrialWork(input) {
      const result = await pool.query<EvaluationTrialRow>(
        `select
          i.case_id,
          i.expected_output_content_ref,
          t.trace_id,
          s.output_content_ref as candidate_output_content_ref,
          t.duration_ms,
          t.cost_micros,
          t.tool_error_count
        from dataset_items i
        join traces t
          on t.eval_case_id = i.case_id and t.trace_id = $3
        join spans s
          on s.trace_id = t.trace_id and s.span_id = t.root_span_id
        where i.dataset_revision_id = $1
          and i.case_id = $2
          and t.ingest_state = 'sealed_complete'
        limit 1`,
        [input.datasetRevisionId, input.caseId, input.candidateTraceId],
      );
      const row = result.rows[0];
      return row === undefined
        ? null
        : ({
            datasetRevisionId: input.datasetRevisionId,
            caseId: row.case_id,
            candidateTraceId: row.trace_id,
            expectedOutputContentRef: row.expected_output_content_ref,
            candidateOutputContentRef: row.candidate_output_content_ref,
            latencyMs: nullableNumber(row.duration_ms),
            costMicros: nullableNumber(row.cost_micros),
            toolErrorCount: nullableNumber(row.tool_error_count),
          } satisfies EvaluationTrialWork);
    },

    async create(principal, input) {
      const client = await pool.connect();
      let evaluationId: string | undefined;
      try {
        await client.query("begin");
        await loadDatasetRevision(client, input.datasetRevisionId);
        const evaluator = await ensureEvaluatorVersion(
          client,
          principal,
          input.evaluator,
        );
        const items = await loadDatasetItems(
          client,
          input.datasetRevisionId,
        );
        const candidateTracesByCaseId = await loadCandidateTraces(
          client,
          input,
          items,
        );
        const candidateTraceByCaseId = resolveCandidateTraces(
          items,
          candidateTracesByCaseId,
          input.candidateSelections,
        );

        const run = await client.query<{ id: string }>(
          `insert into evaluation_runs (
            dataset_revision_id, evaluator_version_id, trace_selector,
            requested_by_subject, requested_by_name, total_cases,
            missing_cases
          ) values ($1, $2, $3, $4, $5, $6, $7)
          returning id`,
          [
            input.datasetRevisionId,
            evaluator.id,
            JSON.stringify(input.traceSelector),
            principal.subject,
            principal.displayName,
            items.length,
            items.filter(
              (item) => !candidateTraceByCaseId.has(item.case_id),
            ).length,
          ],
        );
        evaluationId = run.rows[0]?.id;
        if (evaluationId === undefined) {
          throw new Error("Evaluation run insert did not return an id");
        }

        for (const item of items) {
          const candidate = candidateTraceByCaseId.get(item.case_id);
          await client.query(
            `insert into evaluation_cases (
              evaluation_run_id, dataset_item_id, case_id,
              candidate_trace_id, candidate_output_content_ref, status
            ) values ($1, $2, $3, $4, $5, $6)`,
            [
              evaluationId,
              item.id,
              item.case_id,
              candidate?.trace_id ?? null,
              candidate?.output_content_ref ?? null,
              candidate === undefined ? "missing" : "pending",
            ],
          );
        }
        await client.query(
          `insert into evaluation_jobs (evaluation_run_id)
           values ($1)`,
          [evaluationId],
        );
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }

      const evaluation = await loadEvaluation(pool, evaluationId);
      if (evaluation === null) {
        throw new Error("Created evaluation could not be loaded");
      }
      return evaluation;
    },

    async cancel(evaluationId) {
      const result = await pool.query(
        `update evaluation_runs set
          status = 'cancelled',
          completed_at = now()
        where id = $1 and status in ('queued', 'running')
        returning id`,
        [evaluationId],
      );
      if (result.rowCount === 0) {
        const existing = await pool.query(
          "select 1 from evaluation_runs where id = $1",
          [evaluationId],
        );
        if (existing.rowCount === 0) {
          throw new EvaluationNotFoundError();
        }
      } else {
        await pool.query(
          `update evaluation_jobs set
            state = 'completed',
            completed_at = now()
          where evaluation_run_id = $1`,
          [evaluationId],
        );
      }
      return loadEvaluation(pool, evaluationId);
    },
  };
}

async function ensureEvaluatorVersion(
  client: PoolClient,
  principal: HumanPrincipal,
  evaluator: EvaluatorDefinition,
): Promise<EvaluatorRow> {
  const existing = await client.query<EvaluatorRow>(
    `select
       id, name, version, kind, config,
       created_by_name, created_at
     from evaluator_versions
     where name = $1 and version = $2`,
    [evaluator.name, evaluator.version],
  );
  const row = existing.rows[0];
  if (row !== undefined) {
    if (
      row.kind !== evaluator.kind ||
      canonicalJson(row.config) !== canonicalJson(evaluator.config)
    ) {
      throw new EvaluationValidationError(
        `Evaluator ${evaluator.name} v${evaluator.version} already exists with a different definition`,
      );
    }
    return row;
  }
  try {
    const inserted = await client.query<EvaluatorRow>(
      `insert into evaluator_versions (
        name, version, kind, config, created_by_subject, created_by_name
      ) values ($1, $2, $3, $4, $5, $6)
      returning
        id, name, version, kind, config,
        created_by_name, created_at`,
      [
        evaluator.name,
        evaluator.version,
        evaluator.kind,
        JSON.stringify(evaluator.config),
        principal.subject,
        principal.displayName,
      ],
    );
    const insertedRow = inserted.rows[0];
    if (insertedRow === undefined) {
      throw new Error("Evaluator insert did not return a row");
    }
    return insertedRow;
  } catch (error) {
    if (!isUniqueViolation(error)) {
      throw error;
    }
    throw new EvaluationValidationError(
      `Evaluator ${evaluator.name} v${evaluator.version} was created concurrently; retry the request`,
    );
  }
}

async function loadDatasetRevision(
  client: Pool | PoolClient,
  datasetRevisionId: string,
): Promise<DatasetRevisionRow> {
  const dataset = await client.query<DatasetRevisionRow>(
    `select
      r.id as revision_id, r.dataset_id, r.revision, d.name as dataset_name
    from dataset_revisions r
    join datasets d on d.id = r.dataset_id
    where r.id = $1`,
    [datasetRevisionId],
  );
  const datasetRow = dataset.rows[0];
  if (datasetRow === undefined) {
    throw new EvaluationValidationError("Dataset revision not found");
  }
  return datasetRow;
}

async function loadDatasetItems(
  client: Pool | PoolClient,
  datasetRevisionId: string,
): Promise<DatasetItemRow[]> {
  const items = await client.query<DatasetItemRow>(
    `select id, case_id
     from dataset_items
     where dataset_revision_id = $1
     order by case_id`,
    [datasetRevisionId],
  );
  if (items.rows.length === 0) {
    throw new EvaluationValidationError("Dataset revision has no items");
  }
  return items.rows;
}

async function loadCandidateTraces(
  client: Pool | PoolClient,
  input: Pick<NormalizedEvaluationCreate, "traceSelector">,
  items: DatasetItemRow[],
): Promise<Map<string, CandidateTraceRow[]>> {
  const values: unknown[] = [
    items.map((item) => item.case_id),
    input.traceSelector.startedAfter,
  ];
  const conditions = [
    "t.eval_case_id = any($1::text[])",
    "t.ingest_state = 'sealed_complete'",
    "t.start_time >= $2",
  ];
  const selector = input.traceSelector;
  if (selector.startedBefore !== undefined) {
    values.push(selector.startedBefore);
    conditions.push(`t.start_time < $${values.length}`);
  }
  for (const [column, value] of [
    ["t.app_name", selector.appName],
    ["t.prompt_version", selector.promptVersion],
    ["t.service_version", selector.serviceVersion],
    ["t.environment", selector.environment],
  ] as const) {
    if (value !== undefined) {
      values.push(value);
      conditions.push(`${column} = $${values.length}`);
    }
  }
  const result = await client.query<CandidateTraceRow>(
    `select
      t.trace_id, t.eval_case_id, s.output_content_ref,
      t.app_name, t.prompt_version, t.service_version, t.environment,
      t.start_time
    from traces t
    join spans s
      on s.trace_id = t.trace_id and s.span_id = t.root_span_id
    where ${conditions.join(" and ")}
    order by t.start_time desc, t.trace_id desc`,
    values,
  );
  const matches = new Map<string, CandidateTraceRow[]>();
  for (const row of result.rows) {
    if (row.eval_case_id === null) {
      continue;
    }
    const current = matches.get(row.eval_case_id) ?? [];
    current.push(row);
    matches.set(row.eval_case_id, current);
  }
  return matches;
}

function resolveCandidateTraces(
  items: DatasetItemRow[],
  candidatesByCaseId: Map<string, CandidateTraceRow[]>,
  selections: Map<string, string>,
): Map<string, CandidateTraceRow> {
  const caseIds = new Set(items.map((item) => item.case_id));
  for (const caseId of selections.keys()) {
    if (!caseIds.has(caseId)) {
      throw new EvaluationValidationError(
        `candidateSelections references unknown case ${caseId}`,
      );
    }
  }
  const resolved = new Map<string, CandidateTraceRow>();
  for (const item of items) {
    const matches = candidatesByCaseId.get(item.case_id) ?? [];
    const selectedTraceId = selections.get(item.case_id);
    if (selectedTraceId !== undefined) {
      const selected = matches.find(
        (candidate) => candidate.trace_id === selectedTraceId,
      );
      if (selected === undefined) {
        throw new EvaluationValidationError(
          `Selected trace ${selectedTraceId} does not match eval case ${item.case_id} and the current selector`,
        );
      }
      resolved.set(item.case_id, selected);
      continue;
    }
    if (matches.length > 1) {
      throw new EvaluationCaseAmbiguousError(
        `Multiple candidate traces match eval case ${item.case_id}`,
      );
    }
    const match = matches[0];
    if (match !== undefined) {
      resolved.set(item.case_id, match);
    }
  }
  return resolved;
}

async function loadEvaluation(
  pool: Pool,
  evaluationId: string,
): Promise<EvaluationDetail | null> {
  const summary = await pool.query<EvaluationSummaryRow>(summaryQuery(), [
    evaluationId,
  ]);
  const row = summary.rows[0];
  if (row === undefined) {
    return null;
  }
  const cases = await pool.query<EvaluationCaseRow>(
    `select
      c.id as evaluation_case_id, c.dataset_item_id, c.case_id,
      c.candidate_trace_id, c.status, c.score, c.passed, c.reason, c.error,
      t.duration_ms as candidate_latency_ms,
      t.cost_micros as candidate_cost_micros,
      j.status as judge_status, j.provider as judge_provider,
      j.model as judge_model, j.prompt_content_ref, j.response_content_ref,
      j.input_tokens as judge_input_tokens,
      j.output_tokens as judge_output_tokens,
      j.cost_micros as judge_cost_micros
    from evaluation_cases c
    left join judge_calls j
      on j.evaluation_run_id = c.evaluation_run_id
      and j.evaluation_case_id = c.id
    left join traces t on t.trace_id = c.candidate_trace_id
    where c.evaluation_run_id = $1
    order by c.case_id`,
    [evaluationId],
  );
  return {
    ...mapEvaluationSummary(row),
    evaluator: {
      name: row.evaluator_name,
      version: row.evaluator_version,
      kind: row.evaluator_kind,
      config: row.evaluator_config,
    } as EvaluatorDefinition,
    traceSelector: row.trace_selector as EvaluationTraceSelector,
    cases: cases.rows.map(mapEvaluationCase),
  };
}

function summaryQuery(): string {
  return `select
    e.id as evaluation_id, d.id as dataset_id, d.name as dataset_name,
    r.id as dataset_revision_id, r.revision as dataset_revision,
    v.name as evaluator_name, v.version as evaluator_version,
    v.kind as evaluator_kind, v.config as evaluator_config,
    e.trace_selector, e.status, e.total_cases,
    e.trace_selector->>'appName' as candidate_app_name,
    e.trace_selector->>'promptVersion' as candidate_prompt_version,
    e.trace_selector->>'serviceVersion' as candidate_service_version,
    e.trace_selector->>'environment' as candidate_environment,
    e.scored_cases, e.passed_cases, e.failed_cases, e.missing_cases,
    e.unscorable_cases, e.errored_cases, e.average_score,
    case_metrics.average_cost_micros, case_metrics.p50_latency_ms,
    case_metrics.p95_latency_ms,
    e.requested_by_name, e.created_at, e.started_at, e.completed_at,
    e.last_error
  from evaluation_runs e
  join dataset_revisions r on r.id = e.dataset_revision_id
  join datasets d on d.id = r.dataset_id
  join evaluator_versions v on v.id = e.evaluator_version_id
  left join lateral (
    select
      avg(t.cost_micros)::double precision as average_cost_micros,
      percentile_cont(0.5) within group (
        order by t.duration_ms::double precision
      ) as p50_latency_ms,
      percentile_cont(0.95) within group (
        order by t.duration_ms::double precision
      ) as p95_latency_ms
    from evaluation_cases c
    join traces t on t.trace_id = c.candidate_trace_id
    where c.evaluation_run_id = e.id and c.status = 'completed'
  ) case_metrics on true
  where ($1::uuid is null or e.id = $1)
  order by e.created_at desc, e.id desc`;
}

interface EvaluatorRow {
  id: string;
  name: string;
  version: number;
  kind: EvaluatorDefinition["kind"];
  config: unknown;
  created_by_name: string;
  created_at: Date;
}

interface DatasetRevisionRow {
  revision_id: string;
  dataset_id: string;
  revision: number;
  dataset_name: string;
}

interface DatasetItemRow {
  id: string;
  case_id: string;
}

interface CandidateTraceRow {
  trace_id: string;
  eval_case_id: string | null;
  output_content_ref: string | null;
  app_name: string | null;
  prompt_version: string | null;
  service_version: string | null;
  environment: Environment | null;
  start_time: Date | null;
}

interface EvaluationTrialRow {
  case_id: string;
  expected_output_content_ref: string | null;
  trace_id: string;
  candidate_output_content_ref: string | null;
  duration_ms: number | string | null;
  cost_micros: number | string | null;
  tool_error_count: number | string | null;
}

interface EvaluationSummaryRow {
  evaluation_id: string;
  dataset_id: string;
  dataset_name: string;
  dataset_revision_id: string;
  dataset_revision: number;
  evaluator_name: string;
  evaluator_version: number;
  evaluator_kind: EvaluatorDefinition["kind"];
  evaluator_config: unknown;
  candidate_app_name: string | null;
  candidate_prompt_version: string | null;
  candidate_service_version: string | null;
  candidate_environment: string | null;
  trace_selector: unknown;
  status: string;
  total_cases: number;
  scored_cases: number;
  passed_cases: number;
  failed_cases: number;
  missing_cases: number;
  unscorable_cases: number;
  errored_cases: number;
  average_score: number | null;
  average_cost_micros: number | null;
  p50_latency_ms: number | null;
  p95_latency_ms: number | null;
  requested_by_name: string;
  created_at: Date;
  started_at: Date | null;
  completed_at: Date | null;
  last_error: string | null;
}

interface EvaluationCaseRow {
  evaluation_case_id: string;
  dataset_item_id: string;
  case_id: string;
  candidate_trace_id: string | null;
  status: string;
  score: number | null;
  passed: boolean | null;
  reason: string | null;
  error: string | null;
  candidate_latency_ms: string | null;
  candidate_cost_micros: string | null;
  judge_status: "pending" | "completed" | "failed" | null;
  judge_provider: "deepseek" | null;
  judge_model: string | null;
  prompt_content_ref: string | null;
  response_content_ref: string | null;
  judge_input_tokens: string | null;
  judge_output_tokens: string | null;
  judge_cost_micros: string | null;
}

function mapEvaluationSummary(row: EvaluationSummaryRow): EvaluationSummary {
  return {
    evaluationId: row.evaluation_id,
    datasetId: row.dataset_id,
    datasetName: row.dataset_name,
    datasetRevisionId: row.dataset_revision_id,
    datasetRevision: row.dataset_revision,
    evaluatorName: row.evaluator_name,
    evaluatorVersion: row.evaluator_version,
    evaluatorKind: row.evaluator_kind,
    candidateAppName: row.candidate_app_name,
    candidatePromptVersion: row.candidate_prompt_version,
    candidateServiceVersion: row.candidate_service_version,
    candidateEnvironment: normalizeEnvironment(row.candidate_environment),
    status: normalizeEvaluationStatus(row.status),
    totalCases: row.total_cases,
    scoredCases: row.scored_cases,
    passedCases: row.passed_cases,
    failedCases: row.failed_cases,
    missingCases: row.missing_cases,
    unscorableCases: row.unscorable_cases,
    erroredCases: row.errored_cases,
    averageScore:
      row.average_score === null ? null : Number(row.average_score),
    averageCostMicros:
      row.average_cost_micros === null
        ? null
        : Number(row.average_cost_micros),
    p50LatencyMs:
      row.p50_latency_ms === null ? null : Number(row.p50_latency_ms),
    p95LatencyMs:
      row.p95_latency_ms === null ? null : Number(row.p95_latency_ms),
    requestedBy: row.requested_by_name,
    createdAt: row.created_at.toISOString(),
    startedAt: row.started_at?.toISOString() ?? null,
    completedAt: row.completed_at?.toISOString() ?? null,
    lastError: row.last_error,
  };
}

function mapEvaluatorTemplate(row: EvaluatorRow): EvaluatorTemplate {
  return {
    evaluatorId: row.id,
    evaluator: {
      name: row.name,
      version: row.version,
      kind: row.kind,
      config: row.config,
    } as EvaluatorDefinition,
    createdBy: row.created_by_name,
    createdAt: row.created_at.toISOString(),
  };
}

function mapEvaluationCase(row: EvaluationCaseRow): EvaluationCaseResult {
  return {
    evaluationCaseId: row.evaluation_case_id,
    datasetItemId: row.dataset_item_id,
    caseId: row.case_id,
    candidateTraceId: row.candidate_trace_id,
    status: normalizeCaseStatus(row.status),
    score: row.score === null ? null : Number(row.score),
    passed: row.passed,
    reason: row.reason,
    error: row.error,
    latencyMs:
      row.candidate_latency_ms === null
        ? null
        : Number(row.candidate_latency_ms),
    costMicros:
      row.candidate_cost_micros === null
        ? null
        : Number(row.candidate_cost_micros),
    judgeCall:
      row.judge_status === null ||
      row.judge_provider === null ||
      row.judge_model === null
        ? null
        : {
            status: row.judge_status,
            provider: row.judge_provider,
            model: row.judge_model,
            promptContentRef: row.prompt_content_ref,
            responseContentRef: row.response_content_ref,
            inputTokens:
              row.judge_input_tokens === null
                ? null
                : Number(row.judge_input_tokens),
            outputTokens:
              row.judge_output_tokens === null
                ? null
                : Number(row.judge_output_tokens),
            costMicros:
              row.judge_cost_micros === null
                ? null
                : Number(row.judge_cost_micros),
          },
  };
}

function normalizeEvaluationStatus(value: string): EvaluationStatus {
  return value === "running" ||
    value === "completed" ||
    value === "failed" ||
    value === "cancelled"
    ? value
    : "queued";
}

function normalizeEnvironment(value: string | null): Environment | null {
  return value === "prod" ||
    value === "staging" ||
    value === "dev" ||
    value === "test"
    ? value
    : null;
}

function nullableNumber(
  value: number | string | null,
): number | null {
  return value === null ? null : Number(value);
}

function normalizeCaseStatus(value: string): EvaluationCaseStatus {
  return value === "missing" ||
    value === "unscorable" ||
    value === "completed" ||
    value === "failed"
    ? value
    : "pending";
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  if (typeof value === "object" && value !== null) {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

