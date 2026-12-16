import type { Pool } from "pg";
import type {
  BrowserIngestRepository,
  BrowserKeyRecord,
} from "../../application/browser-ingest.js";
export function createPostgresBrowserIngestRepository(
  pool: Pool,
): BrowserIngestRepository {
  return {
    async issue(projectId, input, keyHash, subject) {
      const result = await pool.query(
        `insert into browser_ingest_keys (project_id, name, key_hash, origins, app_name, environment, content_enabled,
        requests_per_minute, bytes_per_day, content_bytes_per_day, expires_at, created_by)
        select id, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12 from projects where id = $1 returning *`,
        [
          projectId,
          input.name,
          keyHash,
          input.origins,
          input.appName,
          input.environment,
          input.contentEnabled,
          input.requestsPerMinute,
          input.bytesPerDay,
          input.contentBytesPerDay,
          input.expiresAt,
          subject,
        ],
      );
      return result.rows[0] === undefined ? null : map(result.rows[0]);
    },
    async list(projectId) {
      return (
        await pool.query(
          "select * from browser_ingest_keys where project_id = $1 order by created_at desc",
          [projectId],
        )
      ).rows.map(map);
    },
    async revoke(projectId, id) {
      return (
        ((
          await pool.query(
            "update browser_ingest_keys set revoked_at = now() where project_id = $1 and id = $2 and revoked_at is null",
            [projectId, id],
          )
        ).rowCount ?? 0) > 0
      );
    },
    async authenticate(keyHash) {
      const result = await pool.query(
        "select * from browser_ingest_keys where key_hash = $1 and revoked_at is null and expires_at > now()",
        [keyHash],
      );
      return result.rows[0] === undefined ? null : map(result.rows[0]);
    },
    async hasOrigin(origin) {
      return (
        ((
          await pool.query(
            "select 1 from browser_ingest_keys where $1 = any(origins) and revoked_at is null and expires_at > now() limit 1",
            [origin],
          )
        ).rowCount ?? 0) > 0
      );
    },
    async policy(projectId, environment) {
      const row = (
        await pool.query(
          "select capture_mode, sample_rate, version from project_capture_policies where project_id = $1 and environment = $2",
          [projectId, environment],
        )
      ).rows[0];
      return row === undefined
        ? null
        : {
            captureMode: row.capture_mode,
            sampleRate: row.sample_rate,
            version: row.version,
          };
    },
    async reserve(key, ipHash, bytes, contentBytes, requests = 1) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        // Stable lock ordering prevents deadlocks between keys sharing a project or IP.
        const identities = [
          `key:${key.id}`,
          `project:${key.projectId}`,
          `ip:${ipHash}`,
        ].sort();
        for (const identity of identities)
          await client.query(
            "select pg_advisory_xact_lock(hashtextextended($1, 0))",
            [identity],
          );
        for (const identity of identities) {
          const project = identity.startsWith("project:");
          const ip = identity.startsWith("ip:");
          const requestLimit = project
            ? 1200
            : ip
              ? 300
              : key.requestsPerMinute;
          const byteLimit = project
            ? 268435456
            : ip
              ? 134217728
              : key.bytesPerDay;
          const contentLimit = project
            ? 52428800
            : ip
              ? 26214400
              : key.contentBytesPerDay;
          const minute = await client.query(
            `insert into browser_ingest_usage (identity, window_start, requests)
            values ($1, date_trunc('minute', now()), $2) on conflict (identity, window_start) do update set requests = browser_ingest_usage.requests + excluded.requests
            returning requests`,
            [`minute:${identity}`, requests],
          );
          const day = await client.query(
            `insert into browser_ingest_usage (identity, window_start, bytes, content_bytes)
            values ($1, date_trunc('day', now()), $2, $3) on conflict (identity, window_start) do update set bytes = browser_ingest_usage.bytes + excluded.bytes,
            content_bytes = browser_ingest_usage.content_bytes + excluded.content_bytes returning bytes, content_bytes`,
            [`day:${identity}`, bytes, contentBytes],
          );
          if (
            Number(minute.rows[0].requests) > requestLimit ||
            Number(day.rows[0].bytes) > byteLimit ||
            Number(day.rows[0].content_bytes) > contentLimit
          ) {
            await client.query("rollback");
            return false;
          }
        }
        await client.query(
          "delete from browser_ingest_usage where window_start < now() - interval '2 days'",
        );
        await client.query("commit");
        return true;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },
    async ownsTrace(traceId, credential) {
      return (
        ((
          await pool.query(
            "select 1 from trace_ownership where trace_id = $1 and project_id = $2 and credential_kind = 'browser' and browser_key_id = $3",
            [traceId, credential.projectId, credential.tokenId],
          )
        ).rowCount ?? 0) > 0
      );
    },
  };
}
function map(row: Record<string, any>): BrowserKeyRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    origins: row.origins,
    appName: row.app_name,
    environment: row.environment,
    contentEnabled: row.content_enabled,
    requestsPerMinute: row.requests_per_minute,
    bytesPerDay: Number(row.bytes_per_day),
    contentBytesPerDay: Number(row.content_bytes_per_day),
    expiresAt: row.expires_at.toISOString(),
    createdAt: row.created_at.toISOString(),
    revokedAt: row.revoked_at?.toISOString() ?? null,
  };
}
