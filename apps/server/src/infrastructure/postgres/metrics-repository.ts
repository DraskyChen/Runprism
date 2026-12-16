import type { Pool } from "pg";

import type {
  MetricEvaluatorQualityRow,
  MetricsRepository,
  NormalizedMetricsQuery,
} from "../../application/metrics.js";
import type {
  MetricQualityRow,
  MetricRollupRow,
} from "@runprism/metrics";

export function createPostgresMetricsRepository(
  pool: Pool,
): MetricsRepository {
  return {
    async load(query) {
      const conditions = [
        "project_id = $1",
        "bucket_start >= $2",
        "bucket_start < $3",
      ];
      const values: unknown[] = [
        query.projectId,
        query.startedAfter,
        query.startedBefore,
      ];
      addFilter(conditions, values, "environment", query.environment);
      addFilter(conditions, values, "app_name", query.appName);
      addFilter(conditions, values, "task_type", query.taskType);
      addFilter(conditions, values, "model", query.model);
      addFilter(conditions, values, "prompt_version", query.promptVersion);
      addFilter(conditions, values, "service_version", query.serviceVersion);
      const qualityConditions = [
        "t.project_id = $1",
        "t.start_time >= $2",
        "t.start_time < $3",
      ];
      const qualityValues: unknown[] = [
        query.projectId,
        query.startedAfter,
        query.startedBefore,
      ];
      addFilter(
        qualityConditions,
        qualityValues,
        "t.environment",
        query.environment,
      );
      addFilter(
        qualityConditions,
        qualityValues,
        "t.app_name",
        query.appName,
      );
      addFilter(
        qualityConditions,
        qualityValues,
        "t.task_type",
        query.taskType,
      );
      addFilter(qualityConditions, qualityValues, "t.model", query.model);
      addFilter(
        qualityConditions,
        qualityValues,
        "t.prompt_version",
        query.promptVersion,
      );
      addFilter(
        qualityConditions,
        qualityValues,
        "t.service_version",
        query.serviceVersion,
      );

      const [result, quality, freshness, unpriced, evaluatorQuality] =
        await Promise.all([
          pool.query<MetricRow>(
            `select
              bucket_start, app_name, environment, task_type, model,
              prompt_version, service_version, run_status, trace_count,
              success_count, failed_count, partial_count, cancelled_count,
              timeout_count, unknown_count, cost_micros, input_tokens,
              output_tokens, tool_call_count, tool_trace_count,
              tool_error_trace_count, duration_count, latency_le_50,
              latency_le_100, latency_le_250, latency_le_500, latency_le_1000,
              latency_le_2000, latency_le_5000, latency_le_10000,
              latency_le_30000, latency_le_60000, latency_le_120000,
              latency_le_300000, latency_le_600000, latency_le_1800000
            from trace_metrics_hourly
            where ${conditions.join(" and ")}
            order by bucket_start asc`,
            values,
          ),
          pool.query<QualityMetricRow>(
            `select
              date_trunc('hour', t.start_time) as bucket_start,
              coalesce(t.app_name, '') as app_name,
              coalesce(t.environment, '') as environment,
              coalesce(t.task_type, '') as task_type,
              coalesce(t.model, '') as model,
              coalesce(t.prompt_version, '') as prompt_version,
              coalesce(t.service_version, '') as service_version,
              count(distinct t.trace_id)::integer as trace_count,
              count(distinct t.trace_id) filter (
                where nf.trace_id is not null
              )::integer as negative_feedback_trace_count,
              count(x.id)::integer as online_evaluation_count,
              count(x.id) filter (where x.passed)::integer
                as passed_evaluation_count,
              count(x.score)::integer as score_count,
              coalesce(sum(x.score), 0)::float8 as score_sum
            from traces t
            left join lateral (
              select f.trace_id
              from feedback f
              where f.trace_id = t.trace_id
                and f.project_id = t.project_id
                and f.type in ('thumbs_down', 'retry', 'abandon')
              limit 1
            ) nf on true
            left join evaluation_automation_executions x
              on x.trace_id = t.trace_id
              and x.project_id = t.project_id
              and x.status = 'completed'
              and x.passed is not null
              and x.trigger_source in ('online', 'backfill')
            where ${qualityConditions.join(" and ")}
            group by
              date_trunc('hour', t.start_time), t.app_name, t.environment,
              t.task_type, t.model, t.prompt_version, t.service_version
            order by bucket_start asc`,
            qualityValues,
          ),
          pool.query<{ latest_bucket: Date | null }>(
            `select max(bucket_start) as latest_bucket
             from trace_metrics_hourly
             where project_id = $1
               and bucket_start >= $2
               and bucket_start < $3`,
            [query.projectId, query.startedAfter, query.startedBefore],
          ),
          pool.query<{ unpriced_llm_call_count: number; usage_missing_call_count: number }>(
            `select count(*) filter (where s.cost_micros is null)::integer as unpriced_llm_call_count,
               count(*) filter (where s.input_tokens is null or s.output_tokens is null)::integer as usage_missing_call_count
             from spans s
             join traces t
               on t.trace_id = s.trace_id
             where ${qualityConditions.join(" and ")}
               and s.span_type = 'llm.call'`,
            qualityValues,
          ),
          pool.query<EvaluatorQualityDbRow>(
            `select
              ev.id as evaluator_version_id,
              ev.name as evaluator_name,
              ev.version as evaluator_version,
              count(distinct x.trace_id)::integer as evaluated_trace_count,
              count(x.id) filter (
                where x.status = 'completed' and x.passed is not null
              )::integer as scored_count,
              count(x.id) filter (
                where x.status = 'completed' and x.passed = true
              )::integer as passed_count,
              count(x.id) filter (
                where x.status = 'failed'
                  or (x.status = 'completed' and x.passed = false)
              )::integer as failed_count,
              count(x.id) filter (
                where x.status = 'unscorable'
              )::integer as unscorable_count,
              count(x.score) filter (
                where x.status = 'completed'
              )::integer as score_count,
              coalesce(
                sum(x.score) filter (where x.status = 'completed'),
                0
              )::float8 as score_sum
            from evaluation_automation_executions x
            join traces t
              on t.trace_id = x.trace_id
              and t.project_id = x.project_id
            join evaluator_versions ev
              on ev.id = x.evaluator_version_id
              and ev.project_id = x.project_id
            where ${qualityConditions.join(" and ")}
              and x.trigger_source in ('online', 'backfill')
              and x.status in ('completed', 'failed', 'unscorable')
            group by ev.id, ev.name, ev.version
            order by failed_count desc, unscorable_count desc, evaluated_trace_count desc, ev.name asc`,
            qualityValues,
          ),
        ]);

      return {
        rows: result.rows.map(mapMetricRow),
        qualityRows: quality.rows.map(mapQualityRow),
        dataThrough:
          freshness.rows[0]?.latest_bucket === null ||
          freshness.rows[0]?.latest_bucket === undefined
            ? null
            : new Date(
                freshness.rows[0].latest_bucket.getTime() +
                  60 * 60 * 1000,
              ),
        unpricedLlmCallCount: unpriced.rows[0]?.unpriced_llm_call_count ?? 0,
        usageMissingCallCount: unpriced.rows[0]?.usage_missing_call_count ?? 0,
        evaluatorQualityRows: evaluatorQuality.rows.map(mapEvaluatorQualityRow),
      };
    },
  };
}

interface MetricRow {
  bucket_start: Date;
  app_name: string;
  environment: string;
  task_type: string;
  model: string;
  prompt_version: string;
  service_version: string;
  run_status: string;
  trace_count: string;
  success_count: string;
  failed_count: string;
  partial_count: string;
  cancelled_count: string;
  timeout_count: string;
  unknown_count: string;
  cost_micros: string;
  input_tokens: string;
  output_tokens: string;
  tool_call_count: string;
  tool_trace_count: string;
  tool_error_trace_count: string;
  duration_count: string;
  latency_le_50: string;
  latency_le_100: string;
  latency_le_250: string;
  latency_le_500: string;
  latency_le_1000: string;
  latency_le_2000: string;
  latency_le_5000: string;
  latency_le_10000: string;
  latency_le_30000: string;
  latency_le_60000: string;
  latency_le_120000: string;
  latency_le_300000: string;
  latency_le_600000: string;
  latency_le_1800000: string;
}

interface QualityMetricRow {
  bucket_start: Date;
  app_name: string;
  environment: string;
  task_type: string;
  model: string;
  prompt_version: string;
  service_version: string;
  trace_count: number;
  negative_feedback_trace_count: number;
  online_evaluation_count: number;
  passed_evaluation_count: number;
  score_count: number;
  score_sum: number;
}

interface EvaluatorQualityDbRow {
  evaluator_version_id: string;
  evaluator_name: string;
  evaluator_version: number;
  evaluated_trace_count: number;
  scored_count: number;
  passed_count: number;
  failed_count: number;
  unscorable_count: number;
  score_count: number;
  score_sum: number;
}

function mapMetricRow(row: MetricRow): MetricRollupRow {
  return {
    bucketStart: row.bucket_start,
    appName: row.app_name,
    environment: row.environment,
    taskType: row.task_type,
    model: row.model,
    promptVersion: row.prompt_version,
    serviceVersion: row.service_version,
    runStatus: row.run_status,
    traceCount: Number(row.trace_count),
    successCount: Number(row.success_count),
    failedCount: Number(row.failed_count),
    partialCount: Number(row.partial_count),
    cancelledCount: Number(row.cancelled_count),
    timeoutCount: Number(row.timeout_count),
    unknownCount: Number(row.unknown_count),
    costMicros: Number(row.cost_micros),
    inputTokens: Number(row.input_tokens),
    outputTokens: Number(row.output_tokens),
    toolCallCount: Number(row.tool_call_count),
    toolTraceCount: Number(row.tool_trace_count),
    toolErrorTraceCount: Number(row.tool_error_trace_count),
    durationCount: Number(row.duration_count),
    latencyLe50: Number(row.latency_le_50),
    latencyLe100: Number(row.latency_le_100),
    latencyLe250: Number(row.latency_le_250),
    latencyLe500: Number(row.latency_le_500),
    latencyLe1000: Number(row.latency_le_1000),
    latencyLe2000: Number(row.latency_le_2000),
    latencyLe5000: Number(row.latency_le_5000),
    latencyLe10000: Number(row.latency_le_10000),
    latencyLe30000: Number(row.latency_le_30000),
    latencyLe60000: Number(row.latency_le_60000),
    latencyLe120000: Number(row.latency_le_120000),
    latencyLe300000: Number(row.latency_le_300000),
    latencyLe600000: Number(row.latency_le_600000),
    latencyLe1800000: Number(row.latency_le_1800000),
  };
}

function mapQualityRow(row: QualityMetricRow): MetricQualityRow {
  return {
    bucketStart: row.bucket_start,
    appName: row.app_name,
    environment: row.environment,
    taskType: row.task_type,
    model: row.model,
    promptVersion: row.prompt_version,
    serviceVersion: row.service_version,
    traceCount: Number(row.trace_count),
    negativeFeedbackTraceCount: Number(row.negative_feedback_trace_count),
    onlineEvaluationCount: Number(row.online_evaluation_count),
    passedEvaluationCount: Number(row.passed_evaluation_count),
    scoreCount: Number(row.score_count),
    scoreSum: Number(row.score_sum),
  };
}

function mapEvaluatorQualityRow(
  row: EvaluatorQualityDbRow,
): MetricEvaluatorQualityRow {
  return {
    evaluatorVersionId: row.evaluator_version_id,
    evaluatorName: row.evaluator_name,
    evaluatorVersion: Number(row.evaluator_version),
    evaluatedTraceCount: Number(row.evaluated_trace_count),
    scoredCount: Number(row.scored_count),
    passedCount: Number(row.passed_count),
    failedCount: Number(row.failed_count),
    unscorableCount: Number(row.unscorable_count),
    scoreCount: Number(row.score_count),
    scoreSum: Number(row.score_sum),
  };
}

function addFilter(
  conditions: string[],
  values: unknown[],
  column: string,
  value: string | undefined,
): void {
  if (value === undefined) {
    return;
  }
  values.push(value);
  conditions.push(`${column} = $${values.length}`);
}
