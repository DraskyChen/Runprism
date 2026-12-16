import type { Pool } from "pg";

import type {
  ContentAccessEvent,
  ContentRecord,
  ContentRepository,
} from "../../application/content.js";
import { DEFAULT_PROJECT_ID } from "../../application/projects.js";

export function createPostgresContentRepository(
  pool: Pool,
): ContentRepository {
  return {
    async insert(record) {
      await pool.query(
        `insert into content_objects (
          content_id, project_id, object_key, owner_app, content_kind, media_type,
          capture_mode, size_bytes, sha256, redaction_rule_version,
          encryption, status, expires_at, browser_key_id
        ) values (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14
        )`,
        [
          record.contentId,
          record.projectId,
          record.objectKey,
          record.ownerApp,
          record.contentKind,
          record.mediaType,
          record.captureMode,
          record.sizeBytes,
          record.sha256,
          record.redactionRuleVersion,
          record.encryption,
          record.status,
          record.expiresAt,
          record.browserKeyId ?? null,
        ],
      );
    },

    async find(contentId) {
      const result = await pool.query<ContentRow>(
        `select
          content_id, project_id, object_key, owner_app, content_kind, media_type,
          capture_mode, size_bytes, sha256, redaction_rule_version,
          encryption, status, expires_at
        from content_objects
        where content_id = $1`,
        [contentId],
      );
      const row = result.rows[0];
      if (row === undefined) {
        return null;
      }
      return {
        contentId: row.content_id,
        projectId: row.project_id,
        objectKey: row.object_key,
        ownerApp: row.owner_app,
        contentKind: row.content_kind,
        mediaType: row.media_type,
        captureMode:
          row.capture_mode === "full" ? "full" : "metadata_only",
        sizeBytes: Number(row.size_bytes),
        sha256: row.sha256,
        redactionRuleVersion: row.redaction_rule_version,
        encryption: row.encryption,
        status:
          row.status === "uploading" ||
          row.status === "available" ||
          row.status === "quarantined" ||
          row.status === "unavailable" ||
          row.status === "expired" ||
          row.status === "deleted"
            ? row.status
            : "unavailable",
        expiresAt: row.expires_at,
      };
    },

    async delete(contentId) {
      const result = await pool.query<{ object_key: string }>(
        `delete from content_objects
         where content_id = $1
         returning object_key`,
        [contentId],
      );
      return result.rows[0]?.object_key ?? null;
    },

    async recordAccess(event: ContentAccessEvent) {
      await pool.query(
        `insert into content_access_log (
          project_id, content_id, actor_type, actor_subject, token_id,
          decision, reason
        ) values (
          coalesce(
            (select project_id from content_objects where content_id = $1),
            $5
          ),
          $1, 'human', $2, null, $3, $4
        )`,
        [
          event.contentId,
          event.actorSubject,
          event.decision,
          event.reason,
          DEFAULT_PROJECT_ID,
        ],
      );
    },
  };
}

interface ContentRow {
  content_id: string;
  project_id: string;
  object_key: string;
  owner_app: string;
  content_kind: string;
  media_type: string;
  capture_mode: string;
  size_bytes: string;
  sha256: string;
  redaction_rule_version: string;
  encryption: string;
  status: string;
  expires_at: Date | null;
}

