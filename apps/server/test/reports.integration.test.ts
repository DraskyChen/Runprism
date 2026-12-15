import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { Pool } from "pg";
import type {
  ReleaseReportDetail,
  ReleaseReportListResponse,
} from "@runprism/contracts";

import { buildApp } from "../src/app.js";
import { createServerDependencies } from "../src/composition.js";

const databaseUrl = process.env["RUNPRISM_TEST_DATABASE_URL"];

describe.skipIf(!databaseUrl)("release reports integration", () => {
  const runSuffix = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const pool = new Pool({ connectionString: databaseUrl });
  let app: FastifyInstance;
  let projectAId = "";
  let projectBId = "";

  beforeAll(async () => {
    const dependencies = await createServerDependencies({
      pool,
      traceMaxLatenessHours: 24,
      evaluationJudgeEnabled: false,
      captureConfigSigningKey: "test-signing-key",
      alertConfigEncryptionKey: "test-alert-key",
      auth: {
        mode: "dev",
        sessionTtlHours: 24,
        dev: {
          subject: "report-tester",
          displayName: "Report Tester",
          email: "report-tester@example.com",
          role: "admin",
        },
        oidc: {
          issuer: "https://example.invalid",
          clientId: "test",
          redirectUri: "http://localhost/callback",
          scopes: "openid",
          roleClaim: "role",
          defaultRole: "viewer",
        },
      },
      content: {
        endpoint: "http://127.0.0.1:9000",
        region: "us-east-1",
        accessKeyId: "test",
        secretAccessKey: "test",
        bucket: "test",
        forcePathStyle: true,
        maxBytes: 1024 * 1024,
        retentionDays: 30,
        datasetRetentionDays: 90,
      },
    });
    app = buildApp({ dependencies });

    const createdA = await app.inject({
      method: "POST",
      url: "/api/v1/projects",
      payload: { slug: `rep-a-${runSuffix}`, name: `Rep A ${runSuffix}` },
    });
    projectAId = (createdA.json() as { projectId: string }).projectId;

    const createdB = await app.inject({
      method: "POST",
      url: "/api/v1/projects",
      payload: { slug: `rep-b-${runSuffix}`, name: `Rep B ${runSuffix}` },
    });
    projectBId = (createdB.json() as { projectId: string }).projectId;
  });

  afterAll(async () => {
    await app.close();
    for (const pid of [projectAId, projectBId]) {
      if (pid === "") {
        continue;
      }
      await pool.query("delete from release_reports where project_id = $1", [pid]);
      await pool.query("delete from issues where project_id = $1", [pid]);
      await pool.query("delete from experiments where project_id = $1", [pid]);
      await pool.query("delete from evaluation_runs where project_id = $1", [pid]);
      await pool.query("delete from evaluator_versions where project_id = $1", [pid]);
      await pool.query("delete from datasets where project_id = $1", [pid]);
      await pool.query(
        "delete from traces where project_id = $1",
        [pid],
      );
      await pool.query(
        "delete from trace_ownership where project_id = $1",
        [pid],
      );
      await pool.query("delete from projects where id = $1", [pid]);
    }
    await pool.end();
  });

  it("persists immutable release reports, links source issues, serves markdown, and isolates projects", async () => {
    const dsRes = await app.inject({
      method: "POST",
      url: "/api/v1/datasets",
      headers: { "x-runprism-project-id": projectAId },
      payload: { name: `rep-ds-${runSuffix}` },
    });
    const datasetId = (dsRes.json() as { datasetId: string }).datasetId;

    const revRes = await pool.query<{ id: string }>(
      `insert into dataset_revisions (dataset_id, revision, created_by_subject, created_by_name)
       values ($1, 1, 'report-tester', 'Report Tester')
       returning id`,
      [datasetId],
    );
    const revId = revRes.rows[0]!.id;

    const srcTraceId = `rep-src-${runSuffix}`;
    await pool.query(
      `insert into trace_ownership (trace_id, project_id) values ($1, $2)`,
      [srcTraceId, projectAId],
    );
    await pool.query(
      `insert into traces (
        trace_id, project_id, root_span_id, app_name, run_name, service_name,
        environment, run_status, first_span_at, last_span_at, start_time, end_time,
        duration_ms, step_count, llm_call_count, tool_call_count, tool_error_count,
        input_tokens, output_tokens, currency, completeness, ingest_state,
        sealed_at, aggregation_revision
      ) values (
        $1, $2, 'root-1', 'support-agent', 'refund-run', 'support-svc',
        'staging', 'success', now(), now(), now(), now(),
        350, 1, 1, 0, 0, 50, 20, 'USD', 'complete', 'sealed_complete', now(), 1
      )`,
      [srcTraceId, projectAId],
    );
    const itemRes = await pool.query<{ id: string }>(
      `insert into dataset_items (
        dataset_revision_id, case_id, source_trace_id,
        input_content_ref, baseline_output_content_ref
      ) values ($1, 'case-1', $2, 'ref-in', 'ref-out')
      returning id`,
      [revId, srcTraceId],
    );
    const datasetItemId = itemRes.rows[0]!.id;

    const evRes = await pool.query<{ id: string }>(
      `insert into evaluator_versions (
        project_id, name, version, kind, config, created_by_subject, created_by_name
      ) values (
        $1, 'latency-rule', 1, 'max_latency_ms', '{"kind":"max_latency_ms","name":"latency-rule","maxLatencyMs":1000}'::jsonb,
        'report-tester', 'Report Tester'
      ) returning id`,
      [projectAId],
    );
    const evaluatorVersionId = evRes.rows[0]!.id;

    // Create a source issue linked to dataset case-1
    const issueRes = await app.inject({
      method: "POST",
      url: "/api/v1/issues",
      headers: { "x-runprism-project-id": projectAId },
      payload: {
        title: "Refund latency spike",
        signalSource: "manual",
        isCritical: true,
      },
    });
    const issueId = (issueRes.json() as { issueId: string }).issueId;
    await app.inject({
      method: "POST",
      url: `/api/v1/issues/${issueId}/cases`,
      headers: { "x-runprism-project-id": projectAId },
      payload: {
        datasetId,
        datasetRevisionId: revId,
        caseId: "case-1",
      },
    });

    const createExp = async (
      name: string,
      case1Passed: boolean,
      case1Score: number,
    ) => {
      const exp = await pool.query<{ id: string }>(
        `insert into experiments (
          project_id, name, dataset_revision_id, trace_selector,
          requested_by_subject, requested_by_name
        ) values ($1, $2, $3, '{}'::jsonb, 'report-tester', 'Report Tester')
        returning id`,
        [projectAId, name, revId],
      );
      const expId = exp.rows[0]!.id;
      await pool.query(
        `insert into experiment_evaluator_versions (experiment_id, evaluator_version_id)
         values ($1, $2)`,
        [expId, evaluatorVersionId],
      );
      const run = await pool.query<{ id: string }>(
        `insert into evaluation_runs (
          project_id, experiment_id, dataset_revision_id, evaluator_version_id,
          trace_selector, status, total_cases, scored_cases, passed_cases, failed_cases,
          missing_cases, unscorable_cases, errored_cases, average_score,
          requested_by_subject, requested_by_name, completed_at
        ) values (
          $1, $2, $3, $4,
          '{}'::jsonb, 'completed', 1, 1, $5, $6,
          0, 0, 0, $7,
          'report-tester', 'Report Tester', now()
        ) returning id`,
        [
          projectAId,
          expId,
          revId,
          evaluatorVersionId,
          case1Passed ? 1 : 0,
          case1Passed ? 0 : 1,
          case1Score,
        ],
      );
      const runId = run.rows[0]!.id;
      await pool.query(
        `insert into evaluation_cases (
          evaluation_run_id, dataset_item_id, case_id, candidate_trace_id, status, score, passed, reason
        ) values ($1, $2, 'case-1', $3, 'completed', $4, $5, $6)`,
        [
          runId,
          datasetItemId,
          srcTraceId,
          case1Score,
          case1Passed,
          case1Passed ? "within budget" : "exceeded 1000ms",
        ],
      );
      return expId;
    };

    const baselineId = await createExp("baseline-v1", true, 1.0);
    const candidateBlockedId = await createExp("candidate-bad", false, 0.0);
    const candidatePassedId = await createExp("candidate-fixed", true, 1.0);

    // 1. Blocked report
    const blockedRes = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: { "x-runprism-project-id": projectAId },
      payload: {
        baselineExperimentId: baselineId,
        candidateExperimentId: candidateBlockedId,
        policy: {
          criticalCaseIds: ["case-1"],
          enforcementMode: "enforce",
        },
      },
    });
    expect(blockedRes.statusCode).toBe(201);
    const blocked = blockedRes.json() as ReleaseReportDetail;
    expect(blocked.verdict).toBe("blocked");
    expect(blocked.metrics.regressedCaseCount).toBe(1);
    expect(blocked.sourceIssues).toHaveLength(1);
    expect(blocked.sourceIssues[0]?.issueId).toBe(issueId);

    // 2. New report after fix (immutable: old report keeps blocked!)
    const passedRes = await app.inject({
      method: "POST",
      url: "/api/v1/reports",
      headers: { "x-runprism-project-id": projectAId },
      payload: {
        baselineExperimentId: baselineId,
        candidateExperimentId: candidatePassedId,
        policy: {
          criticalCaseIds: ["case-1"],
          enforcementMode: "enforce",
        },
      },
    });
    expect(passedRes.statusCode).toBe(201);
    const passed = passedRes.json() as ReleaseReportDetail;
    expect(passed.verdict).toBe("passed");
    expect(passed.reportId).not.toBe(blocked.reportId);

    // Verify old report is untouched & immutable
    const oldReload = await app.inject({
      method: "GET",
      url: `/api/v1/reports/${blocked.reportId}`,
      headers: { "x-runprism-project-id": projectAId },
    });
    expect((oldReload.json() as ReleaseReportDetail).verdict).toBe("blocked");

    // Verify list returns both newest first
    const listRes = await app.inject({
      method: "GET",
      url: "/api/v1/reports",
      headers: { "x-runprism-project-id": projectAId },
    });
    const list = listRes.json() as ReleaseReportListResponse;
    expect(list.total).toBe(2);
    expect(list.items[0]?.reportId).toBe(passed.reportId);

    // Verify Markdown endpoint
    const mdRes = await app.inject({
      method: "GET",
      url: `/api/v1/reports/${blocked.reportId}/markdown?baseUrl=http://localhost:3000`,
      headers: { "x-runprism-project-id": projectAId },
    });
    expect(mdRes.statusCode).toBe(200);
    expect(mdRes.body).toContain("Blocked");
    expect(mdRes.body).toContain(blocked.reportId);

    // Verify strict cross-project isolation (Project B gets 404!)
    const crossRead = await app.inject({
      method: "GET",
      url: `/api/v1/reports/${blocked.reportId}`,
      headers: { "x-runprism-project-id": projectBId },
    });
    expect(crossRead.statusCode).toBe(404);
  });
});
