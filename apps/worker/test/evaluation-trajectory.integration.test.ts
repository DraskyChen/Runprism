import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createPostgresEvaluationWorkerStore } from "../src/infrastructure/postgres/evaluation-worker-store.js";

const enabled = process.env.RUNPRISM_INTEGRATION === "1";
const projectId = "00000000-0000-4000-8000-000000000001";

describe.skipIf(!enabled)("evaluation trajectory integration", () => {
  const suffix = randomUUID().slice(0, 8);
  const traceId = `tool-trajectory-${suffix}`;
  const rootSpanId = `${traceId}-root`;
  const searchSpanId = `${traceId}-search`;
  const refundSpanId = `${traceId}-refund`;
  let pool: pg.Pool;

  beforeAll(async () => {
    pool = new pg.Pool({
      connectionString:
        process.env.DATABASE_URL ??
        "postgres://runprism:runprism_test@127.0.0.1:55432/runprism",
      max: 2,
    });
    const now = new Date();
    await pool.query(
      `insert into traces (
        trace_id, project_id, root_span_id, app_name, run_name,
        service_name, service_version, environment, task_type,
        prompt_version, model, run_status, first_span_at, last_span_at,
        start_time, end_time, duration_ms, step_count, tool_error_count,
        cost_micros, input_tokens, output_tokens, currency, completeness,
        ingest_state, sealed_at, eval_case_id
      ) values (
        $1, $2, $3, 'trajectory-app', 'trajectory-run',
        'worker', '1.0.0', 'test', 'support', 'prompt-v1',
        'deepseek-flash', 'success', $4, $4, $4, $4, 120, 4, 1,
        20, 10, 5, 'USD', 'complete', 'sealed_complete', $4, $5
      )`,
      [traceId, projectId, rootSpanId, now, `case-${suffix}`],
    );
    for (const [spanId, name, startOffset, attributes] of [
      [
        rootSpanId,
        "agent.run",
        0,
        { "agent.span.type": "agent.run" },
      ],
      [
        searchSpanId,
        "search_orders",
        10,
        {
          "agent.span.type": "tool.call",
          "agent.tool.name": "search_orders",
          "agent.tool.type": "function",
          "agent.tool.args.summary": '{"orderId":"123"}',
        },
      ],
      [
        refundSpanId,
        "refund_order",
        40,
        {
          "agent.span.type": "tool.call",
          "agent.tool.name": "refund_order",
          "agent.tool.type": "function",
          "agent.tool.args.summary": '{"orderId":"123"}',
        },
      ],
    ] as const) {
      const startedAt = new Date(now.getTime() + startOffset);
      await pool.query(
        `insert into spans (
          trace_id, span_id, parent_span_id, service_name, service_version,
          environment, span_type, name, start_time, end_time, duration_ms,
          status, error_type, attributes, resource_attributes,
          content_recorded, schema_version
        ) values (
          $1, $2, $3, 'worker', '1.0.0', 'test', $4, $5, $6, $6, 20,
          $7, $8, $9::jsonb, '{}'::jsonb, 'metadata_only', '0.1'
        )`,
        [
          traceId,
          spanId,
          spanId === rootSpanId ? null : rootSpanId,
          attributes["agent.span.type"],
          name,
          startedAt,
          spanId === refundSpanId ? "ERROR" : "OK",
          spanId === refundSpanId ? "ToolTimeout" : null,
          JSON.stringify(attributes),
        ],
      );
    }

    const datasetId = randomUUID();
    const revisionId = randomUUID();
    const datasetItemId = randomUUID();
    const scoreConfigId = randomUUID();
    const evaluatorId = randomUUID();
    const evaluationId = randomUUID();
    await pool.query(
      `insert into datasets (
        id, project_id, name, created_by_subject, created_by_name
      ) values ($1, $2, $3, 'test', 'Test')`,
      [datasetId, projectId, `trajectory-dataset-${suffix}`],
    );
    await pool.query(
      `insert into dataset_revisions (
        id, dataset_id, revision, created_by_subject, created_by_name
      ) values ($1, $2, 1, 'test', 'Test')`,
      [revisionId, datasetId],
    );
    await pool.query(
      `insert into dataset_items (
        id, dataset_revision_id, case_id, source_trace_id,
        input_content_ref, baseline_output_content_ref
      ) values ($1, $2, $3, $4, 'input-ref', 'output-ref')`,
      [datasetItemId, revisionId, `case-${suffix}`, traceId],
    );
    await pool.query(
      `insert into score_configs (
        id, project_id, name, pass_threshold,
        created_by_subject, created_by_name
      ) values ($1, $2, $3, 0.8, 'test', 'Test')`,
      [scoreConfigId, projectId, `trajectory-score-${suffix}`],
    );
    await pool.query(
      `insert into evaluator_versions (
        id, project_id, score_config_id, name, version, kind, config,
        created_by_subject, created_by_name
      ) values ($1, $2, $3, $4, 1, 'required_tool', $5, 'test', 'Test')`,
      [
        evaluatorId,
        projectId,
        scoreConfigId,
        `trajectory-evaluator-${suffix}`,
        JSON.stringify({ toolName: "refund_order" }),
      ],
    );
    await pool.query(
      `insert into evaluation_runs (
        id, project_id, dataset_revision_id, evaluator_version_id,
        trace_selector, status, total_cases, requested_by_subject,
        requested_by_name
      ) values ($1, $2, $3, $4, '{}'::jsonb, 'queued', 1, 'test', 'Test')`,
      [evaluationId, projectId, revisionId, evaluatorId],
    );
    await pool.query(
      `insert into evaluation_cases (
        evaluation_run_id, dataset_item_id, case_id,
        candidate_trace_id, status
      ) values ($1, $2, $3, $4, 'pending')`,
      [evaluationId, datasetItemId, `case-${suffix}`, traceId],
    );
    await pool.query(
      "insert into evaluation_jobs (evaluation_run_id) values ($1)",
      [evaluationId],
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("loads ordered tool trajectory and score threshold", async () => {
    const store = createPostgresEvaluationWorkerStore(
      pool,
      { readText: async () => "" },
      { putText: async () => undefined },
    );
    const work = await store.claimNextRun();

    expect(work).not.toBeNull();
    expect(work?.passThreshold).toBe(0.8);
    expect(work?.cases[0]).toMatchObject({
      stepCount: 4,
      trajectory: [
        expect.objectContaining({
          toolName: "search_orders",
          argumentsSummary: '{"orderId":"123"}',
          status: "OK",
        }),
        expect.objectContaining({
          toolName: "refund_order",
          errorType: "ToolTimeout",
          status: "ERROR",
        }),
      ],
    });
  });
});
