import type { AlertMetric } from "@runprism/alerts";
import type { Pool, PoolClient } from "pg";

import type {
  AlertEvaluationStore,
  AlertEvaluationTransaction,
  AlertMetricResult,
  WorkerAlertRule,
} from "../../application/alert-evaluation.js";
import type {
  AlertNotificationStore,
  AlertNotificationWork,
} from "../../application/alert-notification.js";

export function createPostgresAlertEvaluationStore(
  pool: Pool,
): AlertEvaluationStore {
  return {
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const result = await work(createEvaluationTransaction(client));
        await client.query("commit");
        return result;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },

    async markRuleFailed(ruleId, now, error) {
      await pool.query(
        `update alert_rules set
          last_evaluated_at = $2,
          last_evaluation_error = $3,
          next_evaluation_at = $2::timestamptz + interval '1 minute'
        where id = $1`,
        [ruleId, now, error.message.slice(0, 1000)],
      );
    },
  };
}

export function createPostgresAlertNotificationStore(
  pool: Pool,
): AlertNotificationStore {
  return {
    async claimNextNotification(now) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const result = await client.query<NotificationWorkRow>(
          `select
            e.id as event_id, r.name as rule_name, e.project_id,
            p.name as project_name, e.state, r.metric, r.comparison,
            e.threshold, e.observed_value, e.window_start, e.window_end,
            r.environment, e.sample_trace_ids,
            e.notification_attempt_count, c.encrypted_config,
            c.enabled as notification_enabled
          from alert_events e
          join alert_rules r on r.id = e.rule_id
          join projects p on p.id = e.project_id
          left join alert_notification_configs c
            on c.project_id = e.project_id
          where e.notification_status = 'pending'
            and e.next_notification_at <= $1
          order by e.next_notification_at, e.id
          for update of e skip locked
          limit 1`,
          [now],
        );
        const row = result.rows[0];
        if (row === undefined) {
          await client.query("commit");
          return null;
        }
        await client.query(
          `update alert_events set
            next_notification_at = $2::timestamptz + interval '1 minute'
          where id = $1`,
          [row.event_id, now],
        );
        await client.query("commit");
        return {
          eventId: row.event_id,
          ruleName: row.rule_name,
          projectId: row.project_id,
          projectName: row.project_name,
          state: row.state,
          metric: row.metric,
          comparison: row.comparison,
          threshold: row.threshold,
          observedValue: row.observed_value,
          windowStart: row.window_start,
          windowEnd: row.window_end,
          environment: row.environment,
          sampleTraceIds: arrayOfStrings(row.sample_trace_ids),
          attemptCount: row.notification_attempt_count,
          encryptedNotificationConfig: row.encrypted_config,
          notificationEnabled: row.notification_enabled,
        };
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },

    async completeNotification(eventId, projectId, now) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query(
          `update alert_events set
            notification_status = 'sent',
            notification_attempt_count = notification_attempt_count + 1,
            notified_at = $2,
            last_error = null
          where id = $1`,
          [eventId, now],
        );
        await client.query(
          `update alert_notification_configs set
            last_delivery_at = $2,
            last_error = null,
            last_error_at = null
          where project_id = $1`,
          [projectId, now],
        );
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },

    async failNotification(
      eventId,
      projectId,
      now,
      error,
      finalAttempt,
    ) {
      const message = error.message.slice(0, 1000);
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query(
          `update alert_events set
            notification_status = $3,
            notification_attempt_count = notification_attempt_count + 1,
            next_notification_at = $2::timestamptz + make_interval(
              mins => case notification_attempt_count
                when 0 then 1
                when 1 then 5
                when 2 then 15
                else 60
              end
            ),
            last_error = $4
          where id = $1`,
          [eventId, now, finalAttempt ? "failed" : "pending", message],
        );
        await client.query(
          `update alert_notification_configs set
            last_error = $2,
            last_error_at = $3
          where project_id = $1`,
          [projectId, message, now],
        );
        await client.query("commit");
      } catch (writeError) {
        await client.query("rollback");
        throw writeError;
      } finally {
        client.release();
      }
    },
  };
}

function createEvaluationTransaction(
  client: PoolClient,
): AlertEvaluationTransaction {
  return {
    async claimNextRule(now) {
      const result = await client.query<EvaluationRuleRow>(
        `select
          r.id, r.project_id, p.name as project_name, r.name, r.metric,
          r.comparison, r.threshold, r.window_minutes, r.app_name,
          r.environment, r.task_type, c.encrypted_config
        from alert_rules r
        join projects p on p.id = r.project_id
        left join alert_notification_configs c on c.project_id = r.project_id
        where r.enabled and r.next_evaluation_at <= $1
        order by r.next_evaluation_at, r.id
        for update of r skip locked
        limit 1`,
        [now],
      );
      const row = result.rows[0];
      return row === undefined
        ? null
        : {
            ruleId: row.id,
            projectId: row.project_id,
            projectName: row.project_name,
            name: row.name,
            metric: row.metric,
            comparison: row.comparison,
            threshold: row.threshold,
            windowMinutes: row.window_minutes,
            appName: row.app_name,
            environment: row.environment,
            taskType: row.task_type,
            encryptedNotificationConfig: row.encrypted_config,
          };
    },

    async evaluateRule(rule, now) {
      return evaluateRule(client, rule, now);
    },

    async hasFiringEvent(ruleId) {
      const result = await client.query(
        `select 1 from alert_events
         where rule_id = $1 and state = 'firing'
         limit 1`,
        [ruleId],
      );
      return (result.rowCount ?? 0) > 0;
    },

    async createFiringEvent(rule, result, now) {
      await client.query(
        `insert into alert_events (
          project_id, rule_id, state, window_start, window_end,
          observed_value, threshold, sample_trace_ids,
          notification_status, next_notification_at, created_at
        ) values ($1, $2, 'firing', $3, $4, $5, $6, $7, 'pending', $8, $8)`,
        [
          rule.projectId,
          rule.ruleId,
          result.windowStart,
          result.windowEnd,
          result.value,
          rule.threshold,
          JSON.stringify(result.sampleTraceIds),
          now,
        ],
      );
    },

    async resolveEvent(rule, result, now) {
      await client.query(
        `update alert_events set
          state = 'resolved',
          window_start = $2,
          window_end = $3,
          observed_value = $4,
          threshold = $5,
          sample_trace_ids = $6,
          notification_status = 'pending',
          notification_attempt_count = 0,
          next_notification_at = $7,
          resolved_at = $7,
          notified_at = null,
          last_error = null
        where rule_id = $1 and state = 'firing'`,
        [
          rule.ruleId,
          result.windowStart,
          result.windowEnd,
          result.value,
          rule.threshold,
          JSON.stringify(result.sampleTraceIds),
          now,
        ],
      );
    },

    async completeRule(ruleId, now, intervalMs) {
      await client.query(
        `update alert_rules set
          last_evaluated_at = $2,
          last_evaluation_error = null,
          next_evaluation_at = $3
        where id = $1`,
        [ruleId, now, new Date(now.getTime() + intervalMs)],
      );
    },
  };
}

async function evaluateRule(
  client: PoolClient,
  rule: WorkerAlertRule,
  now: Date,
): Promise<AlertMetricResult> {
  const windowStart = new Date(
    now.getTime() - rule.windowMinutes * 60 * 1000,
  );
  const params: unknown[] = [rule.projectId, windowStart, now];
  const filters: string[] = [];
  for (const [column, value] of [
    ["t.app_name", rule.appName],
    ["t.environment", rule.environment],
    ["t.task_type", rule.taskType],
  ] as const) {
    if (value !== null) {
      params.push(value);
      filters.push(`${column} = $${params.length}`);
    }
  }
  const where = [
    "t.project_id = $1",
    "t.start_time >= $2",
    "t.start_time < $3",
    ...filters,
  ].join(" and ");
  const value = await metricValue(
    client,
    rule.metric,
    rule.windowMinutes,
    where,
    params,
  );
  const sampleTraceIds = await loadSampleTraceIds(
    client,
    rule.metric,
    where,
    params,
  );
  return { value, sampleTraceIds, windowStart, windowEnd: now };
}

async function metricValue(
  client: PoolClient,
  metric: AlertMetric,
  windowMinutes: number,
  where: string,
  params: unknown[],
): Promise<number | null> {
  if (metric === "failure_rate") {
    const result = await client.query<{ value: number | null }>(
      `select
        case when count(*) = 0 then null
        else (
          count(*) filter (
            where t.run_status in ('failed', 'timeout')
          )::double precision / count(*)::double precision
        ) end as value
       from traces t
       where ${where}`,
      params,
    );
    return nullableNumber(result.rows[0]?.value);
  }
  if (metric === "p95_latency_ms") {
    const result = await client.query<{ value: number | null }>(
      `select percentile_cont(0.95) within group (order by t.duration_ms)
         as value
       from traces t
       where ${where} and t.duration_ms is not null`,
      params,
    );
    return nullableNumber(result.rows[0]?.value);
  }
  if (metric === "cost_micros_per_hour") {
    const result = await client.query<{ value: string | null }>(
      `select
        case when count(*) = 0 then null
        else (
          coalesce(sum(t.cost_micros), 0)::double precision
          * 60.0 / $4::double precision
        ) end as value
       from traces t
       where ${where}`,
      [...params, windowMinutes],
    );
    return nullableNumber(result.rows[0]?.value);
  }
  const result = await client.query<{ value: number | null }>(
    `select
      case when count(*) = 0 then null
      else (
        count(*) filter (
          where coalesce((s.value->>'pass')::boolean, false)
        )::double precision / count(*)::double precision
      ) end as value
     from scores s
     join traces t on t.trace_id = s.trace_id
     where ${where}
       and s.created_at >= $2 and s.created_at < $3
       and s.evaluation_automation_id is not null`,
    params,
  );
  return nullableNumber(result.rows[0]?.value);
}

async function loadSampleTraceIds(
  client: PoolClient,
  metric: AlertMetric,
  where: string,
  params: unknown[],
): Promise<string[]> {
  const failedOnly =
    metric === "failure_rate"
      ? " and t.run_status in ('failed', 'timeout')"
      : "";
  const result = await client.query<{ trace_id: string }>(
    `select t.trace_id
     from traces t
     where ${where}${failedOnly}
     group by t.trace_id
     order by max(t.start_time) desc
     limit 3`,
    params,
  );
  return result.rows.map((row) => row.trace_id);
}

function nullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function arrayOfStrings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

interface EvaluationRuleRow {
  id: string;
  project_id: string;
  project_name: string;
  name: string;
  metric: AlertMetric;
  comparison: WorkerAlertRule["comparison"];
  threshold: number;
  window_minutes: number;
  app_name: string | null;
  environment: string | null;
  task_type: string | null;
  encrypted_config: string | null;
}

interface NotificationWorkRow {
  event_id: string;
  rule_name: string;
  project_id: string;
  project_name: string;
  state: AlertNotificationWork["state"];
  metric: AlertMetric;
  comparison: AlertNotificationWork["comparison"];
  threshold: number;
  observed_value: number;
  window_start: Date;
  window_end: Date;
  environment: string | null;
  sample_trace_ids: unknown;
  notification_attempt_count: number;
  encrypted_config: string | null;
  notification_enabled: boolean | null;
}
