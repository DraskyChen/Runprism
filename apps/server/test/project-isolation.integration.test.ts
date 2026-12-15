import { randomUUID } from "node:crypto";

import { metricBucketStart } from "@runprism/metrics";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import { createServerDependencies } from "../src/composition.js";
import { createPool } from "../src/db/pool.js";
import { createPostgresMetricsRollupStore } from "../../worker/src/infrastructure/postgres/metrics-rollup-store.js";

const enabled = process.env.RUNPRISM_INTEGRATION === "1";

describe.skipIf(!enabled)("project isolation integration", () => {
  const suffix = randomUUID().slice(0, 8);
  const projectA = {
    projectId: "",
    slug: `isolation-a-${suffix}`,
    name: `Isolation A ${suffix}`,
  };
  const projectB = {
    projectId: "",
    slug: `isolation-b-${suffix}`,
    name: `Isolation B ${suffix}`,
  };
  const sessionId = `shared-session-${suffix}`;
  const traceA = `project-a-trace-${suffix}`;
  const traceB = `project-b-trace-${suffix}`;
  let datasetA = "";
  let datasetB = "";
  let revisionA = "";
  let revisionB = "";
  let pool: Pool;
  let app: ReturnType<typeof buildApp>;

  beforeAll(async () => {
    pool = createPool({
      connectionString:
        process.env.DATABASE_URL ??
        "postgres://runprism:runprism_test@127.0.0.1:55432/runprism",
    });
    const dependencies = await createServerDependencies({
      pool,
      traceMaxLatenessHours: 24,
      evaluationJudgeEnabled: false,
      captureConfigSigningKey: "project-isolation-capture-signing-key",
      alertConfigEncryptionKey: "project-isolation-alert-encryption-key",
      auth: {
        mode: "dev",
        sessionTtlHours: 8,
        dev: {
          subject: "project-isolation-admin",
          displayName: "Project Isolation Admin",
          email: null,
          role: "admin",
        },
      },
      content: {
        endpoint: "http://127.0.0.1:9900",
        region: "us-east-1",
        bucket: "unused",
        accessKey: "unused",
        secretKey: "unused-secret",
        maxBytes: 1024,
        retentionDays: 30,
        datasetRetentionDays: 180,
      },
    });
    app = buildApp({ dependencies });

    for (const project of [projectA, projectB]) {
      const created = await app.inject({
        method: "POST",
        url: "/api/v1/projects",
        payload: { slug: project.slug, name: project.name },
      });
      expect(created.statusCode).toBe(201);
      project.projectId = (created.json() as { projectId: string }).projectId;
    }

    const now = new Date();
    for (const project of [projectA, projectB]) {
      await pool.query(
        `insert into sessions (
          project_id, session_id, first_seen_at, last_seen_at
        ) values ($1, $2, $3, $3)`,
        [project.projectId, sessionId, now],
      );
    }
    await insertTrace(pool, projectA.projectId, traceA, sessionId, "A", now);
    await insertTrace(pool, projectB.projectId, traceB, sessionId, "B", now);

    for (const projectId of [projectA.projectId, projectB.projectId]) {
      const dataset = await app.inject({
        method: "POST",
        url: "/api/v1/datasets",
        headers: projectHeaders(projectId),
        payload: {
          name: "Shared dataset name",
          metadata: {},
        },
      });
      expect(dataset.statusCode).toBe(201);
      const datasetId = (dataset.json() as { datasetId: string }).datasetId;
      const revision = await pool.query<{ id: string }>(
        `insert into dataset_revisions (
          dataset_id, revision, note, created_by_subject, created_by_name
        ) values ($1, 1, 'project isolation', 'test', 'Test')
        returning id`,
        [datasetId],
      );
      if (projectId === projectA.projectId) {
        datasetA = datasetId;
        revisionA = revision.rows[0]!.id;
      } else {
        datasetB = datasetId;
        revisionB = revision.rows[0]!.id;
      }

      const evaluator = await app.inject({
        method: "POST",
        url: "/api/v1/evaluators",
        headers: projectHeaders(projectId),
        payload: {
          evaluator: {
            name: "Shared evaluator",
            version: 1,
            kind: "contains",
            config: { value: "ok" },
          },
        },
      });
      expect(evaluator.statusCode).toBe(201);

      const prompt = await app.inject({
        method: "POST",
        url: "/api/v1/prompts",
        headers: projectHeaders(projectId),
        payload: {
          promptVersion: "shared-prompt-v1",
          name: "Shared prompt",
          status: "active",
        },
      });
      expect(prompt.statusCode).toBe(201);

      const alert = await app.inject({
        method: "POST",
        url: `/api/v1/projects/${projectId}/alert-rules`,
        payload: {
          name: "Shared alert",
          metric: "failure_rate",
          comparison: "gt",
          threshold: 0.1,
          windowMinutes: 60,
        },
      });
      expect(alert.statusCode).toBe(201);
    }
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it("does not leak traces or sessions across projects", async () => {
    const listA = await app.inject({
      method: "GET",
      url: "/api/v1/traces?startedAfter=2026-01-01T00:00:00.000Z",
      headers: projectHeaders(projectA.projectId),
    });
    expect(listA.json()).toMatchObject({
      items: [expect.objectContaining({ traceId: traceA })],
    });

    const hiddenB = await app.inject({
      method: "GET",
      url: `/api/v1/traces/${traceB}`,
      headers: projectHeaders(projectA.projectId),
    });
    expect(hiddenB.statusCode).toBe(404);

    const sessionsA = await app.inject({
      method: "GET",
      url: "/api/v1/sessions",
      headers: projectHeaders(projectA.projectId),
    });
    expect(sessionsA.json()).toMatchObject({
      items: [
        expect.objectContaining({
          sessionId,
          traceCount: 1,
          appNames: ["isolation-a"],
        }),
      ],
    });
  });

  it("keeps same-name datasets, evaluators, prompts and alerts separate", async () => {
    for (const [projectId, expectedId, hiddenId] of [
      [projectA.projectId, datasetA, datasetB],
      [projectB.projectId, datasetB, datasetA],
    ]) {
      const datasets = await app.inject({
        method: "GET",
        url: "/api/v1/datasets",
        headers: projectHeaders(projectId),
      });
      const ids = (datasets.json() as Array<{ datasetId: string }>).map(
        (dataset) => dataset.datasetId,
      );
      expect(ids).toContain(expectedId);
      expect(ids).not.toContain(hiddenId);

      const evaluators = await app.inject({
        method: "GET",
        url: "/api/v1/evaluators",
        headers: projectHeaders(projectId),
      });
      expect(evaluators.json()).toHaveLength(1);

      const prompts = await app.inject({
        method: "GET",
        url: "/api/v1/prompts",
        headers: projectHeaders(projectId),
      });
      expect(
        (prompts.json() as { entries: unknown[] }).entries,
      ).toHaveLength(1);

      const alerts = await app.inject({
        method: "GET",
        url: `/api/v1/projects/${projectId}/alerts`,
      });
      expect((alerts.json() as { rules: unknown[] }).rules).toHaveLength(1);
    }
  });

  it("rejects cross-project CI tokens and revoked credentials", async () => {
    const issued = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${projectA.projectId}/tokens`,
      payload: { name: "isolation-ci", scopes: ["datasets:read"] },
    });
    expect(issued.statusCode).toBe(201);
    const token = issued.json() as { tokenId: string; token: string };

    const ownProject = await app.inject({
      method: "GET",
      url: `/api/v1/ci/datasets/${datasetA}/revisions/${revisionA}`,
      headers: { authorization: `Bearer ${token.token}` },
    });
    expect(ownProject.statusCode).toBe(200);

    const otherProject = await app.inject({
      method: "GET",
      url: `/api/v1/ci/datasets/${datasetB}/revisions/${revisionB}`,
      headers: { authorization: `Bearer ${token.token}` },
    });
    expect(otherProject.statusCode).toBe(404);

    const revoked = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${projectA.projectId}/tokens/${token.tokenId}/revoke`,
    });
    expect(revoked.statusCode).toBe(204);

    const afterRevoke = await app.inject({
      method: "GET",
      url: `/api/v1/ci/datasets/${datasetA}/revisions/${revisionA}`,
      headers: { authorization: `Bearer ${token.token}` },
    });
    expect(afterRevoke.statusCode).toBe(401);
  });

  it("links human review scores to evaluator calibration", async () => {
    const evaluator = await pool.query<{
      id: string;
      score_config_id: string;
      name: string;
    }>(
      `select id, score_config_id, name
       from evaluator_versions
       where project_id = $1 and name = 'Shared evaluator'`,
      [projectA.projectId],
    );
    const selected = evaluator.rows[0]!;
    await pool.query(
      `insert into scores (
        trace_id, name, value, source, evaluator_version,
        evaluator_version_id, score_config_id, data_type
      ) values (
        $1, $2, $3::jsonb, 'llm', $4, $5, $6, 'numeric'
      )`,
      [
        traceA,
        selected.name,
        JSON.stringify({ score: 0.8, pass: true }),
        `${selected.name}@v1`,
        selected.id,
        selected.score_config_id,
      ],
    );
    const review = await app.inject({
      method: "POST",
      url: `/api/v1/traces/${traceA}/reviews`,
      headers: projectHeaders(projectA.projectId),
      payload: {
        status: "resolved",
        comment: "Human disagrees with the Judge",
        humanJudgment: {
          evaluatorVersionId: selected.id,
          score: 0.2,
        },
      },
    });
    expect(review.statusCode).toBe(201);
    expect(review.json()).toMatchObject({
      humanJudgment: {
        evaluatorVersionId: selected.id,
        score: 0.2,
        passed: false,
      },
    });

    const calibration = await app.inject({
      method: "GET",
      url: `/api/v1/evaluators/${selected.id}/calibration`,
      headers: projectHeaders(projectA.projectId),
    });
    expect(calibration.statusCode).toBe(200);
    expect(calibration.json()).toMatchObject({
      totalJudged: 1,
      agreed: 0,
      agreementRate: 0,
      confusionMatrix: {
        humanPassJudgePass: 0,
        humanPassJudgeFail: 0,
        humanFailJudgePass: 1,
        humanFailJudgeFail: 0,
      },
      disagreementSamples: [
        expect.objectContaining({
          traceId: traceA,
          humanScore: 0.2,
          judgeScore: 0.8,
        }),
      ],
    });
  });

  it("adds feedback and online evaluation quality to metrics", async () => {
    const evaluator = await pool.query<{ id: string }>(
      `select id from evaluator_versions
       where project_id = $1 and name = 'Shared evaluator'`,
      [projectA.projectId],
    );
    const evaluatorId = evaluator.rows[0]!.id;
    const automation = await pool.query<{ id: string }>(
      `insert into evaluation_automations (
        project_id, evaluator_version_id, mode, selector,
        created_by_subject, created_by_name
      ) values (
        $1, $2, 'async', '{}'::jsonb, 'test', 'Test'
      ) returning id`,
      [projectA.projectId, evaluatorId],
    );
    await pool.query(
      `insert into feedback (
        project_id, trace_id, type, event_id
      ) values ($1, $2, 'thumbs_down', 'metrics-quality-feedback')`,
      [projectA.projectId, traceA],
    );
    await pool.query(
      `insert into evaluation_automation_executions (
        project_id, automation_id, evaluator_version_id, trace_id,
        subject_key, trigger_source, status, score, passed, completed_at
      ) values (
        $1, $2, $3, $4, $4, 'online', 'completed', 0.8, true, now()
      )`,
      [
        projectA.projectId,
        automation.rows[0]!.id,
        evaluatorId,
        traceA,
      ],
    );
    await createPostgresMetricsRollupStore(pool).rebuildBucket(
      projectA.projectId,
      metricBucketStart(new Date(), "hour"),
    );
    const startedAfter = new Date(Date.now() - 60 * 60 * 1000);
    const overview = await app.inject({
      method: "GET",
      url:
        "/api/v1/metrics/overview?appName=isolation-a&startedAfter=" +
        encodeURIComponent(startedAfter.toISOString()),
      headers: projectHeaders(projectA.projectId),
    });
    expect(overview.statusCode).toBe(200);
    expect(overview.json()).toMatchObject({
      summary: {
        traceCount: 1,
        negativeFeedbackTraceCount: 1,
        negativeFeedbackRate: 1,
        onlineEvaluationCount: 1,
        passedEvaluationCount: 1,
        onlineEvaluationPassRate: 1,
        averageScore: 0.8,
      },
    });
  });

  it("groups prompt versions and compares immutable content", async () => {
    const name = `Prompt group ${suffix}`;
    const versions = [
      {
        promptVersion: `group-${suffix}-v1`,
        content: "Answer with evidence.\nRefund normally.",
      },
      {
        promptVersion: `group-${suffix}-v2`,
        content: "Answer with evidence.\nRefund fully.",
      },
    ];
    for (const version of versions) {
      const created = await app.inject({
        method: "POST",
        url: "/api/v1/prompts",
        headers: projectHeaders(projectA.projectId),
        payload: {
          promptVersion: version.promptVersion,
          name,
          content: version.content,
        },
      });
      expect(created.statusCode).toBe(201);
      expect(created.json()).toMatchObject({
        promptVersion: version.promptVersion,
        contentAvailable: true,
      });
    }

    const registry = await app.inject({
      method: "GET",
      url: "/api/v1/prompts",
      headers: projectHeaders(projectA.projectId),
    });
    expect(registry.statusCode).toBe(200);
    expect(registry.json()).toMatchObject({
      groups: expect.arrayContaining([
        expect.objectContaining({
          name,
          activeVersion: versions[1]?.promptVersion,
          versions: expect.arrayContaining([
            expect.objectContaining({
              promptVersion: versions[0]?.promptVersion,
            }),
            expect.objectContaining({
              promptVersion: versions[1]?.promptVersion,
            }),
          ]),
        }),
      ]),
    });

    const comparison = await app.inject({
      method: "GET",
      url:
        "/api/v1/prompts/compare?baseline=" +
        encodeURIComponent(versions[0]!.promptVersion) +
        "&candidate=" +
        encodeURIComponent(versions[1]!.promptVersion),
      headers: projectHeaders(projectA.projectId),
    });
    expect(comparison.statusCode).toBe(200);
    expect(comparison.json()).toMatchObject({
      diff: expect.arrayContaining([
        { kind: "removed", text: "Refund normally." },
        { kind: "added", text: "Refund fully." },
      ]),
    });
  });

  it("paginates candidate discovery and removes handled traces", async () => {
    const now = Date.now();
    const candidateTraceIds = Array.from(
      { length: 5 },
      (_, index) => `candidate-${suffix}-${index}`,
    );
    for (const [index, traceId] of candidateTraceIds.entries()) {
      const startedAt = new Date(now - index * 1_000);
      await insertTrace(
        pool,
        projectA.projectId,
        traceId,
        null,
        `candidate-${index}`,
        startedAt,
      );
      await pool.query(
        `insert into feedback (
          project_id, trace_id, type, event_id
        ) values ($1, $2, 'thumbs_down', $3)`,
        [projectA.projectId, traceId, `candidate-feedback-${index}`],
      );
    }

    const first = await app.inject({
      method: "GET",
      url: "/api/v1/candidates?filter=active&limit=2",
      headers: projectHeaders(projectA.projectId),
    });
    expect(first.statusCode).toBe(200);
    const firstPage = first.json() as {
      total: number;
      counts: { active: number };
      items: Array<{ traceId: string }>;
      nextCursor: string | null;
    };
    expect(firstPage.total).toBe(5);
    expect(firstPage.counts.active).toBe(5);
    expect(firstPage.items).toHaveLength(2);
    expect(firstPage.nextCursor).not.toBeNull();

    const second = await app.inject({
      method: "GET",
      url:
        "/api/v1/candidates?filter=active&limit=2&cursor=" +
        encodeURIComponent(firstPage.nextCursor ?? ""),
      headers: projectHeaders(projectA.projectId),
    });
    expect(second.statusCode).toBe(200);
    const secondPage = second.json() as {
      items: Array<{ traceId: string }>;
    };
    expect(secondPage.items).toHaveLength(2);
    expect(
      secondPage.items.some((item) =>
        firstPage.items.some((previous) => previous.traceId === item.traceId),
      ),
    ).toBe(false);

    await pool.query(
      `insert into trace_reviews (
        project_id, trace_id, reviewer_subject, reviewer_name, status
      ) values ($1, $2, 'test', 'Test', 'resolved')`,
      [projectA.projectId, candidateTraceIds[0]],
    );
    await pool.query(
      `insert into dataset_items (
        dataset_revision_id, case_id, source_trace_id,
        input_content_ref, baseline_output_content_ref
      ) values ($1, $2, $3, 'input', 'output')`,
      [
        revisionA,
        `candidate-case-${suffix}`,
        candidateTraceIds[1],
      ],
    );
    const dismissed = await app.inject({
      method: "POST",
      url: `/api/v1/candidates/${candidateTraceIds[2]}/dismiss`,
      headers: projectHeaders(projectA.projectId),
      payload: { reason: "integration test" },
    });
    expect(dismissed.statusCode).toBe(200);

    const remaining = await app.inject({
      method: "GET",
      url: "/api/v1/candidates?filter=active&limit=50",
      headers: projectHeaders(projectA.projectId),
    });
    const remainingPage = remaining.json() as {
      total: number;
      counts: { active: number; dismissed: number };
      items: Array<{ traceId: string }>;
    };
    expect(remainingPage.total).toBe(2);
    expect(remainingPage.counts.active).toBe(2);
    expect(remainingPage.counts.dismissed).toBe(1);
    expect(remainingPage.items.map((item) => item.traceId)).not.toContain(
      candidateTraceIds[0],
    );
    expect(remainingPage.items.map((item) => item.traceId)).not.toContain(
      candidateTraceIds[1],
    );
  });

  it("scopes candidate counts and items by environment, time window, and project", async () => {
    const baseTime = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const inWindow = new Date(baseTime.getTime() + 30 * 60 * 1000);
    const outOfWindow = new Date(baseTime.getTime() - 48 * 60 * 60 * 1000);
    const traceProd = `scope-prod-${suffix}`;
    const traceStaging = `scope-staging-${suffix}`;
    const traceOld = `scope-old-${suffix}`;
    const traceOtherProject = `scope-proj-b-${suffix}`;

    for (const item of [
      {
        projectId: projectA.projectId,
        traceId: traceProd,
        environment: "prod",
        appName: "checkout-agent",
        serviceVersion: "2.1.0",
        startTime: inWindow,
      },
      {
        projectId: projectA.projectId,
        traceId: traceStaging,
        environment: "staging",
        appName: "checkout-agent",
        serviceVersion: "2.1.0",
        startTime: inWindow,
      },
      {
        projectId: projectA.projectId,
        traceId: traceOld,
        environment: "prod",
        appName: "checkout-agent",
        serviceVersion: "2.1.0",
        startTime: outOfWindow,
      },
      {
        projectId: projectB.projectId,
        traceId: traceOtherProject,
        environment: "prod",
        appName: "checkout-agent",
        serviceVersion: "2.1.0",
        startTime: inWindow,
      },
    ]) {
      await pool.query(
        `insert into traces (
          trace_id, project_id, root_span_id, app_name, run_name,
          service_name, service_version, environment, task_type, prompt_version,
          model, run_status, first_span_at, last_span_at, start_time, end_time,
          duration_ms, step_count, tool_error_count, input_tokens, output_tokens,
          cost_micros, currency, completeness, ingest_state, sealed_at
        ) values (
          $1, $2, $3, $4, 'scope run', 'worker', $5, $6, 'support', 'p1',
          'deepseek-flash', 'failed', $7, $7, $7, $7, 120, 1, 1, 10, 5, 20,
          'USD', 'complete', 'sealed_complete', $7
        )`,
        [
          item.traceId,
          item.projectId,
          `${item.traceId}-root`,
          item.appName,
          item.serviceVersion,
          item.environment,
          item.startTime,
        ],
      );
      await pool.query(
        "insert into trace_ownership (trace_id, project_id) values ($1, $2)",
        [item.traceId, item.projectId],
      );
    }

    const params = new URLSearchParams({
      filter: "runtime_failure",
      environment: "prod",
      appName: "checkout-agent",
      serviceVersion: "2.1.0",
      startedAfter: baseTime.toISOString(),
      startedBefore: new Date(baseTime.getTime() + 60 * 60 * 1000).toISOString(),
    });
    const resA = await app.inject({
      method: "GET",
      url: `/api/v1/candidates?${params.toString()}`,
      headers: projectHeaders(projectA.projectId),
    });
    expect(resA.statusCode).toBe(200);
    const bodyA = resA.json() as {
      total: number;
      counts: { active: number; runtimeFailure: number };
      items: Array<{ traceId: string }>;
    };
    expect(bodyA.total).toBe(1);
    expect(bodyA.counts.active).toBe(1);
    expect(bodyA.counts.runtimeFailure).toBe(1);
    expect(bodyA.items.map((item) => item.traceId)).toEqual([traceProd]);

    const resB = await app.inject({
      method: "GET",
      url: `/api/v1/candidates?${params.toString()}`,
      headers: projectHeaders(projectB.projectId),
    });
    expect(resB.statusCode).toBe(200);
    const bodyB = resB.json() as {
      total: number;
      items: Array<{ traceId: string }>;
    };
    expect(bodyB.total).toBe(1);
    expect(bodyB.items.map((item) => item.traceId)).toEqual([traceOtherProject]);
  });
});

function projectHeaders(projectId: string) {
  return { "x-runprism-project-id": projectId };
}

async function insertTrace(
  pool: Pool,
  projectId: string,
  traceId: string,
  sessionId: string | null,
  suffix: string,
  now: Date,
) {
  await pool.query(
    `insert into traces (
      trace_id, project_id, session_id, root_span_id, app_name, run_name,
      service_name, service_version, environment, task_type, prompt_version,
      model, run_status, first_span_at, last_span_at, start_time, end_time,
      duration_ms, step_count, tool_error_count, input_tokens, output_tokens,
      cost_micros, currency, completeness, ingest_state, sealed_at
    ) values (
      $1, $2, $3, $4, $5, $6, 'worker', '1.0.0', 'test', 'isolation',
      'prompt-v1', 'deepseek-flash', 'success', $7, $7, $7, $7, 100, 1, 0,
      10, 5, 20, 'USD', 'complete', 'sealed_complete', $7
    )`,
    [
      traceId,
      projectId,
      sessionId,
      `${traceId}-root`,
      `isolation-${suffix.toLowerCase()}`,
      `isolation run ${suffix}`,
      now,
    ],
  );
  await pool.query(
    "insert into trace_ownership (trace_id, project_id) values ($1, $2)",
    [traceId, projectId],
  );
}
