import type {
  AlertNotificationConfig,
  AlertOverview,
  AlertRule,
} from "@runprism/contracts";
import type { Pool } from "pg";

import type {
  AlertRepository,
  NormalizedAlertRule,
} from "../../application/alerts.js";

export function createPostgresAlertRepository(pool: Pool): AlertRepository {
  return {
    async projectExists(projectId) {
      const result = await pool.query("select 1 from projects where id = $1", [
        projectId,
      ]);
      return (result.rowCount ?? 0) > 0;
    },

    async listRules(projectId) {
      const result = await pool.query<AlertRuleRow>(
        `${alertRuleSelect}
         where project_id = $1
         order by created_at desc, id desc`,
        [projectId],
      );
      return result.rows.map(mapAlertRule);
    },

    async getRule(projectId, ruleId) {
      const result = await pool.query<AlertRuleRow>(
        `${alertRuleSelect}
         where project_id = $1 and id = $2`,
        [projectId, ruleId],
      );
      const row = result.rows[0];
      return row === undefined ? null : mapAlertRule(row);
    },

    async createRule(projectId, principal, input, now) {
      try {
        const result = await pool.query<AlertRuleRow>(
          `insert into alert_rules (
            project_id, name, metric, comparison, threshold, window_minutes,
            app_name, environment, task_type, enabled, next_evaluation_at,
            created_by_subject, created_by_name, created_at, updated_at
          ) values (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $11, $11
          )
          returning ${alertRuleColumns}`,
          [
            projectId,
            input.name,
            input.metric,
            input.comparison,
            input.threshold,
            input.windowMinutes,
            input.appName,
            input.environment,
            input.taskType,
            input.enabled,
            now,
            principal.subject,
            principal.displayName,
          ],
        );
        const row = result.rows[0];
        return row === undefined ? null : mapAlertRule(row);
      } catch (error) {
        if (isUniqueViolation(error)) {
          return null;
        }
        throw error;
      }
    },

    async updateRule(projectId, ruleId, input, now) {
      try {
        const result = await pool.query<AlertRuleRow>(
          `update alert_rules set
            name = $3, metric = $4, comparison = $5, threshold = $6,
            window_minutes = $7, app_name = $8, environment = $9,
            task_type = $10, enabled = $11, next_evaluation_at = $12,
            updated_at = $12
          where project_id = $1 and id = $2
          returning ${alertRuleColumns}`,
          [
            projectId,
            ruleId,
            input.name,
            input.metric,
            input.comparison,
            input.threshold,
            input.windowMinutes,
            input.appName,
            input.environment,
            input.taskType,
            input.enabled,
            now,
          ],
        );
        const row = result.rows[0];
        return row === undefined ? null : mapAlertRule(row);
      } catch (error) {
        if (isUniqueViolation(error)) {
          return null;
        }
        throw error;
      }
    },

    async deleteRule(projectId, ruleId) {
      const result = await pool.query(
        "delete from alert_rules where project_id = $1 and id = $2",
        [projectId, ruleId],
      );
      return (result.rowCount ?? 0) > 0;
    },

    async getNotificationConfig(projectId) {
      const result = await pool.query<NotificationRow>(
        `select project_id, webhook_domain, enabled, last_delivery_at,
                last_error, last_error_at
         from alert_notification_configs
         where project_id = $1`,
        [projectId],
      );
      const row = result.rows[0];
      return row === undefined
        ? {
            configured: false,
            enabled: false,
            webhookDomain: null,
            lastDeliveryAt: null,
            lastError: null,
            lastErrorAt: null,
          }
        : {
            configured: true,
            enabled: row.enabled,
            webhookDomain: row.webhook_domain,
            lastDeliveryAt: row.last_delivery_at?.toISOString() ?? null,
            lastError: row.last_error,
            lastErrorAt: row.last_error_at?.toISOString() ?? null,
          };
    },

    async setNotificationConfig(
      projectId,
      principal,
      encryptedConfig,
      webhookDomain,
      enabled,
      now,
    ) {
      const result = await pool.query<NotificationRow>(
        `insert into alert_notification_configs (
          project_id, encrypted_config, webhook_domain, enabled,
          updated_by_subject, updated_by_name, updated_at
        ) values ($1, $2, $3, $4, $5, $6, $7)
        on conflict (project_id) do update set
          encrypted_config = excluded.encrypted_config,
          webhook_domain = excluded.webhook_domain,
          enabled = excluded.enabled,
          updated_by_subject = excluded.updated_by_subject,
          updated_by_name = excluded.updated_by_name,
          updated_at = excluded.updated_at,
          last_error = null,
          last_error_at = null
        returning project_id, webhook_domain, enabled, last_delivery_at,
                  last_error, last_error_at`,
        [
          projectId,
          encryptedConfig,
          webhookDomain,
          enabled,
          principal.subject,
          principal.displayName,
          now,
        ],
      );
      const row = result.rows[0];
      if (row === undefined) {
        throw new Error("Alert notification configuration was not saved");
      }
      return {
        configured: true,
        enabled: row.enabled,
        webhookDomain: row.webhook_domain,
        lastDeliveryAt: row.last_delivery_at?.toISOString() ?? null,
        lastError: row.last_error,
        lastErrorAt: row.last_error_at?.toISOString() ?? null,
      } satisfies AlertNotificationConfig;
    },

    async listRecentEvents(projectId, limit) {
      const result = await pool.query<AlertEventRow>(
        `select
          e.id as event_id, e.rule_id, r.name as rule_name, e.state,
          e.window_start, e.window_end, e.observed_value, e.threshold,
          e.sample_trace_ids, e.notification_status, e.last_error,
          e.created_at, e.resolved_at, e.notified_at
         from alert_events e
         join alert_rules r on r.id = e.rule_id
         where e.project_id = $1
         order by e.created_at desc, e.id desc
         limit $2`,
        [projectId, limit],
      );
      return result.rows.map(mapAlertEvent);
    },
  };
}

const alertRuleColumns = `id, project_id, name, metric, comparison, threshold,
  window_minutes, app_name, environment, task_type, enabled,
  last_evaluated_at, last_evaluation_error,
  created_by_name, created_at, updated_at`;
const alertRuleSelect = `select ${alertRuleColumns} from alert_rules`;

interface AlertRuleRow {
  id: string;
  project_id: string;
  name: string;
  metric: AlertRule["metric"];
  comparison: AlertRule["comparison"];
  threshold: number;
  window_minutes: number;
  app_name: string | null;
  environment: AlertRule["environment"];
  task_type: string | null;
  enabled: boolean;
  last_evaluated_at: Date | null;
  last_evaluation_error: string | null;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
}

interface NotificationRow {
  project_id: string;
  webhook_domain: string;
  enabled: boolean;
  last_delivery_at: Date | null;
  last_error: string | null;
  last_error_at: Date | null;
}

interface AlertEventRow {
  event_id: string;
  rule_id: string;
  rule_name: string;
  state: AlertOverview["events"][number]["state"];
  window_start: Date;
  window_end: Date;
  observed_value: number;
  threshold: number;
  sample_trace_ids: string[];
  notification_status: AlertOverview["events"][number]["notificationStatus"];
  last_error: string | null;
  created_at: Date;
  resolved_at: Date | null;
  notified_at: Date | null;
}

function mapAlertRule(row: AlertRuleRow): AlertRule {
  return {
    ruleId: row.id,
    projectId: row.project_id,
    name: row.name,
    metric: row.metric,
    comparison: row.comparison,
    threshold: row.threshold,
    windowMinutes: row.window_minutes,
    appName: row.app_name,
    environment: row.environment,
    taskType: row.task_type,
    enabled: row.enabled,
    lastEvaluatedAt: row.last_evaluated_at?.toISOString() ?? null,
    lastEvaluationError: row.last_evaluation_error,
    createdBy: row.created_by_name,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function mapAlertEvent(
  row: AlertEventRow,
): AlertOverview["events"][number] {
  return {
    eventId: row.event_id,
    ruleId: row.rule_id,
    ruleName: row.rule_name,
    state: row.state,
    windowStart: row.window_start.toISOString(),
    windowEnd: row.window_end.toISOString(),
    observedValue: row.observed_value,
    threshold: row.threshold,
    sampleTraceIds: Array.isArray(row.sample_trace_ids)
      ? row.sample_trace_ids.filter(
          (traceId): traceId is string => typeof traceId === "string",
        )
      : [],
    notificationStatus: row.notification_status,
    lastError: row.last_error,
    createdAt: row.created_at.toISOString(),
    resolvedAt: row.resolved_at?.toISOString() ?? null,
    notifiedAt: row.notified_at?.toISOString() ?? null,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23505"
  );
}
