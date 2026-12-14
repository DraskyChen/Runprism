import type {
  HumanReviewJudgment,
  ReviewIssueArea,
  ReviewItem,
  ReviewStatus,
} from "@runprism/contracts";
import type { Pool } from "pg";

import type { HumanPrincipal } from "../../application/auth.js";
import {
  ReviewTraceNotFoundError,
  ReviewValidationError,
  type NormalizedReview,
  type ReviewRepository,
} from "../../application/reviews.js";

export function createPostgresReviewRepository(
  pool: Pool,
): ReviewRepository {
  return {
    async create(
      projectId,
      traceId,
      principal: HumanPrincipal,
      input: NormalizedReview,
    ) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const trace = await client.query(
          `select 1 from traces
           where trace_id = $1 and project_id = $2`,
          [traceId, projectId],
        );
        if (trace.rowCount === 0) {
          throw new ReviewTraceNotFoundError();
        }

        let judgment: HumanReviewJudgment | null = null;
        let scoreId: string | null = null;
        if (input.humanJudgment !== null) {
          const evaluator = await client.query<HumanEvaluatorRow>(
            `select
              v.id, v.name, v.version, v.score_config_id,
              coalesce(sc.pass_threshold, 0.5)::float8 as pass_threshold
             from evaluator_versions v
             left join score_configs sc on sc.id = v.score_config_id
             where v.id = $1 and v.project_id = $2`,
            [input.humanJudgment.evaluatorVersionId, projectId],
          );
          const selected = evaluator.rows[0];
          if (selected === undefined) {
            throw new ReviewValidationError(
              "Selected evaluator was not found in this project",
            );
          }
          const passed = input.humanJudgment.score >= selected.pass_threshold;
          const score = await client.query<{ id: string }>(
            `insert into scores (
              trace_id, name, value, source, evaluator_version, comment,
              evaluator_version_id, score_config_id, data_type
            ) values (
              $1, $2, $3::jsonb, 'human', $4, $5, $6, $7, 'numeric'
            )
            returning id`,
            [
              traceId,
              selected.name,
              JSON.stringify({
                score: input.humanJudgment.score,
                pass: passed,
              }),
              `${selected.name}@v${selected.version}`,
              input.comment,
              selected.id,
              selected.score_config_id,
            ],
          );
          scoreId = score.rows[0]?.id ?? null;
          if (scoreId === null) {
            throw new Error("Human score insert did not return an id");
          }
          judgment = {
            scoreId,
            evaluatorVersionId: selected.id,
            evaluatorName: selected.name,
            evaluatorVersion: selected.version,
            scoreConfigId: selected.score_config_id,
            score: input.humanJudgment.score,
            passed,
          };
        }

        const result = await client.query<ReviewRow>(
          `insert into trace_reviews (
            project_id, trace_id, reviewer_subject, reviewer_name, status,
            issue_area, comment, score_id
          ) values ($1, $2, $3, $4, $5, $6, $7, $8)
          returning
            id, trace_id, reviewer_subject, reviewer_name, status, issue_area,
            comment, created_at`,
          [
            projectId,
            traceId,
            principal.subject,
            principal.displayName,
            input.status,
            input.issueArea,
            input.comment,
            scoreId,
          ],
        );
        const row = result.rows[0];
        if (row === undefined) {
          throw new ReviewTraceNotFoundError();
        }
        await client.query("commit");
        return mapReview(row, judgment);
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

interface HumanEvaluatorRow {
  id: string;
  name: string;
  version: number;
  score_config_id: string | null;
  pass_threshold: number;
}

interface ReviewRow {
  id: string;
  trace_id: string;
  reviewer_subject: string;
  reviewer_name: string;
  status: string;
  issue_area: string | null;
  comment: string | null;
  created_at: Date;
}

function mapReview(
  row: ReviewRow,
  humanJudgment: HumanReviewJudgment | null,
): ReviewItem {
  return {
    reviewId: row.id,
    traceId: row.trace_id,
    reviewerSubject: row.reviewer_subject,
    reviewerName: row.reviewer_name,
    status: normalizeStatus(row.status),
    issueArea: normalizeIssueArea(row.issue_area),
    comment: row.comment,
    humanJudgment,
    createdAt: row.created_at.toISOString(),
  };
}

function normalizeStatus(value: string): ReviewStatus {
  return value === "resolved" || value === "ignored" ? value : "open";
}

function normalizeIssueArea(value: string | null): ReviewIssueArea | null {
  return value === "prompt" ||
    value === "model" ||
    value === "tool" ||
    value === "retrieval" ||
    value === "data" ||
    value === "infrastructure" ||
    value === "other"
    ? value
    : null;
}
