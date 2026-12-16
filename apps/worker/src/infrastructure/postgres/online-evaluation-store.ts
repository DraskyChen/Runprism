import { createHash, randomUUID } from "node:crypto";

import type { EvaluatorDefinition } from "@runprism/contracts";
import type { Pool } from "pg";

import type {
  OnlineEvaluationResult,
  OnlineEvaluationStore,
  OnlineEvaluationTarget,
  OnlineEvaluationWork,
} from "../../application/online-evaluation.js";
import { normalizeAgentTrajectory } from "../../domain/trajectory.js";
import type { ObjectTextReader } from "../minio/object-reader.js";
import type { ObjectTextWriter } from "../minio/object-writer.js";
import { calculateCostMicros, pricingTier } from "../../pricing.js";

export function createPostgresOnlineEvaluationStore(
  pool: Pool,
  reader: ObjectTextReader,
  writer: ObjectTextWriter,
  judgeContentRetentionDays = 180,
  judgeProvider = "deepseek",
): OnlineEvaluationStore {
  return {
    async enqueueRecent(now) {
      await pool.query(
        `update evaluation_automation_executions set
          status = case when attempt_count >= 3 then 'failed' else 'pending' end,
          error = case
            when attempt_count >= 3
              then 'Worker stopped before completing the execution'
            else error
          end,
          completed_at = case when attempt_count >= 3 then now() else null end
        where status = 'running'
          and started_at < now() - interval '10 minutes'`,
      );
      const automations = await pool.query<AutomationScanRow>(
        `select
          a.id, a.selector, a.target_type, a.span_selector,
          a.sample_rate, a.last_scan_at
         from evaluation_automations a
         where a.enabled
         order by a.last_scan_at asc, a.id
         limit 20`,
      );
      let queued = 0;
      for (const automation of automations.rows) {
        queued += await enqueueAutomation(pool, automation, now);
      }
      return queued;
    },

    async claimNext() {
      const client = await pool.connect();
      let executionId: string | null = null;
      try {
        await client.query("begin");
        const claimed = await client.query<OnlineEvaluationWorkRow>(
          `select
            x.id, x.automation_id, x.evaluator_version_id, x.trace_id,
            x.span_id, x.trigger_source, v.name, v.version, v.kind, v.config,
            v.score_config_id,
            coalesce(sc.pass_threshold, 0.5)::float8 as pass_threshold
          from evaluation_automation_executions x
          join evaluation_automations a on a.id = x.automation_id
          join evaluator_versions v on v.id = x.evaluator_version_id
          left join score_configs sc on sc.id = v.score_config_id
          where x.status = 'pending' and a.enabled
          order by
            case
              when x.trigger_source = 'deep_review' then 1
              when a.mode = 'realtime' then 0
              else 1
            end,
            x.created_at,
            x.id
          for update of x skip locked
          limit 1`,
        );
        const row = claimed.rows[0];
        executionId = row?.id ?? null;
        if (row !== undefined) {
          await client.query(
            `update evaluation_automation_executions set
              status = 'running',
              attempt_count = attempt_count + 1,
              started_at = now(),
              completed_at = null,
              error = null
            where id = $1`,
            [row.id],
          );
        }
        await client.query("commit");
        return row === undefined ? null : mapWork(row);
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },

    async loadTarget(traceId, spanId) {
      const result = await pool.query<TargetRow>(
        `select
          s.input_content_ref, s.output_content_ref,
          t.duration_ms, case when t.usage_missing_count > 0 then null else t.cost_micros end as cost_micros, t.tool_error_count, t.step_count,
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
         from traces t
         join spans s
           on s.trace_id = t.trace_id
          and s.span_id = coalesce($2, t.root_span_id)
         where t.trace_id = $1
           and t.ingest_state = 'sealed_complete'`,
        [traceId, spanId],
      );
      const row = result.rows[0];
      if (row === undefined) {
        return null;
      }
      return {
        inputContentRef: row.input_content_ref,
        candidateOutputContentRef: row.output_content_ref,
        latencyMs: numberOrNull(row.duration_ms),
        costMicros: numberOrNull(row.cost_micros),
        toolErrorCount: row.tool_error_count,
        stepCount: row.step_count,
        trajectory: normalizeAgentTrajectory(row.trajectory),
      } satisfies OnlineEvaluationTarget;
    },

    async readText(contentId) {
      const result = await pool.query<ContentRow>(
        `select object_key, status, expires_at
         from content_objects
         where content_id = $1`,
        [contentId],
      );
      const row = result.rows[0];
      if (
        row === undefined ||
        row.status !== "available" ||
        (row.expires_at !== null && row.expires_at <= new Date())
      ) {
        return null;
      }
      return reader.readText(row.object_key);
    },

    async saveResult(work, result) {
      const promptContent =
        result.prompt === null
          ? null
          : await storeContent(
              pool,
              writer,
              judgeContentRetentionDays,
              "online_judge_prompt",
              JSON.stringify(result.prompt),
            );
      const responseBody =
        result.response?.content ?? result.error ?? null;
      const responseContent =
        responseBody === null
          ? null
          : await storeContent(
              pool,
              writer,
              judgeContentRetentionDays,
              "online_judge_response",
              responseBody,
            );
      const costMicros =
        work.evaluator.kind === "llm_judge" &&
        result.response?.inputTokens !== null &&
        result.response?.inputTokens !== undefined &&
        result.response?.outputTokens !== null &&
        result.response?.outputTokens !== undefined
          ? await onlineJudgeCost(
              pool,
              judgeProvider,
              work.evaluator.config.model,
              result.response.inputTokens,
              result.response.outputTokens,
            )
          : null;
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query(
          `update evaluation_automation_executions set
            status = $2,
            score = $3,
            passed = $4,
            reason = $5,
            error = $6,
            judge_model = $7,
            prompt_content_ref = $8,
            response_content_ref = $9,
            input_tokens = $10,
            output_tokens = $11,
            cost_micros = $12,
            completed_at = now()
          where id = $1`,
          [
            work.executionId,
            result.status,
            result.score,
            result.passed,
            result.reason,
            result.error,
            work.evaluator.kind === "llm_judge"
              ? work.evaluator.config.model
              : null,
            promptContent,
            responseContent,
            result.response?.inputTokens ?? null,
            result.response?.outputTokens ?? null,
            costMicros,
          ],
        );
        await client.query(
          `delete from scores
           where evaluation_automation_execution_id = $1`,
          [work.executionId],
        );
        if (
          result.status === "completed" &&
          result.score !== null &&
          result.passed !== null
        ) {
          await client.query(
            `insert into scores (
              trace_id, span_id, name, value, source, evaluator_version,
              comment, evaluation_automation_id,
              evaluation_automation_execution_id, score_config_id, data_type
            ) values (
              $1, $9, $2, $3::jsonb, $4, $5, $6, $7, $8, $10, 'numeric'
            )`,
            [
              work.traceId,
              work.evaluator.name,
              JSON.stringify({
                score: result.score,
                pass: result.passed,
                reason: result.reason,
              }),
              work.evaluator.kind === "llm_judge" ? "llm" : "rule",
              `${work.evaluator.name}@v${work.evaluator.version}`,
              result.reason,
              work.automationId,
              work.executionId,
              work.spanId,
              work.scoreConfigId,
            ],
          );
        }
        if (
          work.trigger !== "deep_review" &&
          (result.status === "completed" || result.status === "unscorable")
        ) {
          await enqueueDeepReviews(client, work, result);
        }
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

async function enqueueDeepReviews(
  client: import("pg").PoolClient,
  work: OnlineEvaluationWork,
  result: OnlineEvaluationResult,
): Promise<void> {
  const triggerOn =
    result.status === "unscorable"
      ? "unscorable"
      : result.passed === false
        ? "failed"
        : null;
  if (triggerOn === null) {
    return;
  }
  const rules = await client.query<DeepReviewRuleRow>(
    `select id, evaluator_version_id, sample_rate
     from evaluation_deep_review_rules
     where source_automation_id = $1
       and trigger_on = $2
       and enabled`,
    [work.automationId, triggerOn],
  );
  for (const rule of rules.rows) {
    if (!sampled(rule.id, work.executionId, rule.sample_rate)) {
      continue;
    }
    await client.query(
      `insert into evaluation_automation_executions (
        project_id, automation_id, evaluator_version_id, trace_id, span_id, subject_key,
        trigger_source, deep_review_rule_id, source_execution_id
      )
      select
        a.project_id, a.id, a.evaluator_version_id, $3, $5, $4,
        'deep_review', $6, $7
      from evaluation_automations a
      where a.id = $1
      on conflict (
        automation_id, evaluator_version_id, subject_key
      ) do nothing`,
      [
        work.automationId,
        rule.evaluator_version_id,
        work.traceId,
        `${work.traceId}:${work.spanId ?? "trace"}:${rule.evaluator_version_id}`,
        work.spanId,
        rule.id,
        work.executionId,
      ],
    );
  }
}

async function storeContent(
  pool: Pool,
  writer: ObjectTextWriter,
  retentionDays: number,
  contentKind: string,
  body: string,
): Promise<string> {
  const contentId = randomUUID();
  const createdAt = new Date();
  const objectKey = [
    "evaluation",
    "online",
    String(createdAt.getUTCFullYear()),
    String(createdAt.getUTCMonth() + 1).padStart(2, "0"),
    String(createdAt.getUTCDate()).padStart(2, "0"),
    `${contentId}.json`,
  ].join("/");
  await writer.putText(objectKey, body, "application/json");
  await pool.query(
    `insert into content_objects (
      content_id, object_key, owner_app, content_kind, media_type,
      capture_mode, size_bytes, sha256, redaction_rule_version,
      encryption, status, expires_at
    ) values (
      $1, $2, 'runprism-evaluation', $3, 'application/json', 'full',
      $4, $5, 'judge-v1', 'deployment-managed', 'available', $6
    )`,
    [
      contentId,
      objectKey,
      contentKind,
      Buffer.byteLength(body),
      createHash("sha256").update(body).digest("hex"),
      new Date(
        createdAt.getTime() + retentionDays * 24 * 60 * 60 * 1000,
      ),
    ],
  );
  return contentId;
}

async function enqueueAutomation(
  pool: Pool,
  automation: AutomationScanRow,
  now: Date,
): Promise<number> {
  const selector = automation.selector as Selector;
  const values: unknown[] = [automation.last_scan_at, now];
  const conditions = [
    "t.sealed_at > $1",
    "t.sealed_at <= $2",
    "t.ingest_state = 'sealed_complete'",
  ];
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
  if (selector.credentialKind !== undefined) {
    values.push(selector.credentialKind);
    conditions.push(`exists (select 1 from trace_ownership o where o.trace_id = t.trace_id and o.credential_kind = $${values.length})`);
  }
  const spanSelector = automation.span_selector as SpanSelector;
  if (automation.target_type === "span") {
    for (const [column, value] of [
      ["s.span_type", spanSelector.spanType],
      ["s.name", spanSelector.name],
      ["s.status", spanSelector.status],
    ] as const) {
      if (value !== undefined) {
        values.push(value);
        conditions.push(`${column} = $${values.length}`);
      }
    }
  }
  values.push(1000);
  const traces = await pool.query<{
    trace_id: string;
    span_id: string | null;
    sealed_at: Date;
  }>(
    `select
       t.trace_id,
       ${automation.target_type === "span" ? "s.span_id" : "null::text"} as span_id,
       t.sealed_at
     from traces t
     ${
       automation.target_type === "span"
         ? "join spans s on s.trace_id = t.trace_id"
         : ""
     }
     where ${conditions.join(" and ")}
     order by t.sealed_at asc, t.trace_id
     limit $${values.length}`,
    values,
  );
  let queued = 0;
  let scannedThrough = automation.last_scan_at;
  for (const trace of traces.rows) {
    scannedThrough =
      trace.sealed_at > scannedThrough ? trace.sealed_at : scannedThrough;
    const subjectKey =
      trace.span_id === null
        ? trace.trace_id
        : `${trace.trace_id}:${trace.span_id}`;
    if (!sampled(automation.id, subjectKey, automation.sample_rate)) {
      continue;
    }
    const inserted = await pool.query(
      `insert into evaluation_automation_executions (
        project_id, automation_id, evaluator_version_id, trace_id, span_id,
        subject_key, trigger_source
      )
      select
        a.project_id, a.id, a.evaluator_version_id, $2, $3, $4, 'online'
      from evaluation_automations a
      where a.id = $1
      on conflict (
        automation_id, evaluator_version_id, subject_key
      ) do nothing`,
      [automation.id, trace.trace_id, trace.span_id, subjectKey],
    );
    queued += inserted.rowCount ?? 0;
  }
  await pool.query(
    `update evaluation_automations set
      last_scan_at = case when $2 > last_scan_at then $2 else last_scan_at end
     where id = $1`,
    [automation.id, traces.rows.length === 0 ? now : scannedThrough],
  );
  return queued;
}

function sampled(
  automationId: string,
  traceId: string,
  sampleRate: number,
): boolean {
  if (sampleRate >= 1) {
    return true;
  }
  if (sampleRate <= 0) {
    return false;
  }
  const digest = createHash("sha256")
    .update(`${automationId}:${traceId}`)
    .digest();
  return digest.readUInt32BE(0) / 0x1_0000_0000 < sampleRate;
}

function mapWork(row: OnlineEvaluationWorkRow): OnlineEvaluationWork {
  return {
    executionId: row.id,
    automationId: row.automation_id,
    evaluatorVersionId: row.evaluator_version_id,
    traceId: row.trace_id,
    spanId: row.span_id,
    trigger: row.trigger_source,
    scoreConfigId: row.score_config_id,
    passThreshold: row.pass_threshold,
    evaluator: {
      name: row.name,
      version: row.version,
      kind: row.kind,
      config: row.config,
    } as EvaluatorDefinition,
  };
}

interface Selector {
  credentialKind?: "project_token" | "browser";
  appName?: string;
  promptVersion?: string;
  serviceVersion?: string;
  environment?: string;
  runStatus?: string;
}

interface SpanSelector {
  spanType?: string;
  name?: string;
  status?: string;
}

interface AutomationScanRow {
  id: string;
  selector: unknown;
  target_type: "trace" | "span";
  span_selector: unknown;
  sample_rate: number;
  last_scan_at: Date;
}

interface OnlineEvaluationWorkRow {
  id: string;
  automation_id: string;
  evaluator_version_id: string;
  trace_id: string;
  span_id: string | null;
  trigger_source: "online" | "backfill" | "deep_review";
  name: string;
  version: number;
  kind: EvaluatorDefinition["kind"];
  config: unknown;
  score_config_id: string | null;
  pass_threshold: number;
}

interface DeepReviewRuleRow {
  id: string;
  evaluator_version_id: string;
  sample_rate: number;
}

interface TargetRow {
  input_content_ref: string | null;
  output_content_ref: string | null;
  duration_ms: string | null;
  cost_micros: string | null;
  tool_error_count: number | null;
  step_count: number | null;
  trajectory: unknown;
}

interface ContentRow {
  object_key: string;
  status: string;
  expires_at: Date | null;
}

function numberOrNull(value: string | number | null): number | null {
  return value === null ? null : Number(value);
}

async function onlineJudgeCost(
  pool: Pool,
  provider: string,
  model: string,
  inputTokens: number,
  outputTokens: number,
): Promise<number | null> {
  const at = new Date();
  const result = await pool.query<PriceRow>(
    `select
      input_micros_per_million_tokens,
      output_micros_per_million_tokens,
      cached_input_micros_per_million_tokens
     from price_versions
     where lower(provider) = lower($1)
       and model_pattern = $2
       and pricing_tier = $3
       and currency = 'USD'
       and effective_from <= $4
       and (effective_to is null or effective_to > $4)
     order by effective_from desc
     limit 1`,
    [provider, model, pricingTier(provider, at), at],
  );
  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }
  return Number(
    calculateCostMicros({
      inputTokens,
      outputTokens,
      price: {
        inputMicrosPerMillionTokens: BigInt(
          row.input_micros_per_million_tokens,
        ),
        outputMicrosPerMillionTokens: BigInt(
          row.output_micros_per_million_tokens,
        ),
        cachedInputMicrosPerMillionTokens: BigInt(
          row.cached_input_micros_per_million_tokens ?? "0",
        ),
      },
    }),
  );
}

interface PriceRow {
  input_micros_per_million_tokens: string;
  output_micros_per_million_tokens: string;
  cached_input_micros_per_million_tokens: string | null;
}
