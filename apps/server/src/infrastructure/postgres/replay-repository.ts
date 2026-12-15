import type { Pool } from "pg";
import type {
  ReplayRequestSummary,
  ReplayRunRecord,
  ReplayTargetSummary,
} from "@runprism/contracts";

import type { HumanPrincipal } from "../../application/auth.js";
import type {
  ModelPriceRecord,
  NormalizedReplayTargetCreate,
  NormalizedReplayTargetUpdate,
  ReplayRepository,
  ReplayRunInsert,
  StoredReplayTarget,
} from "../../application/replay.js";

interface ReplayTargetRow {
  id: string;
  project_id: string;
  name: string;
  provider: string;
  base_url: string;
  encrypted_api_key: string | null;
  api_key_preview: string | null;
  allowed_models: string[];
  default_model: string;
  daily_request_limit: number;
  daily_budget_micros: string | null;
  traffic_tag: string;
  enabled: boolean;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
  today_request_count: number | string;
  today_cost_micros: string | number;
}

interface ReplayRunRow {
  id: string;
  project_id: string;
  target_id: string | null;
  target_name: string;
  source_trace_id: string | null;
  source_span_id: string | null;
  actor_subject: string;
  actor_name: string;
  traffic_tag: string;
  provider: string;
  base_url: string;
  model: string;
  request_summary: ReplayRequestSummary;
  status: "completed" | "failed";
  error_message: string | null;
  latency_ms: number;
  input_tokens: number | null;
  output_tokens: number | null;
  cached_input_tokens: number | null;
  cost_micros: string | null;
  currency: string;
  finish_reason: string | null;
  created_at: Date;
}

interface PriceVersionRow {
  model_pattern: string;
  currency: string;
  input_micros_per_million_tokens: string;
  output_micros_per_million_tokens: string;
  cached_input_micros_per_million_tokens: string | null;
}

export function createPostgresReplayRepository(pool: Pool): ReplayRepository {
  return {
    async listTargets(projectId, now) {
      const dayStart = startOfUtcDay(now);
      const result = await pool.query<ReplayTargetRow>(
        `${TARGET_SELECT_SQL}
         where t.project_id = $1
         order by t.enabled desc, t.updated_at desc, t.id desc`,
        [projectId, dayStart],
      );
      return result.rows.map(mapTargetSummary);
    },

    async getTarget(projectId, targetId, now) {
      const dayStart = startOfUtcDay(now);
      const result = await pool.query<ReplayTargetRow>(
        `${TARGET_SELECT_SQL}
         where t.project_id = $1 and t.id = $3`,
        [projectId, dayStart, targetId],
      );
      const row = result.rows[0];
      return row === undefined ? null : mapStoredTarget(row);
    },

    async createTarget(projectId, principal: HumanPrincipal, input: NormalizedReplayTargetCreate) {
      const result = await pool.query<ReplayTargetRow>(
        `insert into replay_targets (
          project_id, name, provider, base_url, encrypted_api_key, api_key_preview,
          allowed_models, default_model, daily_request_limit, daily_budget_micros,
          traffic_tag, enabled, created_by_subject, created_by_name
        ) values (
          $1, $2, $3, $4, $5, $6,
          $7::text[], $8, $9, $10,
          $11, $12, $13, $14
        )
        returning
          id, project_id, name, provider, base_url, encrypted_api_key, api_key_preview,
          allowed_models, default_model, daily_request_limit, daily_budget_micros,
          traffic_tag, enabled, created_by_name, created_at, updated_at,
          0::integer as today_request_count,
          0::bigint as today_cost_micros`,
        [
          projectId,
          input.name,
          input.provider,
          input.baseUrl,
          input.encryptedApiKey,
          input.apiKeyPreview,
          input.allowedModels,
          input.defaultModel,
          input.dailyRequestLimit,
          input.dailyBudgetMicros,
          input.trafficTag,
          input.enabled,
          principal.subject,
          principal.displayName,
        ],
      );
      return mapTargetSummary(result.rows[0]!);
    },

    async updateTarget(
      projectId,
      targetId,
      input: NormalizedReplayTargetUpdate,
      now,
    ) {
      const fields: string[] = [];
      const values: unknown[] = [projectId, targetId];
      const push = (column: string, value: unknown, cast = "") => {
        values.push(value);
        fields.push(`${column} = $${values.length}${cast}`);
      };

      if (input.name !== undefined) push("name", input.name);
      if (input.provider !== undefined) push("provider", input.provider);
      if (input.baseUrl !== undefined) push("base_url", input.baseUrl);
      if (input.encryptedApiKey !== undefined) {
        push("encrypted_api_key", input.encryptedApiKey);
      }
      if (input.apiKeyPreview !== undefined) {
        push("api_key_preview", input.apiKeyPreview);
      }
      if (input.allowedModels !== undefined) {
        push("allowed_models", input.allowedModels, "::text[]");
      }
      if (input.defaultModel !== undefined) {
        push("default_model", input.defaultModel);
      }
      if (input.dailyRequestLimit !== undefined) {
        push("daily_request_limit", input.dailyRequestLimit);
      }
      if (input.dailyBudgetMicros !== undefined) {
        push("daily_budget_micros", input.dailyBudgetMicros);
      }
      if (input.trafficTag !== undefined) {
        push("traffic_tag", input.trafficTag);
      }
      if (input.enabled !== undefined) push("enabled", input.enabled);

      if (fields.length > 0) {
        fields.push("updated_at = now()");
        const updated = await pool.query<{ id: string }>(
          `update replay_targets
             set ${fields.join(", ")}
           where project_id = $1 and id = $2
           returning id`,
          values,
        );
        if (updated.rows.length === 0) {
          return null;
        }
      }

      const stored = await this.getTarget(projectId, targetId, now);
      if (stored === null) {
        return null;
      }
      const { encryptedApiKey: _secret, ...summary } = stored;
      return summary;
    },

    async deleteTarget(projectId, targetId) {
      const result = await pool.query<{ id: string }>(
        `delete from replay_targets
         where project_id = $1 and id = $2
         returning id`,
        [projectId, targetId],
      );
      return result.rows.length > 0;
    },

    async recordRun(projectId, input: ReplayRunInsert) {
      const result = await pool.query<ReplayRunRow>(
        `insert into replay_runs (
          project_id, target_id, target_name, source_trace_id, source_span_id,
          actor_subject, actor_name, traffic_tag, provider, base_url, model,
          request_summary, status, error_message, latency_ms, input_tokens,
          output_tokens, cached_input_tokens, cost_micros, currency, finish_reason
        ) values (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9, $10, $11,
          $12::jsonb, $13, $14, $15, $16,
          $17, $18, $19, $20, $21
        )
        returning
          id, project_id, target_id, target_name, source_trace_id, source_span_id,
          actor_subject, actor_name, traffic_tag, provider, base_url, model,
          request_summary, status, error_message, latency_ms, input_tokens,
          output_tokens, cached_input_tokens, cost_micros, currency, finish_reason,
          created_at`,
        [
          projectId,
          input.targetId,
          input.targetName,
          input.sourceTraceId,
          input.sourceSpanId,
          input.actorSubject,
          input.actorName,
          input.trafficTag,
          input.provider,
          input.baseUrl,
          input.model,
          JSON.stringify(input.requestSummary),
          input.status,
          input.errorMessage,
          input.latencyMs,
          input.inputTokens,
          input.outputTokens,
          input.cachedInputTokens,
          input.costMicros,
          input.currency,
          input.finishReason,
        ],
      );
      return mapRun(result.rows[0]!);
    },

    async listRecentRuns(projectId, limit) {
      const result = await pool.query<ReplayRunRow>(
        `select
          id, project_id, target_id, target_name, source_trace_id, source_span_id,
          actor_subject, actor_name, traffic_tag, provider, base_url, model,
          request_summary, status, error_message, latency_ms, input_tokens,
          output_tokens, cached_input_tokens, cost_micros, currency, finish_reason,
          created_at
         from replay_runs
         where project_id = $1
         order by created_at desc, id desc
         limit $2`,
        [projectId, limit],
      );
      return result.rows.map(mapRun);
    },

    async traceExistsInProject(projectId, traceId) {
      const result = await pool.query<{ exists: boolean }>(
        `select exists(
          select 1 from traces where project_id = $1 and trace_id = $2
        ) as exists`,
        [projectId, traceId],
      );
      return result.rows[0]?.exists === true;
    },

    async findModelPrice(provider, model, at): Promise<ModelPriceRecord | null> {
      const result = await pool.query<PriceVersionRow>(
        `select
          model_pattern, currency,
          input_micros_per_million_tokens,
          output_micros_per_million_tokens,
          cached_input_micros_per_million_tokens
         from price_versions
         where lower(provider) = lower($1)
           and effective_from <= $2
           and (effective_to is null or effective_to > $2)
         order by effective_from desc`,
        [provider, at],
      );
      const loweredModel = model.toLowerCase();
      const matched = result.rows.find((row) =>
        matchesModelPattern(row.model_pattern.toLowerCase(), loweredModel),
      );
      if (matched === undefined) {
        return null;
      }
      const inputPrice = BigInt(matched.input_micros_per_million_tokens);
      return {
        currency: matched.currency,
        inputMicrosPerMillionTokens: inputPrice,
        outputMicrosPerMillionTokens: BigInt(
          matched.output_micros_per_million_tokens,
        ),
        cachedInputMicrosPerMillionTokens:
          matched.cached_input_micros_per_million_tokens === null
            ? inputPrice
            : BigInt(matched.cached_input_micros_per_million_tokens),
      };
    },
  };
}

const TARGET_SELECT_SQL = `
  select
    t.id, t.project_id, t.name, t.provider, t.base_url,
    t.encrypted_api_key, t.api_key_preview, t.allowed_models, t.default_model,
    t.daily_request_limit, t.daily_budget_micros, t.traffic_tag, t.enabled,
    t.created_by_name, t.created_at, t.updated_at,
    coalesce(usage.request_count, 0)::integer as today_request_count,
    coalesce(usage.total_cost_micros, 0)::bigint as today_cost_micros
  from replay_targets t
  left join lateral (
    select
      count(*)::integer as request_count,
      coalesce(sum(r.cost_micros), 0)::bigint as total_cost_micros
    from replay_runs r
    where r.project_id = t.project_id
      and r.target_id = t.id
      and r.created_at >= $2
  ) usage on true
`;

function startOfUtcDay(now: Date): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

function mapTargetSummary(row: ReplayTargetRow): ReplayTargetSummary {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    provider: row.provider,
    baseUrl: row.base_url,
    hasApiKey: row.encrypted_api_key !== null,
    apiKeyPreview: row.api_key_preview,
    allowedModels: row.allowed_models,
    defaultModel: row.default_model,
    dailyRequestLimit: row.daily_request_limit,
    dailyBudgetMicros:
      row.daily_budget_micros === null ? null : Number(row.daily_budget_micros),
    todayRequestCount: Number(row.today_request_count),
    todayCostMicros: Number(row.today_cost_micros),
    trafficTag: row.traffic_tag,
    enabled: row.enabled,
    createdByName: row.created_by_name,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function mapStoredTarget(row: ReplayTargetRow): StoredReplayTarget {
  return {
    ...mapTargetSummary(row),
    encryptedApiKey: row.encrypted_api_key,
  };
}

function mapRun(row: ReplayRunRow): ReplayRunRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    targetId: row.target_id,
    targetName: row.target_name,
    sourceTraceId: row.source_trace_id,
    sourceSpanId: row.source_span_id,
    actorSubject: row.actor_subject,
    actorName: row.actor_name,
    trafficTag: row.traffic_tag,
    provider: row.provider,
    baseUrl: row.base_url,
    model: row.model,
    requestSummary: row.request_summary,
    status: row.status,
    errorMessage: row.error_message,
    latencyMs: row.latency_ms,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    cachedInputTokens: row.cached_input_tokens,
    costMicros: row.cost_micros === null ? null : Number(row.cost_micros),
    currency: row.currency,
    finishReason: row.finish_reason,
    createdAt: row.created_at.toISOString(),
  };
}

function matchesModelPattern(pattern: string, model: string): boolean {
  if (pattern === model || pattern === "*") {
    return true;
  }
  if (pattern.endsWith("*")) {
    return model.startsWith(pattern.slice(0, -1));
  }
  return false;
}
