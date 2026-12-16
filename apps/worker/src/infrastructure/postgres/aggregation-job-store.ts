import type { Pool, PoolClient } from "pg";

import { extractRuntimeIssueSignals } from "@runprism/contracts";

import type {
  AggregationJobStore,
  AggregationTransaction,
} from "../../application/aggregate-trace-job.js";
import type {
  AggregatedTrace,
  StoredTraceSpan,
} from "../../domain/trace-aggregation.js";
import { calculateCostMicros, pricingTier } from "../../pricing.js";

export function createPostgresAggregationJobStore(
  pool: Pool,
): AggregationJobStore {
  return {
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const transaction = createTransaction(client);
        const result = await work(transaction);
        await client.query("commit");
        return result;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },

    async markFailed(traceId, error) {
      await pool.query(
        `update trace_aggregation_jobs set
          attempt_count = attempt_count + 1,
          state = case
            when attempt_count + 1 >= 5 then 'failed'
            else 'pending'
          end,
          last_error = $2,
          completed_at = case
            when attempt_count + 1 >= 5 then now()
            else null
          end
        where trace_id = $1`,
        [traceId, error.message],
      );
    },
  };
}

function createTransaction(client: PoolClient): AggregationTransaction {
  return {
    async claimNextTraceId() {
      const result = await client.query<{ trace_id: string }>(
        `select trace_id
         from trace_aggregation_jobs
         where state = 'pending' and not_before <= now()
         order by requested_at
         for update skip locked
         limit 1`,
      );
      const traceId = result.rows[0]?.trace_id ?? null;
      if (traceId === null) {
        return null;
      }

      await client.query(
        `update trace_aggregation_jobs set
          state = 'processing',
          started_at = now(),
          attempt_count = attempt_count + 1
        where trace_id = $1`,
        [traceId],
      );
      return traceId;
    },

    async loadSpans(traceId): Promise<StoredTraceSpan[]> {
      const result = await client.query<StoredTraceSpan>(
        `select
          s.trace_id, o.project_id, s.span_id, s.parent_span_id,
          s.service_name, s.service_version,
          s.environment, s.span_type, s.name, s.start_time, s.end_time,
          s.duration_ms, s.status, s.resource_attributes, s.attributes,
          s.input_tokens, s.output_tokens, s.cached_input_tokens, s.cost_micros
        from spans s
        join trace_ownership o on o.trace_id = s.trace_id
        where s.trace_id = $1
        order by s.start_time asc, s.span_id asc`,
        [traceId],
      );
      return result.rows;
    },

    async priceSpans(spans) {
      await priceSpans(client, spans);
    },

    async saveTrace(trace) {
      const previous = await client.query<{ start_time: Date | null }>(
        "select start_time from traces where trace_id = $1",
        [trace.traceId],
      );
      await client.query(
        `insert into traces (
          trace_id, project_id, session_id, root_span_id, app_name, run_name, service_name,
          service_version, environment, task_type, prompt_version,
          eval_case_id, model, run_status, stop_reason, first_span_at,
          last_span_at, start_time, end_time, root_ended_at, duration_ms,
          step_count, llm_call_count, tool_call_count, tool_error_count,
          input_tokens, output_tokens, cost_micros, currency, completeness,
          ingest_state, sealed_at, aggregation_revision, usage_missing_count
        ) values (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
          $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27,
          $28, $29, $30, $31, $32, 1, $33
        )
        on conflict (trace_id) do update set
          session_id = excluded.session_id,
          project_id = excluded.project_id,
          root_span_id = excluded.root_span_id,
          app_name = excluded.app_name,
          run_name = excluded.run_name,
          service_name = excluded.service_name,
          service_version = excluded.service_version,
          environment = excluded.environment,
          task_type = excluded.task_type,
          prompt_version = excluded.prompt_version,
          eval_case_id = excluded.eval_case_id,
          model = excluded.model,
          run_status = excluded.run_status,
          stop_reason = excluded.stop_reason,
          first_span_at = excluded.first_span_at,
          last_span_at = excluded.last_span_at,
          start_time = excluded.start_time,
          end_time = excluded.end_time,
          root_ended_at = excluded.root_ended_at,
          duration_ms = excluded.duration_ms,
          step_count = excluded.step_count,
          llm_call_count = excluded.llm_call_count,
          tool_call_count = excluded.tool_call_count,
          tool_error_count = excluded.tool_error_count,
          usage_missing_count = excluded.usage_missing_count,
          input_tokens = excluded.input_tokens,
          output_tokens = excluded.output_tokens,
          cost_micros = excluded.cost_micros,
          currency = excluded.currency,
          completeness = excluded.completeness,
          ingest_state = excluded.ingest_state,
          sealed_at = excluded.sealed_at,
          aggregation_revision = traces.aggregation_revision + 1`,
        traceValues(trace),
      );
      const affectedBuckets = new Set<number>();
      const previousStart = previous.rows[0]?.start_time;
      if (previousStart !== null && previousStart !== undefined) {
        affectedBuckets.add(startOfHour(previousStart).getTime());
      }
      affectedBuckets.add(startOfHour(trace.startTime).getTime());
      for (const bucket of affectedBuckets) {
        await client.query(
          `insert into trace_metric_rollup_jobs (
            project_id, bucket_start, state, requested_at
          ) values ($1, $2, 'pending', now())
          on conflict (project_id, bucket_start) do update set
            state = 'pending',
            requested_at = now(),
            completed_at = null,
            attempt_count = 0,
            last_error = null`,
          [trace.projectId, new Date(bucket)],
        );
      }
    },

    async syncIssues(trace, spans) {
      await upsertWorkerRuntimeIssues(client, trace, spans);
    },

    async schedule(traceId, notBefore) {
      await client.query(
        `update trace_aggregation_jobs set
          state = 'pending',
          requested_at = least(requested_at, $2),
          not_before = $2,
          completed_at = null
        where trace_id = $1`,
        [traceId, notBefore],
      );
    },

    async complete(traceId) {
      await client.query(
        `update trace_aggregation_jobs set
          state = 'completed',
          completed_at = now(),
          last_error = null
        where trace_id = $1`,
        [traceId],
      );
    },
  };
}

function startOfHour(value: Date): Date {
  const bucket = new Date(value);
  bucket.setUTCMinutes(0, 0, 0);
  return bucket;
}

interface PriceRow {
  id: string;
  input_micros_per_million_tokens: string;
  output_micros_per_million_tokens: string;
  cached_input_micros_per_million_tokens: string | null;
}

async function priceSpans(
  client: PoolClient,
  spans: StoredTraceSpan[],
): Promise<void> {
  for (const span of spans.filter(
    (candidate) => candidate.span_type === "llm.call",
  )) {
    const provider = stringValue(span.attributes["gen_ai.provider.name"]);
    const model = stringValue(span.attributes["gen_ai.request.model"]);
    if (span.input_tokens === null || span.output_tokens === null || provider === null || model === null) {
      continue;
    }

    const tier = pricingTier(provider, span.start_time);
    const result = await client.query<PriceRow>(
      `select
        id,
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
      [provider, model, tier, span.start_time],
    );
    const price = result.rows[0];
    if (price === undefined) {
      continue;
    }

    const costMicros = calculateCostMicros({
      inputTokens: numberValue(span.input_tokens),
      cachedInputTokens: numberValue(span.cached_input_tokens),
      outputTokens: numberValue(span.output_tokens),
      price: {
        inputMicrosPerMillionTokens: BigInt(
          price.input_micros_per_million_tokens,
        ),
        outputMicrosPerMillionTokens: BigInt(
          price.output_micros_per_million_tokens,
        ),
        cachedInputMicrosPerMillionTokens: BigInt(
          price.cached_input_micros_per_million_tokens ??
            price.input_micros_per_million_tokens,
        ),
      },
    });
    await client.query(
      `update spans set
        cost_micros = $3,
        price_version_id = $4
      where trace_id = $1 and span_id = $2`,
      [
        span.trace_id,
        span.span_id,
        costMicros.toString(),
        price.id,
      ],
    );
    span.cost_micros = costMicros.toString();
  }
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function numberValue(value: string | null): number {
  return value === null ? 0 : Number(value);
}

function traceValues(trace: AggregatedTrace): unknown[] {
  return [
    trace.traceId,
    trace.projectId,
    trace.sessionId,
    trace.rootSpanId,
    trace.appName,
    trace.runName,
    trace.serviceName,
    trace.serviceVersion,
    trace.environment,
    trace.taskType,
    trace.promptVersion,
    trace.evalCaseId,
    trace.model,
    trace.runStatus,
    trace.stopReason,
    trace.firstSpanAt,
    trace.lastSpanAt,
    trace.startTime,
    trace.endTime,
    trace.rootEndedAt,
    trace.durationMs,
    trace.stepCount,
    trace.llmCallCount,
    trace.toolCallCount,
    trace.toolErrorCount,
    trace.usageMissingCount > 0 ? null : trace.inputTokens,
    trace.usageMissingCount > 0 ? null : trace.outputTokens,
    trace.costMissingCount > 0 ? null : trace.costMicros,
    "USD",
    trace.completeness,
    trace.ingestState,
    trace.sealedAt,
    trace.usageMissingCount,
  ];
}

async function upsertWorkerRuntimeIssues(
  client: PoolClient,
  trace: AggregatedTrace,
  spans: StoredTraceSpan[],
): Promise<void> {
  const signals = extractRuntimeIssueSignals({
    projectId: trace.projectId,
    traceId: trace.traceId,
    environment: trace.environment,
    appName: trace.appName,
    runName: trace.runName,
    serviceVersion: trace.serviceVersion,
    sessionId: trace.sessionId,
    runStatus: trace.runStatus,
    toolErrorCount: trace.toolErrorCount,
    startTime: trace.startTime,
    spans: spans.map((span) => ({
      spanId: span.span_id,
      spanType: span.span_type,
      name: span.name,
      status: span.status,
      attributes: span.attributes ?? {},
    })),
  });
  if (signals.length === 0) {
    return;
  }

  for (const signal of signals) {
    const issueResult = await client.query<{
      id: string;
      status: string;
      fixed_service_version: string | null;
      verified_at: Date | null;
      suspected_recurrence: boolean;
      inserted: boolean;
    }>(
      `insert into issues (
        project_id, fingerprint, rule_version, signal_source,
        environment, app_name, operation_name, error_type, error_template,
        title, status, first_seen_at, last_seen_at
      ) values (
        $1, $2, $3, 'runtime_failure',
        $4, $5, $6, $7, $8,
        $9, 'new', $10, $10
      )
      on conflict (project_id, environment, fingerprint) do update set
        first_seen_at = least(issues.first_seen_at, excluded.first_seen_at),
        last_seen_at = greatest(issues.last_seen_at, excluded.last_seen_at),
        updated_at = now()
      returning
        id, status, fixed_service_version, verified_at, suspected_recurrence,
        (xmax = 0) as inserted`,
      [
        trace.projectId,
        signal.fingerprint,
        signal.ruleVersion,
        signal.environment,
        signal.appName,
        signal.operationName,
        signal.errorType,
        signal.errorTemplate,
        signal.title,
        trace.startTime,
      ],
    );

    const issue = issueResult.rows[0]!;
    if (issue.inserted) {
      await client.query(
        `insert into issue_events (
          issue_id, project_id, event_type, to_status,
          actor_subject, actor_name, note, metadata
        ) values ($1, $2, 'created', 'new', 'system', 'System', $3, $4::jsonb)`,
        [
          issue.id,
          trace.projectId,
          `Auto-grouped (${signal.ruleVersion})`,
          JSON.stringify({
            traceId: trace.traceId,
            fingerprint: signal.fingerprint,
            ruleVersion: signal.ruleVersion,
          }),
        ],
      );
    }

    await client.query(
      `insert into issue_traces (
        issue_id, project_id, trace_id, failing_span_id, outcome,
        service_version, session_id, trace_started_at
      ) values ($1, $2, $3, $4, $5, $6, $7, $8)
      on conflict (issue_id, trace_id) do update set
        failing_span_id = coalesce(excluded.failing_span_id, issue_traces.failing_span_id),
        outcome = excluded.outcome,
        service_version = excluded.service_version,
        session_id = excluded.session_id,
        trace_started_at = excluded.trace_started_at`,
      [
        issue.id,
        trace.projectId,
        trace.traceId,
        signal.failingSpanId,
        signal.outcome,
        trace.serviceVersion,
        trace.sessionId,
        trace.startTime,
      ],
    );

    if (
      signal.outcome === "failed" &&
      issue.status === "verified" &&
      issue.verified_at !== null &&
      trace.startTime.getTime() > issue.verified_at.getTime()
    ) {
      const sameFixedVersion =
        issue.fixed_service_version !== null &&
        issue.fixed_service_version !== "" &&
        trace.serviceVersion === issue.fixed_service_version;

      if (sameFixedVersion) {
        await client.query(
          `update issues
           set status = 'reopened',
               suspected_recurrence = false,
               updated_at = now()
           where id = $1 and project_id = $2`,
          [issue.id, trace.projectId],
        );
        await client.query(
          `insert into issue_events (
            issue_id, project_id, event_type, from_status, to_status,
            actor_subject, actor_name, note, metadata
          ) values ($1, $2, 'reopened', 'verified', 'reopened', 'system', 'System', $3, $4::jsonb)`,
          [
            issue.id,
            trace.projectId,
            `Recurred on fixed version ${trace.serviceVersion}`,
            JSON.stringify({
              traceId: trace.traceId,
              serviceVersion: trace.serviceVersion,
            }),
          ],
        );
      } else {
        const alreadyLogged = await client.query<{ id: string }>(
          `select id from issue_events
           where issue_id = $1
             and event_type = 'suspected_recurrence'
             and metadata->>'traceId' = $2
           limit 1`,
          [issue.id, trace.traceId],
        );
        if (!issue.suspected_recurrence) {
          await client.query(
            `update issues
             set suspected_recurrence = true,
                 updated_at = now()
             where id = $1 and project_id = $2`,
            [issue.id, trace.projectId],
          );
        }
        if (alreadyLogged.rows.length === 0) {
          await client.query(
            `insert into issue_events (
              issue_id, project_id, event_type, actor_subject, actor_name, note, metadata
            ) values ($1, $2, 'suspected_recurrence', 'system', 'System', $3, $4::jsonb)`,
            [
              issue.id,
              trace.projectId,
              `Matching failure observed on version ${trace.serviceVersion ?? "unknown"} after verification`,
              JSON.stringify({
                traceId: trace.traceId,
                serviceVersion: trace.serviceVersion,
              }),
            ],
          );
        }
      }
    }
  }
}
