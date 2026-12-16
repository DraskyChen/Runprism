import type {
  EvaluationAutomation,
  EvaluationAutomationMode,
  EvaluationDeepReviewRule,
  EvaluationAutomationPreviewResponse,
  EvaluationExecutionSummary,
  EvaluatorDefinition,
  EvaluatorTemplate,
} from "@runprism/contracts";
import type { Pool, PoolClient } from "pg";

import type {
  AutomationRepository,
  NormalizedAutomationSelector,
} from "../../application/automations.js";

export function createPostgresAutomationRepository(
  pool: Pool,
): AutomationRepository {
  return {
    async list(projectId) {
      const result = await pool.query<AutomationRow>(
        automationQuery("where a.project_id = $1"),
        [projectId],
      );
      return result.rows.map(mapAutomation);
    },

    async getEvaluator(projectId, evaluatorId) {
      const result = await pool.query<EvaluatorRow>(
        `select
          id, name, version, kind, config, created_by_name, created_at
         from evaluator_versions
         where id = $1 and project_id = $2`,
        [evaluatorId, projectId],
      );
      const row = result.rows[0];
      return row === undefined ? null : mapEvaluator(row);
    },

    async upsert(input) {
      const mode: EvaluationAutomationMode =
        input.evaluator.evaluator.kind === "llm_judge"
          ? "async"
          : "realtime";
      const result = await pool.query<EvaluatorRow & AutomationRow>(
        `with saved as (
          insert into evaluation_automations (
            project_id, evaluator_version_id, mode, selector, target_type, span_selector,
            sample_rate, enabled,
            created_by_subject, created_by_name
          )
          select
            v.project_id, v.id, $2, $3, $4, $5, $6, $7, $8, $9
          from evaluator_versions v
          where v.id = $1 and v.project_id = $10
          on conflict (evaluator_version_id) do update set
            mode = excluded.mode,
            selector = excluded.selector,
            target_type = excluded.target_type,
            span_selector = excluded.span_selector,
            sample_rate = excluded.sample_rate,
            enabled = excluded.enabled,
            updated_at = now()
          returning *
        )
        select
          saved.id as id,
          saved.evaluator_version_id,
          saved.mode,
          saved.selector,
          saved.target_type,
          saved.span_selector,
          saved.sample_rate,
          saved.enabled,
          saved.last_scan_at,
          saved.created_at,
          v.name,
          v.version,
          v.kind,
          v.config,
          v.created_by_name,
          v.created_at as evaluator_created_at
        from saved
        join evaluator_versions v on v.id = saved.evaluator_version_id`,
        [
          input.evaluator.evaluatorId,
          mode,
          JSON.stringify(input.selector),
          input.targetType,
          JSON.stringify(input.spanSelector),
          input.sampleRate,
          input.enabled,
          input.principal.subject,
          input.principal.displayName,
          input.projectId,
        ],
      );
      const row = result.rows[0];
      if (row === undefined) {
        throw new Error("Automation upsert did not return a row");
      }
      return mapAutomation(row);
    },

    async setEnabled(projectId, automationId, enabled) {
      const result = await pool.query<AutomationRow>(
        `${automationQuery("where a.id = $1 and a.project_id = $2")}`,
        [automationId, projectId],
      );
      const current = result.rows[0];
      if (current === undefined) {
        return null;
      }
      if (enabled === current.enabled) {
        return mapAutomation(current);
      }
      await pool.query(
        `update evaluation_automations set enabled = $2, updated_at = now()
         where id = $1 and project_id = $3`,
        [automationId, enabled, projectId],
      );
      const after = await pool.query<AutomationRow>(
        `${automationQuery("where a.id = $1 and a.project_id = $2")}`,
        [automationId, projectId],
      );
      return after.rows[0] === undefined
        ? null
        : mapAutomation(after.rows[0]);
    },

    async backfill(input) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const automation = await loadAutomationForUpdate(
          client,
          input.automationId,
          input.projectId,
        );
        if (automation === null) {
          await client.query("commit");
          return 0;
        }
        const traces = await loadMatchingTraces(client, automation, {
          startedAfter: input.startedAfter,
          startedBefore: input.startedBefore,
          limit: 1000,
        }, input.projectId);
        let queued = 0;
        for (const traceId of traces) {
          const result = await client.query(
            `insert into evaluation_automation_executions (
              project_id, automation_id, evaluator_version_id,
              trace_id, subject_key, trigger_source
            )
            select a.project_id, a.id, a.evaluator_version_id, $3, $3, 'backfill'
            from evaluation_automations a
            where a.id = $1 and a.evaluator_version_id = $2
            on conflict (
              automation_id, evaluator_version_id, subject_key
            ) do update set
              trigger_source = 'backfill',
              status = 'pending',
              score = null,
              passed = null,
              reason = null,
              error = null,
              started_at = null,
              completed_at = null
            where evaluation_automation_executions.status not in (
              'pending', 'running'
            )`,
            [automation.id, automation.evaluator_version_id, traceId],
          );
          queued += result.rowCount ?? 0;
          if ((result.rowCount ?? 0) > 0) {
            await client.query(
              `delete from scores
               where evaluation_automation_execution_id = (
                 select id
                 from evaluation_automation_executions
                 where automation_id = $1 and subject_key = $2
               )`,
              [automation.id, traceId],
            );
          }
        }
        await client.query("commit");
        return queued;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },

    async listDeepReviewRules(projectId, sourceAutomationId) {
      const values: unknown[] = [projectId];
      const where =
        sourceAutomationId === undefined
          ? "where r.project_id = $1"
          : (values.push(sourceAutomationId),
            "where r.project_id = $1 and r.source_automation_id = $2");
      const result = await pool.query<DeepReviewRuleRow>(
        `${deepReviewRuleQuery(where)}`,
        values,
      );
      return result.rows.map(mapDeepReviewRule);
    },

    async upsertDeepReviewRule(input) {
      const result = await pool.query<DeepReviewRuleRow>(
        `with saved as (
          insert into evaluation_deep_review_rules (
            project_id, source_automation_id, evaluator_version_id, trigger_on,
            sample_rate, enabled, created_by_subject, created_by_name
          )
          select
            a.project_id, a.id, v.id, $3, $4, true, $5, $6
          from evaluation_automations a
          join evaluator_versions v on v.id = $2
          where a.id = $1
            and a.project_id = $7
            and a.project_id = v.project_id
          on conflict (source_automation_id, evaluator_version_id) do update set
            trigger_on = excluded.trigger_on,
            sample_rate = excluded.sample_rate,
            enabled = true
          returning *
        )
        select
          saved.id, saved.source_automation_id, saved.evaluator_version_id,
          saved.trigger_on, saved.sample_rate, saved.enabled, saved.created_at,
          v.name, v.version, v.kind, v.config
        from saved
        join evaluator_versions v on v.id = saved.evaluator_version_id`,
        [
          input.sourceAutomationId,
          input.evaluator.evaluatorId,
          input.triggerOn,
          input.sampleRate,
          input.principal.subject,
          input.principal.displayName,
          input.projectId,
        ],
      );
      const row = result.rows[0];
      if (row === undefined) {
        throw new Error("Deep review rule upsert did not return a row");
      }
      return mapDeepReviewRule(row);
    },

    async deleteDeepReviewRule(projectId, ruleId) {
      const result = await pool.query(
        "delete from evaluation_deep_review_rules where id = $1 and project_id = $2",
        [ruleId, projectId],
      );
      return (result.rowCount ?? 0) > 0;
    },

    async preview(input) {
      const values: unknown[] = [
        new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
        input.projectId,
      ];
      const traceConditions = [
        "t.ingest_state = 'sealed_complete'",
        "t.start_time >= $1",
        "t.project_id = $2",
      ];
      addSelectorConditions(input.selector, traceConditions, values);
      let matched: number;
      let eligible: number;
      if (input.targetType === "span") {
        addSpanConditions(input.spanSelector, traceConditions, values);
        const result = await pool.query<{ matched: string; eligible: string }>(
          `select
            count(*) as matched,
            count(s.output_content_ref) as eligible
          from traces t
          join spans s on s.trace_id = t.trace_id
          where ${traceConditions.join(" and ")}`,
          values,
        );
        matched = Number(result.rows[0]?.matched ?? 0);
        eligible = Number(result.rows[0]?.eligible ?? 0);
      } else {
        const result = await pool.query<{ matched: string; eligible: string }>(
          `select
            count(*) as matched,
            count(s.output_content_ref) as eligible
          from traces t
          join spans s
            on s.trace_id = t.trace_id and s.span_id = t.root_span_id
          where ${traceConditions.join(" and ")}`,
          values,
        );
        matched = Number(result.rows[0]?.matched ?? 0);
        eligible = Number(result.rows[0]?.eligible ?? 0);
      }
      const sampled = Math.floor(eligible * input.sampleRate);
      const cost = await pool.query<{ average: string | null }>(
        `select avg(cost_micros)::text as average
         from evaluation_automation_executions
         where evaluator_version_id = $1
           and project_id = $2
           and status = 'completed'
           and cost_micros is not null`,
        [input.evaluatorId, input.projectId],
      );
      const average = cost.rows[0]?.average;
      return {
        matched,
        eligible,
        sampled,
        estimatedJudgeCostMicros:
          average === null || average === undefined
            ? null
            : Math.round(Number(average) * sampled),
      } satisfies EvaluationAutomationPreviewResponse;
    },

    async listExecutions(projectId, automationId, limit) {
      const result = await pool.query<ExecutionRow>(
        `select
          x.id, x.trace_id, x.span_id, v.name, v.version, x.trigger_source,
          x.status, x.score, x.passed, x.reason, x.error, x.attempt_count,
          x.created_at, x.started_at, x.completed_at
         from evaluation_automation_executions x
         join evaluator_versions v on v.id = x.evaluator_version_id
         where x.project_id = $1 and x.automation_id = $2
         order by x.created_at desc, x.id desc
         limit $3`,
        [projectId, automationId, limit],
      );
      return result.rows.map(mapExecution);
    },

    async retryExecution(projectId, executionId) {
      const result = await pool.query(
        `update evaluation_automation_executions set
          status = 'pending',
          score = null,
          passed = null,
          reason = null,
          error = null,
          started_at = null,
          completed_at = null,
          attempt_count = 0
         where id = $1 and project_id = $2
           and status in ('failed', 'unscorable')`,
        [executionId, projectId],
      );
      return (result.rowCount ?? 0) > 0;
    },
  };
}

interface AutomationRow {
  id: string;
  evaluator_version_id: string;
  mode: "realtime" | "async";
  selector: unknown;
  target_type: "trace" | "span";
  span_selector: unknown;
  sample_rate: number;
  enabled: boolean;
  last_scan_at: Date;
  created_at: Date;
  name: string;
  version: number;
  kind: EvaluatorDefinition["kind"];
  config: unknown;
  pending_count?: string;
  running_count?: string;
  completed_count?: string;
  unscorable_count?: string;
  failed_count?: string;
  deep_review_count?: string;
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

interface DeepReviewRuleRow {
  id: string;
  source_automation_id: string;
  evaluator_version_id: string;
  trigger_on: "failed" | "unscorable";
  sample_rate: number;
  enabled: boolean;
  created_at: Date;
  name: string;
  version: number;
  kind: EvaluatorDefinition["kind"];
  config: unknown;
}

interface ExecutionRow {
  id: string;
  trace_id: string;
  span_id: string | null;
  name: string;
  version: number;
  trigger_source: "online" | "backfill" | "deep_review";
  status: "pending" | "running" | "completed" | "unscorable" | "failed";
  score: number | null;
  passed: boolean | null;
  reason: string | null;
  error: string | null;
  attempt_count: number;
  created_at: Date;
  started_at: Date | null;
  completed_at: Date | null;
}

function automationQuery(where: string): string {
  return `select
    a.id, a.evaluator_version_id, a.mode, a.selector, a.sample_rate,
    a.target_type, a.span_selector, a.enabled, a.last_scan_at, a.created_at,
    v.name, v.version, v.kind, v.config,
    stats.pending_count, stats.running_count, stats.completed_count,
    stats.unscorable_count, stats.failed_count, stats.deep_review_count
  from evaluation_automations a
  join evaluator_versions v on v.id = a.evaluator_version_id
  left join lateral (
    select
      count(*) filter (where x.status = 'pending') as pending_count,
      count(*) filter (where x.status = 'running') as running_count,
      count(*) filter (where x.status = 'completed') as completed_count,
      count(*) filter (where x.status = 'unscorable') as unscorable_count,
      count(*) filter (where x.status = 'failed') as failed_count,
      count(*) filter (where x.trigger_source = 'deep_review') as deep_review_count
    from evaluation_automation_executions x
    where x.automation_id = a.id
  ) stats on true
  ${where}
  order by a.created_at desc, a.id desc`;
}

function mapAutomation(row: AutomationRow): EvaluationAutomation {
  return {
    automationId: row.id,
    evaluatorId: row.evaluator_version_id,
    evaluatorName: row.name,
    evaluatorVersion: row.version,
    evaluatorKind: row.kind,
    mode: row.mode,
    selector: row.selector as EvaluationAutomation["selector"],
    targetType: row.target_type,
    spanSelector: row.span_selector as EvaluationAutomation["spanSelector"],
    sampleRate: row.sample_rate,
    enabled: row.enabled,
    lastScanAt: row.last_scan_at.toISOString(),
    createdAt: row.created_at.toISOString(),
    stats: {
      pending: Number(row.pending_count ?? 0),
      running: Number(row.running_count ?? 0),
      completed: Number(row.completed_count ?? 0),
      unscorable: Number(row.unscorable_count ?? 0),
      failed: Number(row.failed_count ?? 0),
      deepReviews: Number(row.deep_review_count ?? 0),
    },
  };
}

function mapEvaluator(row: EvaluatorRow): EvaluatorTemplate {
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

function mapDeepReviewRule(row: DeepReviewRuleRow): EvaluationDeepReviewRule {
  return {
    ruleId: row.id,
    sourceAutomationId: row.source_automation_id,
    evaluatorId: row.evaluator_version_id,
    evaluatorName: row.name,
    evaluatorVersion: row.version,
    evaluatorKind: row.kind,
    triggerOn: row.trigger_on,
    sampleRate: row.sample_rate,
    enabled: row.enabled,
    createdAt: row.created_at.toISOString(),
  };
}

function deepReviewRuleQuery(where: string): string {
  return `select
    r.id, r.source_automation_id, r.evaluator_version_id, r.trigger_on,
    r.sample_rate, r.enabled, r.created_at,
    v.name, v.version, v.kind, v.config
  from evaluation_deep_review_rules r
  join evaluator_versions v on v.id = r.evaluator_version_id
  ${where}
  order by r.created_at desc, r.id desc`;
}

function addSelectorConditions(
  selector: NormalizedAutomationSelector,
  conditions: string[],
  values: unknown[],
): void {
  if (selector.credentialKind !== undefined) {
    values.push(selector.credentialKind);
    conditions.push(`exists (select 1 from trace_ownership o where o.trace_id = t.trace_id and o.credential_kind = $${values.length})`);
  }
  for (const [column, value] of [
    ["t.app_name", selector.appName],
    ["t.prompt_version", selector.promptVersion],
    ["t.service_version", selector.serviceVersion],
    ["t.environment", selector.environment],
    ["t.run_status", selector.runStatus],
  ] as const) {
    if (value !== undefined) {
      values.push(value);
      conditions.push(`${column} = $${values.length}`);
    }
  }
}

function addSpanConditions(
  selector: {
    spanType?: string;
    name?: string;
    status?: string;
  },
  conditions: string[],
  values: unknown[],
): void {
  for (const [column, value] of [
    ["s.span_type", selector.spanType],
    ["s.name", selector.name],
    ["s.status", selector.status],
  ] as const) {
    if (value !== undefined) {
      values.push(value);
      conditions.push(`${column} = $${values.length}`);
    }
  }
}

function mapExecution(row: ExecutionRow): EvaluationExecutionSummary {
  return {
    executionId: row.id,
    traceId: row.trace_id,
    spanId: row.span_id,
    evaluatorName: row.name,
    evaluatorVersion: row.version,
    trigger: row.trigger_source,
    status: row.status,
    score: row.score,
    passed: row.passed,
    reason: row.reason,
    error: row.error,
    attemptCount: row.attempt_count,
    createdAt: row.created_at.toISOString(),
    startedAt: row.started_at?.toISOString() ?? null,
    completedAt: row.completed_at?.toISOString() ?? null,
  };
}

async function loadAutomationForUpdate(
  client: PoolClient,
  automationId: string,
  projectId: string,
): Promise<{
  id: string;
  evaluator_version_id: string;
  selector: NormalizedAutomationSelector;
  project_id: string;
} | null> {
  const result = await client.query<{
    id: string;
    evaluator_version_id: string;
    selector: NormalizedAutomationSelector;
    project_id: string;
  }>(
    `select id, evaluator_version_id, selector, project_id
     from evaluation_automations
     where id = $1 and project_id = $2
     for update`,
    [automationId, projectId],
  );
  return result.rows[0] ?? null;
}

async function loadMatchingTraces(
  client: PoolClient,
  automation: {
    selector: NormalizedAutomationSelector;
  },
  window: {
    startedAfter: Date;
    startedBefore: Date;
    limit: number;
  },
  projectId: string,
): Promise<string[]> {
  const values: unknown[] = [
    window.startedAfter,
    window.startedBefore,
    projectId,
  ];
  const conditions = [
    "t.start_time >= $1",
    "t.start_time < $2",
    "t.ingest_state = 'sealed_complete'",
    "t.project_id = $3",
  ];
  if (automation.selector.credentialKind !== undefined) {
    values.push(automation.selector.credentialKind);
    conditions.push(`exists (select 1 from trace_ownership o where o.trace_id = t.trace_id and o.credential_kind = $${values.length})`);
  }
  for (const [column, value] of [
    ["t.app_name", automation.selector.appName],
    ["t.prompt_version", automation.selector.promptVersion],
    ["t.service_version", automation.selector.serviceVersion],
    ["t.environment", automation.selector.environment],
    ["t.run_status", automation.selector.runStatus],
  ] as const) {
    if (value !== undefined) {
      values.push(value);
      conditions.push(`${column} = $${values.length}`);
    }
  }
  values.push(window.limit);
  const result = await client.query<{ trace_id: string }>(
    `select t.trace_id
     from traces t
     where ${conditions.join(" and ")}
     order by t.start_time desc, t.trace_id desc
     limit $${values.length}`,
    values,
  );
  return result.rows.map((row) => row.trace_id);
}
