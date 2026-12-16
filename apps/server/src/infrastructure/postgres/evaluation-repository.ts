import type {
  AgentTrajectoryStep,
  Environment,
  EvaluationCaseResult,
  EvaluationCaseStatus,
  EvaluationDetail,
  EvaluationPreflight,
  EvaluationPreflightCase,
  EvaluationStatus,
  EvaluationSummary,
  EvaluationTraceSelector,
  ExperimentDetail,
  ExperimentStatus,
  ExperimentSummary,
  EvaluatorDefinition,
  EvaluatorCalibration,
  EvaluatorCalibrationSample,
  EvaluatorTemplate,
  ScoreConfig,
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
  type NormalizedExperimentCreate,
  type NormalizedScoreConfigCreate,
} from "../../application/evaluations.js";

export function createPostgresEvaluationRepository(
  pool: Pool,
): EvaluationRepository {
  return {
    async list(projectId) {
      const result = await pool.query<EvaluationSummaryRow>(
        summaryQuery("where e.project_id = $1"),
        [projectId],
      );
      return result.rows.map(mapEvaluationSummary);
    },

    async listEvaluators(projectId) {
      const result = await pool.query<EvaluatorRow>(
        `select
          id, name, version, kind, config,
          created_by_name, created_at
         from evaluator_versions
         where project_id = $1
         order by name, version desc`,
        [projectId],
      );
      return result.rows.map(mapEvaluatorTemplate);
    },

    async getCalibration(projectId, evaluatorId) {
      const evaluator = await pool.query<CalibrationEvaluatorRow>(
        `select
          v.id, v.name, v.version, v.kind, v.score_config_id,
          sc.name as score_config_name,
          coalesce(sc.pass_threshold, 0.5)::float8 as pass_threshold
         from evaluator_versions v
         left join score_configs sc on sc.id = v.score_config_id
         where v.id = $1 and v.project_id = $2`,
        [evaluatorId, projectId],
      );
      const selected = evaluator.rows[0];
      if (selected === undefined) {
        return null;
      }
      const cte = CALIBRATION_CTE;
      const [aggregate, samples] = await Promise.all([
        pool.query<CalibrationAggregateRow>(
          `${cte}
           select
             count(*)::integer as total_judged,
             count(*) filter (
               where human_passed = judge_passed
             )::integer as agreed,
             count(*) filter (
               where human_passed and judge_passed
             )::integer as human_pass_judge_pass,
             count(*) filter (
               where human_passed and not judge_passed
             )::integer as human_pass_judge_fail,
             count(*) filter (
               where not human_passed and judge_passed
             )::integer as human_fail_judge_pass,
             count(*) filter (
               where not human_passed and not judge_passed
             )::integer as human_fail_judge_fail
           from matched`,
          [evaluatorId, projectId],
        ),
        pool.query<CalibrationSampleRow>(
          `${cte}
           select *
           from matched
           where human_passed <> judge_passed
           order by human_created_at desc, trace_id
           limit 20`,
          [evaluatorId, projectId],
        ),
      ]);
      const counts = aggregate.rows[0];
      const totalJudged = counts?.total_judged ?? 0;
      const agreed = counts?.agreed ?? 0;
      return {
        evaluatorId: selected.id,
        evaluatorName: selected.name,
        evaluatorVersion: selected.version,
        evaluatorKind: selected.kind,
        scoreConfigId: selected.score_config_id,
        scoreConfigName: selected.score_config_name,
        passThreshold: selected.pass_threshold,
        totalJudged,
        agreed,
        agreementRate: totalJudged === 0 ? null : agreed / totalJudged,
        confusionMatrix: {
          humanPassJudgePass: counts?.human_pass_judge_pass ?? 0,
          humanPassJudgeFail: counts?.human_pass_judge_fail ?? 0,
          humanFailJudgePass: counts?.human_fail_judge_pass ?? 0,
          humanFailJudgeFail: counts?.human_fail_judge_fail ?? 0,
        },
        disagreementSamples: samples.rows.map(mapCalibrationSample),
      } satisfies EvaluatorCalibration;
    },

    async createEvaluator(projectId, principal, evaluator) {
      const client = await pool.connect();
      try {
        const row = await ensureEvaluatorVersion(
          client,
          principal,
          evaluator,
          projectId,
        );
        return mapEvaluatorTemplate(row);
      } finally {
        client.release();
      }
    },

    async get(projectId, evaluationId) {
      return loadEvaluation(pool, evaluationId, projectId);
    },

    async preflight(projectId, input) {
      const dataset = await loadDatasetRevision(pool, input.datasetRevisionId);
      if (dataset.project_id !== projectId) {
        throw new EvaluationValidationError("Dataset revision not found");
      }
      const items = await loadDatasetItems(pool, input.datasetRevisionId);
      const candidates = await loadCandidateTraces(
        pool,
        input,
        items,
        dataset.project_id,
      );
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
      const revision = await loadDatasetRevision(
        pool,
        input.datasetRevisionId,
      );
      if (revision.project_id !== input.projectId) {
        return null;
      }
      const result = await pool.query<EvaluationTrialRow>(
        `select
          i.case_id,
          i.expected_output_content_ref,
          t.trace_id,
          s.output_content_ref as candidate_output_content_ref,
          t.duration_ms,
          case when t.usage_missing_count > 0 then null else t.cost_micros end as cost_micros,
          t.tool_error_count,
          t.step_count,
          coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'tool_name',
                coalesce(ts.attributes->>'agent.tool.name', ts.name),
                'tool_type', ts.attributes->>'agent.tool.type',
                'arguments_summary', ts.attributes->>'agent.tool.args.summary',
                'result_summary', ts.attributes->>'agent.tool.result.summary',
                'status', ts.status,
                'error_type', ts.error_type,
                'duration_ms', ts.duration_ms
              )
              order by ts.start_time, ts.span_id
            )
            from spans ts
            where ts.trace_id = t.trace_id and ts.span_type = 'tool.call'
          ), '[]'::jsonb) as trajectory
        from dataset_items i
        join traces t
          on t.eval_case_id = i.case_id and t.trace_id = $3
        join spans s
          on s.trace_id = t.trace_id and s.span_id = t.root_span_id
        where i.dataset_revision_id = $1
          and i.case_id = $2
          and t.project_id = $4
          and t.ingest_state = 'sealed_complete'
        limit 1`,
        [
          input.datasetRevisionId,
          input.caseId,
          input.candidateTraceId,
          input.projectId,
        ],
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
            stepCount: row.step_count,
            trajectory: normalizeTrajectory(row.trajectory),
          } satisfies EvaluationTrialWork);
    },

    async create(projectId, principal, input) {
      const client = await pool.connect();
      let evaluationId: string | undefined;
      try {
        await client.query("begin");
        const dataset = await loadDatasetRevision(
          client,
          input.datasetRevisionId,
        );
        if (dataset.project_id !== projectId) {
          throw new EvaluationValidationError("Dataset revision not found");
        }
        const evaluator = await ensureEvaluatorVersion(
          client,
          principal,
          input.evaluator,
          dataset.project_id,
        );
        const items = await loadDatasetItems(
          client,
          input.datasetRevisionId,
        );
        const candidateTracesByCaseId = await loadCandidateTraces(
          client,
          input,
          items,
          dataset.project_id,
        );
        const candidateTraceByCaseId = resolveCandidateTraces(
          items,
          candidateTracesByCaseId,
          input.candidateSelections,
        );

        const run = await client.query<{ id: string }>(
          `insert into evaluation_runs (
            project_id, dataset_revision_id, evaluator_version_id, trace_selector,
            requested_by_subject, requested_by_name, total_cases,
            missing_cases
          ) values ($1, $2, $3, $4, $5, $6, $7, $8)
          returning id`,
          [
            dataset.project_id,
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
          `insert into evaluation_jobs (evaluation_run_id, project_id)
           select id, project_id from evaluation_runs where id = $1`,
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

    async cancel(projectId, evaluationId) {
      const result = await pool.query(
        `update evaluation_runs set
          status = 'cancelled',
          completed_at = now()
        where id = $1 and project_id = $2
          and status in ('queued', 'running')
        returning id`,
        [evaluationId, projectId],
      );
      if (result.rowCount === 0) {
        const existing = await pool.query(
          "select 1 from evaluation_runs where id = $1 and project_id = $2",
          [evaluationId, projectId],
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
      return loadEvaluation(pool, evaluationId, projectId);
    },

    async listScoreConfigs(projectId) {
      const result = await pool.query<ScoreConfigRow>(
        `select
          id, name, data_type, config, pass_threshold,
          created_by_name, created_at, updated_at
         from score_configs
         where project_id = $1
         order by name, id`,
        [projectId],
      );
      return result.rows.map(mapScoreConfig);
    },

    async createScoreConfig(projectId, principal, input) {
      try {
        const result = await pool.query<ScoreConfigRow>(
          `insert into score_configs (
            project_id, name, data_type, config, pass_threshold,
            created_by_subject, created_by_name
          ) values ($1, $2, $3, $4, $5, $6, $7)
          returning
            id, name, data_type, config, pass_threshold,
            created_by_name, created_at, updated_at`,
          [
            projectId,
            input.name,
            input.dataType,
            JSON.stringify(input.config),
            input.passThreshold,
            principal.subject,
            principal.displayName,
          ],
        );
        const row = result.rows[0];
        if (row === undefined) {
          throw new Error("Score config insert did not return a row");
        }
        return mapScoreConfig(row);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new EvaluationValidationError(
            `Score config ${input.name} already exists`,
          );
        }
        throw error;
      }
    },

    async listExperiments(projectId) {
      const result = await pool.query<ExperimentSummaryRow>(
        experimentSummaryQuery("where x.project_id = $1"),
        [projectId],
      );
      return result.rows.map(mapExperimentSummary);
    },

    async getExperiment(projectId, experimentId) {
      return loadExperiment(pool, experimentId, projectId);
    },

    async getExperimentForProject(projectId, experimentId) {
      return loadExperiment(pool, experimentId, projectId);
    },

    async createExperiment(projectId, principal, input) {
      const client = await pool.connect();
      let experimentId: string | undefined;
      try {
        await client.query("begin");
        const dataset = await loadDatasetRevision(
          client,
          input.datasetRevisionId,
        );
        if (dataset.project_id !== projectId) {
          throw new EvaluationValidationError("Dataset revision not found");
        }
        const items = await loadDatasetItems(client, input.datasetRevisionId);
        const evaluatorResult = await client.query<EvaluatorRow>(
          `select
            id, name, version, kind, config,
            created_by_name, created_at
           from evaluator_versions
           where project_id = $1 and id = any($2::uuid[])`,
          [dataset.project_id, input.evaluatorIds],
        );
        if (evaluatorResult.rows.length !== input.evaluatorIds.length) {
          throw new EvaluationValidationError(
            "Every evaluatorId must belong to the dataset project",
          );
        }
        const candidateTracesByCaseId = await loadCandidateTraces(
          client,
          input,
          items,
          dataset.project_id,
        );
        const candidateTraceByCaseId = resolveCandidateTraces(
          items,
          candidateTracesByCaseId,
          input.candidateSelections,
        );
        const promptSnapshot =
          input.prompt === undefined
            ? undefined
            : await client.query<PromptSnapshotRow>(
                `insert into prompt_snapshots (
                  project_id, name, content_hash, content,
                  created_by_subject, created_by_name
                ) values ($1, $2, $3, $4, $5, $6)
                on conflict (project_id, name, content_hash) do update set
                  name = excluded.name
                returning
                  id, name, content_hash, content, created_at`,
                [
                  dataset.project_id,
                  input.prompt.name,
                  input.prompt.contentHash,
                  input.prompt.content,
                  principal.subject,
                  principal.displayName,
                ],
              );
        const promptRow = promptSnapshot?.rows[0];
        const promptSnapshotId = promptRow?.id ?? null;
        const experiment = await client.query<{ id: string }>(
          `insert into experiments (
            project_id, dataset_revision_id, name, trace_selector,
            prompt_version, prompt_snapshot_id, service_version,
            requested_by_subject, requested_by_name
          ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          returning id`,
          [
            dataset.project_id,
            input.datasetRevisionId,
            input.name,
            JSON.stringify(input.traceSelector),
            input.prompt?.contentHash ??
              input.traceSelector.promptVersion ??
              null,
            promptSnapshotId,
            input.traceSelector.serviceVersion ?? null,
            principal.subject,
            principal.displayName,
          ],
        );
        experimentId = experiment.rows[0]?.id;
        if (experimentId === undefined) {
          throw new Error("Experiment insert did not return an id");
        }
        for (const evaluator of evaluatorResult.rows) {
          await client.query(
            `insert into experiment_evaluator_versions (
              experiment_id, evaluator_version_id
            ) values ($1, $2)`,
            [experimentId, evaluator.id],
          );
          const run = await client.query<{ id: string }>(
            `insert into evaluation_runs (
              project_id, experiment_id, dataset_revision_id,
              evaluator_version_id, trace_selector,
              requested_by_subject, requested_by_name, total_cases,
              missing_cases
            ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            returning id`,
            [
              dataset.project_id,
              experimentId,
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
          const evaluationId = run.rows[0]?.id;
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
            `insert into evaluation_jobs (evaluation_run_id, project_id)
             values ($1, $2)`,
            [evaluationId, dataset.project_id],
          );
        }
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
      const experiment = await loadExperiment(pool, experimentId);
      if (experiment === null) {
        throw new Error("Created experiment could not be loaded");
      }
      return experiment;
    },
  };
}

async function ensureEvaluatorVersion(
  client: PoolClient,
  principal: HumanPrincipal,
  evaluator: EvaluatorDefinition,
  projectId: string,
): Promise<EvaluatorRow> {
  const scoreConfigId = await ensureScoreConfig(
    client,
    projectId,
    evaluator.name,
    principal,
  );
  const existing = await client.query<EvaluatorRow>(
    `select
       id, name, version, kind, config, score_config_id,
       created_by_name, created_at
     from evaluator_versions
     where project_id = $1 and name = $2 and version = $3`,
    [projectId, evaluator.name, evaluator.version],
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
    if (row.score_config_id === null) {
      await client.query(
        "update evaluator_versions set score_config_id = $2 where id = $1",
        [row.id, scoreConfigId],
      );
      row.score_config_id = scoreConfigId;
    }
    return row;
  }
  try {
    const inserted = await client.query<EvaluatorRow>(
      `insert into evaluator_versions (
        project_id, score_config_id, name, version, kind, config,
        created_by_subject, created_by_name
      ) values ($1, $2, $3, $4, $5, $6, $7, $8)
      returning
        id, name, version, kind, config, score_config_id,
        created_by_name, created_at`,
      [
        projectId,
        scoreConfigId,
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

async function ensureScoreConfig(
  client: PoolClient,
  projectId: string,
  name: string,
  principal: HumanPrincipal,
): Promise<string> {
  const existing = await client.query<{ id: string }>(
    "select id from score_configs where project_id = $1 and name = $2",
    [projectId, name],
  );
  const row = existing.rows[0];
  if (row !== undefined) {
    return row.id;
  }
  const inserted = await client.query<{ id: string }>(
    `insert into score_configs (
      project_id, name, data_type, config, pass_threshold,
      created_by_subject, created_by_name
    ) values ($1, $2, 'numeric', '{}'::jsonb, 0.5, $3, $4)
    on conflict (project_id, name) do update set
      updated_at = score_configs.updated_at
    returning id`,
    [projectId, name, principal.subject, principal.displayName],
  );
  const insertedRow = inserted.rows[0];
  if (insertedRow === undefined) {
    throw new Error("Score config insert did not return an id");
  }
  return insertedRow.id;
}

async function loadDatasetRevision(
  client: Pool | PoolClient,
  datasetRevisionId: string,
): Promise<DatasetRevisionRow> {
  const dataset = await client.query<DatasetRevisionRow>(
    `select
      r.id as revision_id, r.dataset_id, r.revision, d.name as dataset_name,
      d.project_id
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
  projectId: string,
): Promise<Map<string, CandidateTraceRow[]>> {
  const values: unknown[] = [
    items.map((item) => item.case_id),
    input.traceSelector.startedAfter,
    projectId,
  ];
  const conditions = [
    "t.eval_case_id = any($1::text[])",
    "t.ingest_state = 'sealed_complete'",
    "t.start_time >= $2",
    "t.project_id = $3",
  ];
  const selector = input.traceSelector;
  if (selector.credentialKind !== undefined) {
    values.push(selector.credentialKind);
    conditions.push(`exists (select 1 from trace_ownership o where o.trace_id = t.trace_id and o.credential_kind = $${values.length})`);
  }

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
  projectId?: string,
): Promise<EvaluationDetail | null> {
  const summary = await pool.query<EvaluationSummaryRow>(
    summaryQuery(
      projectId === undefined
        ? "where e.id = $1"
        : "where e.id = $1 and e.project_id = $2",
    ),
    projectId === undefined ? [evaluationId] : [evaluationId, projectId],
  );
  const row = summary.rows[0];
  if (row === undefined) {
    return null;
  }
  const cases = await pool.query<EvaluationCaseRow>(
    `select
      c.id as evaluation_case_id, c.dataset_item_id, c.case_id,
      c.candidate_trace_id, c.status, c.score, c.passed, c.reason, c.error,
      t.duration_ms as candidate_latency_ms,
      case when t.usage_missing_count > 0 then null else t.cost_micros end as candidate_cost_micros,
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

async function loadExperiment(
  pool: Pool,
  experimentId: string,
  projectId?: string,
): Promise<ExperimentDetail | null> {
  const summary = await pool.query<ExperimentSummaryRow>(
    experimentSummaryQuery(
      projectId === undefined
        ? "where x.id = $1"
        : "where x.id = $1 and x.project_id = $2",
    ),
    projectId === undefined ? [experimentId] : [experimentId, projectId],
  );
  const row = summary.rows[0];
  if (row === undefined) {
    return null;
  }
  const runs = await pool.query<{ id: string }>(
    `select id from evaluation_runs
     where experiment_id = $1
     order by created_at, id`,
    [experimentId],
  );
  const evaluations = (
    await Promise.all(runs.rows.map((run) => loadEvaluation(pool, run.id)))
  ).filter((item): item is EvaluationDetail => item !== null);
  return {
    ...mapExperimentSummary(row),
    promptSnapshot:
      row.prompt_snapshot_name === null ||
      row.prompt_snapshot_hash === null ||
      row.prompt_snapshot_content === null ||
      row.prompt_snapshot_created_at === null
        ? null
        : {
            name: row.prompt_snapshot_name,
            contentHash: row.prompt_snapshot_hash,
            content: row.prompt_snapshot_content,
            createdAt: row.prompt_snapshot_created_at.toISOString(),
          },
    traceSelector: row.trace_selector as EvaluationTraceSelector,
    evaluations,
  };
}

function experimentSummaryQuery(where = ""): string {
  return `select
    x.id as experiment_id, x.name, x.trace_selector,
    d.id as dataset_id, d.name as dataset_name,
    r.id as dataset_revision_id, r.revision as dataset_revision,
    x.prompt_version, x.service_version,
    p.name as prompt_snapshot_name,
    p.content_hash as prompt_snapshot_hash,
    p.content as prompt_snapshot_content,
    p.created_at as prompt_snapshot_created_at,
    x.requested_by_name, x.created_at,
    aggregate.evaluator_count, aggregate.total_cases,
    aggregate.scored_cases, aggregate.passed_cases, aggregate.failed_cases,
    aggregate.status, aggregate.completed_at
  from experiments x
  join dataset_revisions r on r.id = x.dataset_revision_id
  join datasets d on d.id = r.dataset_id
  left join prompt_snapshots p on p.id = x.prompt_snapshot_id
  join lateral (
    select
      count(*)::integer as evaluator_count,
      coalesce(sum(e.total_cases), 0)::integer as total_cases,
      coalesce(sum(e.scored_cases), 0)::integer as scored_cases,
      coalesce(sum(e.passed_cases), 0)::integer as passed_cases,
      coalesce(sum(e.failed_cases), 0)::integer as failed_cases,
      case
        when count(*) = 0 then 'queued'
        when bool_or(e.status = 'running') then 'running'
        when bool_or(e.status = 'queued') then 'queued'
        when bool_or(e.status = 'failed') then 'failed'
        when bool_and(e.status = 'cancelled') then 'cancelled'
        else 'completed'
      end as status,
      max(e.completed_at) as completed_at
    from evaluation_runs e
    where e.experiment_id = x.id
  ) aggregate on true
  ${where}
  order by x.created_at desc, x.id desc`;
}

function summaryQuery(where = ""): string {
  return `select
    e.id as evaluation_id, d.id as dataset_id, d.name as dataset_name,
    r.id as dataset_revision_id, r.revision as dataset_revision,
    v.id as evaluator_version_id,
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
      avg(case when t.usage_missing_count > 0 then null else t.cost_micros end)::double precision as average_cost_micros,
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
  ${where}
  order by e.created_at desc, e.id desc`;
}

const CALIBRATION_CTE = `with selected_evaluator as (
  select
    v.id, v.name, v.version, v.kind, v.score_config_id,
    sc.name as score_config_name,
    coalesce(sc.pass_threshold, 0.5)::float8 as pass_threshold
  from evaluator_versions v
  left join score_configs sc on sc.id = v.score_config_id
  where v.id = $1 and v.project_id = $2
),
human_scores as (
  select distinct on (s.trace_id)
    s.trace_id,
    s.id,
    (s.value->>'score')::float8 as score,
    coalesce(
      (s.value->>'pass')::boolean,
      (s.value->>'score')::float8 >= se.pass_threshold
    ) as passed,
    s.comment,
    s.created_at
  from scores s
  join traces t on t.trace_id = s.trace_id
  cross join selected_evaluator se
  where s.evaluator_version_id = $1
    and s.source = 'human'
    and t.project_id = $2
  order by s.trace_id, s.created_at desc, s.id desc
),
judge_scores as (
  select distinct on (s.trace_id)
    s.trace_id,
    s.id,
    (s.value->>'score')::float8 as score,
    coalesce(
      (s.value->>'pass')::boolean,
      (s.value->>'score')::float8 >= se.pass_threshold
    ) as passed,
    s.comment,
    s.created_at
  from scores s
  join traces t on t.trace_id = s.trace_id
  cross join selected_evaluator se
  where s.evaluator_version_id = $1
    and s.source in ('llm', 'rule')
    and t.project_id = $2
  order by s.trace_id, s.created_at desc, s.id desc
),
matched as (
  select
    t.trace_id,
    coalesce(t.run_name, 'Untitled agent run') as run_name,
    h.score as human_score,
    j.score as judge_score,
    h.passed as human_passed,
    j.passed as judge_passed,
    h.comment as human_comment,
    j.comment as judge_reason,
    h.created_at as human_created_at,
    j.created_at as judge_created_at
  from human_scores h
  join judge_scores j on j.trace_id = h.trace_id
  join traces t on t.trace_id = h.trace_id and t.project_id = $2
)`;

interface CalibrationEvaluatorRow {
  id: string;
  name: string;
  version: number;
  kind: EvaluatorDefinition["kind"];
  score_config_id: string | null;
  score_config_name: string | null;
  pass_threshold: number;
}

interface CalibrationAggregateRow {
  total_judged: number;
  agreed: number;
  human_pass_judge_pass: number;
  human_pass_judge_fail: number;
  human_fail_judge_pass: number;
  human_fail_judge_fail: number;
}

interface CalibrationSampleRow {
  trace_id: string;
  run_name: string;
  human_score: number;
  judge_score: number;
  human_passed: boolean;
  judge_passed: boolean;
  human_comment: string | null;
  judge_reason: string | null;
  human_created_at: Date;
  judge_created_at: Date;
}

interface EvaluatorRow {
  id: string;
  name: string;
  version: number;
  kind: EvaluatorDefinition["kind"];
  config: unknown;
  score_config_id: string | null;
  created_by_name: string;
  created_at: Date;
}

interface DatasetRevisionRow {
  revision_id: string;
  dataset_id: string;
  revision: number;
  dataset_name: string;
  project_id: string;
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
  step_count: number | null;
  trajectory: unknown;
}

interface EvaluationSummaryRow {
  evaluation_id: string;
  dataset_id: string;
  dataset_name: string;
  dataset_revision_id: string;
  dataset_revision: number;
  evaluator_version_id?: string;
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
  judge_provider: string | null;
  judge_model: string | null;
  prompt_content_ref: string | null;
  response_content_ref: string | null;
  judge_input_tokens: string | null;
  judge_output_tokens: string | null;
  judge_cost_micros: string | null;
}

interface ScoreConfigRow {
  id: string;
  name: string;
  data_type: "numeric" | "boolean" | "categorical";
  config: unknown;
  pass_threshold: number | null;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
}

interface PromptSnapshotRow {
  id: string;
  name: string;
  content_hash: string;
  content: string;
  created_at: Date;
}

interface ExperimentSummaryRow {
  experiment_id: string;
  name: string;
  trace_selector: unknown;
  dataset_id: string;
  dataset_name: string;
  dataset_revision_id: string;
  dataset_revision: number;
  prompt_version: string | null;
  service_version: string | null;
  requested_by_name: string;
  created_at: Date;
  evaluator_count: number;
  total_cases: number;
  scored_cases: number;
  passed_cases: number;
  failed_cases: number;
  status: string;
  completed_at: Date | null;
  prompt_snapshot_name: string | null;
  prompt_snapshot_hash: string | null;
  prompt_snapshot_content: string | null;
  prompt_snapshot_created_at: Date | null;
}

function mapEvaluationSummary(row: EvaluationSummaryRow): EvaluationSummary {
  return {
    evaluationId: row.evaluation_id,
    datasetId: row.dataset_id,
    datasetName: row.dataset_name,
    datasetRevisionId: row.dataset_revision_id,
    datasetRevision: row.dataset_revision,
    ...(row.evaluator_version_id !== undefined
      ? { evaluatorVersionId: row.evaluator_version_id }
      : {}),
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

function mapScoreConfig(row: ScoreConfigRow): ScoreConfig {
  return {
    scoreConfigId: row.id,
    name: row.name,
    dataType: row.data_type,
    config:
      typeof row.config === "object" && row.config !== null
        ? (row.config as Record<string, unknown>)
        : {},
    passThreshold: row.pass_threshold,
    createdBy: row.created_by_name,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function mapExperimentSummary(row: ExperimentSummaryRow): ExperimentSummary {
  return {
    experimentId: row.experiment_id,
    name: row.name,
    datasetId: row.dataset_id,
    datasetName: row.dataset_name,
    datasetRevisionId: row.dataset_revision_id,
    datasetRevision: row.dataset_revision,
    promptVersion: row.prompt_version,
    serviceVersion: row.service_version,
    status: normalizeExperimentStatus(row.status),
    evaluatorCount: row.evaluator_count,
    totalCases: row.total_cases,
    scoredCases: row.scored_cases,
    passedCases: row.passed_cases,
    failedCases: row.failed_cases,
    requestedBy: row.requested_by_name,
    createdAt: row.created_at.toISOString(),
    completedAt: row.completed_at?.toISOString() ?? null,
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

function mapCalibrationSample(
  row: CalibrationSampleRow,
): EvaluatorCalibrationSample {
  return {
    traceId: row.trace_id,
    runName: row.run_name,
    humanScore: Number(row.human_score),
    judgeScore: Number(row.judge_score),
    humanPassed: row.human_passed,
    judgePassed: row.judge_passed,
    humanComment: row.human_comment,
    judgeReason: row.judge_reason,
    reviewedAt: row.human_created_at.toISOString(),
    judgedAt: row.judge_created_at.toISOString(),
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

function normalizeExperimentStatus(value: string): ExperimentStatus {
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

function normalizeTrajectory(value: unknown): AgentTrajectoryStep[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    if (typeof item !== "object" || item === null) {
      return [];
    }
    const row = item as Record<string, unknown>;
    const toolName =
      typeof row.tool_name === "string" ? row.tool_name.trim() : "";
    if (toolName === "") {
      return [];
    }
    const durationMs = Number(row.duration_ms);
    return [
      {
        toolName,
        toolType: nullableText(row.tool_type),
        argumentsSummary: nullableText(row.arguments_summary),
        resultSummary: nullableText(row.result_summary),
        status:
          row.status === "OK" || row.status === "ERROR"
            ? row.status
            : "UNSET",
        errorType: nullableText(row.error_type),
        durationMs: Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0,
      },
    ];
  });
}

function nullableText(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== ""
    ? value
    : null;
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

