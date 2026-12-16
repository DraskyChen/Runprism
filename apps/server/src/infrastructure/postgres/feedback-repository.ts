import type {
  FeedbackItem,
  FeedbackType,
} from "@runprism/contracts";
import type { Pool } from "pg";

import {
  FeedbackConflictError,
  FeedbackTraceNotFoundError,
  type FeedbackCreateResult,
  type FeedbackRepository,
  type NormalizedFeedback,
} from "../../application/feedback.js";

export function createPostgresFeedbackRepository(
  pool: Pool,
): FeedbackRepository {
  return {
    async create(input, projectId) {
      const exists = await pool.query(
        "select 1 from traces where trace_id = $1 and project_id = $2",
        [input.traceId, projectId],
      );
      if (exists.rowCount === 0) {
        throw new FeedbackTraceNotFoundError();
      }

      const inserted = await pool.query<FeedbackRow>(
        `insert into feedback (
          project_id, trace_id, span_id, event_id, type, actor_ref, comment, credential_kind, browser_key_id
        ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        on conflict (trace_id, event_id) where event_id is not null do nothing
        returning
          id, trace_id, span_id, event_id, type, actor_ref, comment, created_at, credential_kind`,
        [
          projectId,
          input.traceId,
          input.spanId,
          input.eventId,
          input.type,
          input.actorRef,
          input.comment,
          input.credentialKind ?? "project_token", input.browserKeyId ?? null,
        ],
      );
      const created = inserted.rows[0];
      if (created !== undefined) {
        return { feedback: mapFeedback(created), created: true };
      }

      const existing = await pool.query<FeedbackRow>(
        `select
          id, trace_id, span_id, event_id, type, actor_ref, comment, created_at, credential_kind
        from feedback
        where project_id = $1 and trace_id = $2 and event_id = $3`,
        [projectId, input.traceId, input.eventId],
      );
      const row = existing.rows[0];
      if (row === undefined || !sameFeedback(row, input)) {
        throw new FeedbackConflictError();
      }
      return { feedback: mapFeedback(row), created: false };
    },
  };
}

interface FeedbackRow {
  credential_kind?: string;
  id: string;
  trace_id: string;
  span_id: string | null;
  event_id: string;
  type: string;
  actor_ref: string | null;
  comment: string | null;
  created_at: Date;
}

function mapFeedback(row: FeedbackRow): FeedbackItem {
  return {
    credentialKind: row.credential_kind === "browser" ? "browser" : "project_token",
    feedbackId: row.id,
    traceId: row.trace_id,
    spanId: row.span_id,
    eventId: row.event_id,
    type: normalizeFeedbackType(row.type),
    actorRef: row.actor_ref,
    comment: row.comment,
    createdAt: row.created_at.toISOString(),
  };
}

function sameFeedback(row: FeedbackRow, input: NormalizedFeedback): boolean {
  return (
    (row.span_id ?? null) === input.spanId &&
    row.type === input.type &&
    (row.actor_ref ?? null) === input.actorRef &&
    (row.comment ?? null) === input.comment
  );
}

function normalizeFeedbackType(value: string): FeedbackType {
  return value === "thumbs_up" ||
    value === "thumbs_down" ||
    value === "retry" ||
    value === "abandon"
    ? value
    : "comment";
}
