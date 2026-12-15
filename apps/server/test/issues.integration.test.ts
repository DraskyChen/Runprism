import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { Pool } from "pg";
import type {
  IssueDetail,
  IssueListResponse,
  IssueSyncResponse,
} from "@runprism/contracts";

import { buildApp } from "../src/app.js";
import { createServerDependencies } from "../src/composition.js";

const databaseUrl = process.env["RUNPRISM_TEST_DATABASE_URL"];

describe.skipIf(!databaseUrl)("issues integration (Stage 2 demo case)", () => {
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
          subject: "issue-tester",
          displayName: "Issue Tester",
          email: "issue-tester@example.com",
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
      payload: {
        slug: `issue-a-${runSuffix}`,
        name: `Issue A ${runSuffix}`,
      },
    });
    expect(createdA.statusCode).toBe(201);
    projectAId = (createdA.json() as { projectId: string }).projectId;

    const createdB = await app.inject({
      method: "POST",
      url: "/api/v1/projects",
      payload: {
        slug: `issue-b-${runSuffix}`,
        name: `Issue B ${runSuffix}`,
      },
    });
    expect(createdB.statusCode).toBe(201);
    projectBId = (createdB.json() as { projectId: string }).projectId;
  });

  afterAll(async () => {
    await app.close();
    for (const pid of [projectAId, projectBId]) {
      if (pid === "") {
        continue;
      }
      await pool.query("delete from issues where project_id = $1", [pid]);
      await pool.query("delete from datasets where project_id = $1", [pid]);
      await pool.query(
        "delete from spans where trace_id in (select trace_id from trace_ownership where project_id = $1)",
        [pid],
      );
      await pool.query("delete from traces where project_id = $1", [pid]);
      await pool.query("delete from trace_ownership where project_id = $1", [
        pid,
      ]);
      await pool.query("delete from projects where id = $1", [pid]);
    }
    await pool.end();
  });

  async function seedErrorTrace(input: {
    projectId: string;
    traceId: string;
    environment: string;
    appName: string;
    serviceVersion: string;
    sessionId: string | null;
    runStatus: "failed" | "success" | "timeout";
    toolErrorCount: number;
    errorMessage: string;
    startTime: string;
  }) {
    const start = new Date(input.startTime);
    const end = new Date(start.getTime() + 1800);
    await pool.query(
      `insert into trace_ownership (trace_id, project_id)
       values ($1, $2)
       on conflict (trace_id) do nothing`,
      [input.traceId, input.projectId],
    );
    await pool.query(
      `insert into traces (
        trace_id, project_id, session_id, root_span_id, app_name, run_name,
        service_name, service_version, environment, run_status,
        first_span_at, last_span_at, start_time, end_time, duration_ms,
        step_count, llm_call_count, tool_call_count, tool_error_count,
        input_tokens, output_tokens, currency, completeness, ingest_state,
        sealed_at, aggregation_revision
      ) values (
        $1, $2, $3, $4, $5, 'support-chat',
        'support-svc', $6, $7, $8,
        $9, $10, $9, $10, 1800,
        2, 1, 1, $11,
        120, 40, 'USD', 'complete', 'sealed_complete',
        $10, 1
      )`,
      [
        input.traceId,
        input.projectId,
        input.sessionId,
        `${input.traceId}-root`,
        input.appName,
        input.serviceVersion,
        input.environment,
        input.runStatus,
        start,
        end,
        input.toolErrorCount,
      ],
    );
    await pool.query(
      `insert into spans (
        trace_id, span_id, parent_span_id, schema_version, service_name, service_version,
        environment, span_type, name, start_time, end_time, duration_ms,
        status, resource_attributes, attributes
      ) values (
        $1, $2, $3, '1.0', 'support-svc', $4,
        $5, 'tool.call', 'order_lookup', $6, $7, 1500,
        'ERROR', '{}'::jsonb, $8::jsonb
      )`,
      [
        input.traceId,
        `${input.traceId}-tool`,
        `${input.traceId}-root`,
        input.serviceVersion,
        input.environment,
        start,
        end,
        JSON.stringify({
          "agent.tool.name": "order_lookup",
          "agent.error.type": "TimeoutError",
          "agent.error.message": input.errorMessage,
        }),
      ],
    );
  }

  it("aggregates 3 same-error traces (2 failed, 1 recovered) into 1 issue, isolates projects & envs, and enforces lifecycle + auto-reopen rules", async () => {
    const t1 = `iss-a-1-${runSuffix}`;
    const t2 = `iss-a-2-${runSuffix}`;
    const t3 = `iss-a-3-${runSuffix}`;
    const tStaging = `iss-a-stg-${runSuffix}`;
    const tOtherProject = `iss-b-1-${runSuffix}`;

    await seedErrorTrace({
      projectId: projectAId,
      traceId: t1,
      environment: "prod",
      appName: "support-agent",
      serviceVersion: "v1.0.0",
      sessionId: "sess-a1",
      runStatus: "failed",
      toolErrorCount: 1,
      errorMessage: "upstream timed out after 3001ms (req_111)",
      startTime: "2026-12-10T10:00:00.000Z",
    });
    await seedErrorTrace({
      projectId: projectAId,
      traceId: t2,
      environment: "prod",
      appName: "support-agent",
      serviceVersion: "v1.1.0",
      sessionId: "sess-a2",
      runStatus: "failed",
      toolErrorCount: 1,
      errorMessage: "upstream timed out after 3045ms (req_222)",
      startTime: "2026-12-10T10:15:00.000Z",
    });
    await seedErrorTrace({
      projectId: projectAId,
      traceId: t3,
      environment: "prod",
      appName: "support-agent",
      serviceVersion: "v1.1.0",
      sessionId: "sess-a2",
      runStatus: "success",
      toolErrorCount: 1,
      errorMessage: "upstream timed out after 3012ms (req_333)",
      startTime: "2026-12-10T10:30:00.000Z",
    });
    await seedErrorTrace({
      projectId: projectAId,
      traceId: tStaging,
      environment: "staging",
      appName: "support-agent",
      serviceVersion: "v1.1.0",
      sessionId: "sess-stg",
      runStatus: "failed",
      toolErrorCount: 1,
      errorMessage: "upstream timed out after 3022ms (req_444)",
      startTime: "2026-12-10T10:35:00.000Z",
    });
    await seedErrorTrace({
      projectId: projectBId,
      traceId: tOtherProject,
      environment: "prod",
      appName: "support-agent",
      serviceVersion: "v1.0.0",
      sessionId: "sess-b1",
      runStatus: "failed",
      toolErrorCount: 1,
      errorMessage: "upstream timed out after 3009ms (req_555)",
      startTime: "2026-12-10T10:40:00.000Z",
    });

    // 1. Sync Project A & Project B
    const syncA1 = await app.inject({
      method: "POST",
      url: "/api/v1/issues/sync",
      headers: { "x-runprism-project-id": projectAId },
      payload: {},
    });
    expect(syncA1.statusCode).toBe(200);
    expect((syncA1.json() as IssueSyncResponse).scannedTraces).toBe(4);

    // Re-syncing MUST NOT double-count!
    const syncA2 = await app.inject({
      method: "POST",
      url: "/api/v1/issues/sync",
      headers: { "x-runprism-project-id": projectAId },
      payload: {},
    });
    expect(syncA2.statusCode).toBe(200);

    await app.inject({
      method: "POST",
      url: "/api/v1/issues/sync",
      headers: { "x-runprism-project-id": projectBId },
      payload: {},
    });

    // 2. Verify Project A prod has 1 issue with 3 affected runs, 2 final failures, 1 recovered
    const prodIssuesRes = await app.inject({
      method: "GET",
      url: "/api/v1/issues?environment=prod&status=open",
      headers: { "x-runprism-project-id": projectAId },
    });
    expect(prodIssuesRes.statusCode).toBe(200);
    const prodIssues = prodIssuesRes.json() as IssueListResponse;
    expect(prodIssues.items).toHaveLength(1);
    const prodIssue = prodIssues.items[0]!;
    expect(prodIssue.affectedRunCount).toBe(3);
    expect(prodIssue.failedRunCount).toBe(2);
    expect(prodIssue.recoveredRunCount).toBe(1);
    expect(prodIssue.affectedSessionCount).toBe(2);
    expect(prodIssue.serviceVersions).toEqual(["v1.0.0", "v1.1.0"]);

    // Verify staging in Project A is a separate issue
    const stagingIssuesRes = await app.inject({
      method: "GET",
      url: "/api/v1/issues?environment=staging&status=open",
      headers: { "x-runprism-project-id": projectAId },
    });
    expect((stagingIssuesRes.json() as IssueListResponse).items).toHaveLength(1);
    expect(
      (stagingIssuesRes.json() as IssueListResponse).items[0]!.issueId,
    ).not.toBe(prodIssue.issueId);

    // Verify Project B has its own isolated issue and cannot read Project A's issue
    const projBIssuesRes = await app.inject({
      method: "GET",
      url: "/api/v1/issues?environment=prod&status=open",
      headers: { "x-runprism-project-id": projectBId },
    });
    const projBIssues = projBIssuesRes.json() as IssueListResponse;
    expect(projBIssues.items).toHaveLength(1);
    expect(projBIssues.items[0]!.issueId).not.toBe(prodIssue.issueId);

    const crossRead = await app.inject({
      method: "GET",
      url: `/api/v1/issues/${prodIssue.issueId}`,
      headers: { "x-runprism-project-id": projectBId },
    });
    expect(crossRead.statusCode).toBe(404);

    // 3. Dismissing a candidate trace does NOT close the issue
    const dismissRes = await app.inject({
      method: "POST",
      url: `/api/v1/candidates/${t1}/dismiss`,
      headers: { "x-runprism-project-id": projectAId },
      payload: { reason: "Triaged separately" },
    });
    expect(dismissRes.statusCode).toBe(200);

    const afterDismiss = await app.inject({
      method: "GET",
      url: `/api/v1/issues/${prodIssue.issueId}`,
      headers: { "x-runprism-project-id": projectAId },
    });
    expect((afterDismiss.json() as IssueDetail).status).toBe("new");

    // 4. Link a regression dataset case -> awaiting_verification -> verified
    const dsRes = await app.inject({
      method: "POST",
      url: "/api/v1/datasets",
      headers: { "x-runprism-project-id": projectAId },
      payload: {
        name: `issue-regression-${runSuffix}`,
        description: "Regression cases from issues",
      },
    });
    expect(dsRes.statusCode).toBe(201);
    const datasetId = (dsRes.json() as { datasetId: string }).datasetId;

    const revInsert = await pool.query<{ id: string }>(
      `insert into dataset_revisions (dataset_id, revision, created_by_subject, created_by_name)
       values ($1, 1, 'issue-tester', 'Issue Tester')
       returning id`,
      [datasetId],
    );
    const revisionId = revInsert.rows[0]!.id;

    // Cannot move to awaiting_verification before linking a case
    const prematureVerify = await app.inject({
      method: "PATCH",
      url: `/api/v1/issues/${prodIssue.issueId}`,
      headers: { "x-runprism-project-id": projectAId },
      payload: { status: "awaiting_verification", fixedServiceVersion: "v1.2.0" },
    });
    expect(prematureVerify.statusCode).toBe(400);

    const linkCase1 = await app.inject({
      method: "POST",
      url: `/api/v1/issues/${prodIssue.issueId}/cases`,
      headers: { "x-runprism-project-id": projectAId },
      payload: {
        datasetId,
        datasetRevisionId: revisionId,
        caseId: "case-timeout-1",
        sourceTraceId: t1,
      },
    });
    expect(linkCase1.statusCode).toBe(200);
    expect((linkCase1.json() as { duplicateForTrace: boolean }).duplicateForTrace).toBe(false);

    // Duplicate warning when linking a second case for the same trace
    const linkCase2 = await app.inject({
      method: "POST",
      url: `/api/v1/issues/${prodIssue.issueId}/cases`,
      headers: { "x-runprism-project-id": projectAId },
      payload: {
        datasetId,
        datasetRevisionId: revisionId,
        caseId: "case-timeout-2",
        sourceTraceId: t1,
      },
    });
    expect(linkCase2.statusCode).toBe(200);
    expect((linkCase2.json() as { duplicateForTrace: boolean }).duplicateForTrace).toBe(true);

    // Transition to awaiting_verification -> verified
    const toAwaiting = await app.inject({
      method: "PATCH",
      url: `/api/v1/issues/${prodIssue.issueId}`,
      headers: { "x-runprism-project-id": projectAId },
      payload: { status: "awaiting_verification", fixedServiceVersion: "v1.2.0" },
    });
    expect(toAwaiting.statusCode).toBe(200);
    expect((toAwaiting.json() as IssueDetail).status).toBe("awaiting_verification");

    const toVerified = await app.inject({
      method: "PATCH",
      url: `/api/v1/issues/${prodIssue.issueId}`,
      headers: { "x-runprism-project-id": projectAId },
      payload: { status: "verified", fixedServiceVersion: "v1.2.0" },
    });
    expect(toVerified.statusCode).toBe(200);
    const verifiedDetail = toVerified.json() as IssueDetail;
    expect(verifiedDetail.status).toBe("verified");
    expect(verifiedDetail.verifiedAt).not.toBeNull();

    // 5. Auto-reopen & suspected-recurrence rules:
    // 5a. Backfill BEFORE verifiedAt does NOT reopen or flag suspected recurrence
    await seedErrorTrace({
      projectId: projectAId,
      traceId: `iss-a-old-${runSuffix}`,
      environment: "prod",
      appName: "support-agent",
      serviceVersion: "v1.2.0",
      sessionId: "sess-old",
      runStatus: "failed",
      toolErrorCount: 1,
      errorMessage: "upstream timed out after 3005ms (req_old)",
      startTime: "2026-12-09T09:00:00.000Z",
    });
    await app.inject({
      method: "POST",
      url: "/api/v1/issues/sync",
      headers: { "x-runprism-project-id": projectAId },
      payload: {},
    });
    const afterBackfill = (
      await app.inject({
        method: "GET",
        url: `/api/v1/issues/${prodIssue.issueId}`,
        headers: { "x-runprism-project-id": projectAId },
      })
    ).json() as IssueDetail;
    expect(afterBackfill.status).toBe("verified");
    expect(afterBackfill.suspectedRecurrence).toBe(false);

    // 5b. New failure AFTER verifiedAt on DIFFERENT version (v1.3.0) flags suspectedRecurrence (stays verified)
    const futureOther = new Date(Date.now() + 60_000).toISOString();
    await seedErrorTrace({
      projectId: projectAId,
      traceId: `iss-a-v130-${runSuffix}`,
      environment: "prod",
      appName: "support-agent",
      serviceVersion: "v1.3.0",
      sessionId: "sess-130",
      runStatus: "failed",
      toolErrorCount: 1,
      errorMessage: "upstream timed out after 3099ms (req_130)",
      startTime: futureOther,
    });
    await app.inject({
      method: "POST",
      url: "/api/v1/issues/sync",
      headers: { "x-runprism-project-id": projectAId },
      payload: {},
    });
    const afterOtherVer = (
      await app.inject({
        method: "GET",
        url: `/api/v1/issues/${prodIssue.issueId}`,
        headers: { "x-runprism-project-id": projectAId },
      })
    ).json() as IssueDetail;
    expect(afterOtherVer.status).toBe("verified");
    expect(afterOtherVer.suspectedRecurrence).toBe(true);

    // 5c. New failure AFTER verifiedAt on SAME fixedServiceVersion (v1.2.0) auto-reopens!
    const futureFixed = new Date(Date.now() + 120_000).toISOString();
    await seedErrorTrace({
      projectId: projectAId,
      traceId: `iss-a-v120-${runSuffix}`,
      environment: "prod",
      appName: "support-agent",
      serviceVersion: "v1.2.0",
      sessionId: "sess-120",
      runStatus: "failed",
      toolErrorCount: 1,
      errorMessage: "upstream timed out after 3100ms (req_120)",
      startTime: futureFixed,
    });
    await app.inject({
      method: "POST",
      url: "/api/v1/issues/sync",
      headers: { "x-runprism-project-id": projectAId },
      payload: {},
    });
    const afterSameFixedVer = (
      await app.inject({
        method: "GET",
        url: `/api/v1/issues/${prodIssue.issueId}`,
        headers: { "x-runprism-project-id": projectAId },
      })
    ).json() as IssueDetail;
    expect(afterSameFixedVer.status).toBe("reopened");
    expect(afterSameFixedVer.suspectedRecurrence).toBe(false);

    // 6. Removing a misclassified sample decrements count and logs trace_removed
    const beforeRemoveCount = afterSameFixedVer.affectedRunCount;
    const removeRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/issues/${prodIssue.issueId}/traces/${t3}`,
      headers: { "x-runprism-project-id": projectAId },
      payload: { reason: "Synthetic retry drill" },
    });
    expect(removeRes.statusCode).toBe(200);
    const afterRemove = removeRes.json() as IssueDetail;
    expect(afterRemove.affectedRunCount).toBe(beforeRemoveCount - 1);
    expect(
      afterRemove.events.some((event) => event.eventType === "trace_removed"),
    ).toBe(true);
  });
});
