import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createReplayService,
  ReplayNotFoundError,
} from "../src/application/replay.js";
import type { HumanPrincipal } from "../src/application/auth.js";
import { createPostgresReplayRepository } from "../src/infrastructure/postgres/replay-repository.js";

const DATABASE_URL = process.env.RUNPRISM_TEST_DATABASE_URL;
const describeIfDb = DATABASE_URL ? describe : describe.skip;
const ENCRYPTION_KEY = "runprism-replay-integration-encryption-key-32b";

const ADMIN: HumanPrincipal = {
  subject: "integration-admin",
  displayName: "Integration Admin",
  email: "admin@runprism.test",
  role: "admin",
};

const REVIEWER: HumanPrincipal = {
  subject: "integration-reviewer",
  displayName: "Integration Reviewer",
  email: "reviewer@runprism.test",
  role: "reviewer",
};

describeIfDb("Replay integration (real Postgres)", () => {
  let pool: Pool;
  const projectA = randomUUID();
  const projectB = randomUUID();
  const traceA = `replay-int-trace-${randomUUID()}`;

  beforeAll(async () => {
    pool = new Pool({ connectionString: DATABASE_URL });
    await pool.query(
      `insert into projects (id, slug, name)
       values ($1, $2, 'Replay Project A'), ($3, $4, 'Replay Project B')`,
      [
        projectA,
        `replay-a-${projectA.slice(0, 8)}`,
        projectB,
        `replay-b-${projectB.slice(0, 8)}`,
      ],
    );
    await pool.query(
      `insert into traces (
        trace_id, project_id, root_span_id, app_name, run_name, service_name,
        service_version, environment, run_status, first_span_at, last_span_at,
        start_time, end_time, duration_ms, step_count, llm_call_count,
        tool_call_count, tool_error_count, input_tokens, output_tokens,
        currency, completeness, ingest_state, sealed_at, aggregation_revision
      ) values (
        $1, $2, 'root-span-1', 'support-app', 'support-agent', 'support-svc',
        'v1.0.0', 'production', 'success', now(), now(),
        now(), now(), 420, 1, 1,
        0, 0, 100, 40,
        'USD', 'complete', 'sealed_complete', now(), 1
      )`,
      [traceA, projectA],
    );
  });

  afterAll(async () => {
    await pool.query(`delete from replay_runs where project_id in ($1, $2)`, [
      projectA,
      projectB,
    ]);
    await pool.query(`delete from replay_targets where project_id in ($1, $2)`, [
      projectA,
      projectB,
    ]);
    await pool.query(`delete from traces where project_id in ($1, $2)`, [
      projectA,
      projectB,
    ]);
    await pool.query(`delete from projects where id in ($1, $2)`, [
      projectA,
      projectB,
    ]);
    await pool.end();
  });

  it("persists encrypted targets, executes isolated single-turn replay, and enforces cross-project isolation", async () => {
    const repository = createPostgresReplayRepository(pool);
    const service = createReplayService(
      repository,
      {
        complete: async (input) => ({
          outputText: `Echo(${input.model}): ${input.messages[input.messages.length - 1]?.content ?? ""}`,
          modelUsed: input.model,
          finishReason: "stop",
          inputTokens: 250,
          outputTokens: 120,
          cachedInputTokens: 0,
        }),
      },
      { encryptionKey: ENCRYPTION_KEY },
    );

    const created = await service.createTarget(
      ADMIN,
      {
        name: "Pilot Staging Model",
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-live-secret-abcd1234",
        allowedModels: ["gpt-4o-mini"],
        defaultModel: "gpt-4o-mini",
        dailyRequestLimit: 20,
        trafficTag: "runprism_replay",
      },
      projectA,
    );

    // Raw API key must never be stored in plaintext in Postgres
    const rawDbRow = await pool.query<{ encrypted_api_key: string }>(
      `select encrypted_api_key from replay_targets where id = $1`,
      [created.id],
    );
    expect(rawDbRow.rows[0]?.encrypted_api_key).not.toContain("sk-live-secret");

    const beforeTraceCount = await pool.query<{ count: string }>(
      `select count(*)::text as count from traces where project_id = $1`,
      [projectA],
    );

    // Execute replay tied to projectA's traceA
    const execution = await service.execute(
      REVIEWER,
      {
        targetId: created.id,
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: "Answer clearly." },
          { role: "user", content: "How do I reset my key?" },
        ],
        sourceTraceId: traceA,
        sourceSpanId: "llm-span-1",
      },
      projectA,
    );

    expect(execution.outputText).toBe("Echo(gpt-4o-mini): How do I reset my key?");
    expect(execution.run.trafficTag).toBe("runprism_replay");
    expect(execution.run.status).toBe("completed");
    expect(execution.run.sourceTraceId).toBe(traceA);

    // Production traces table must remain completely untouched
    const afterTraceCount = await pool.query<{ count: string }>(
      `select count(*)::text as count from traces where project_id = $1`,
      [projectA],
    );
    expect(afterTraceCount.rows[0]?.count).toBe(beforeTraceCount.rows[0]?.count);

    // Target usage counter updated in Postgres
    const configA = await service.getConfig(REVIEWER, projectA);
    expect(configA.targets[0]?.todayRequestCount).toBe(1);
    expect(configA.recentRuns).toHaveLength(1);

    // Cross-project isolation: projectB cannot see or execute projectA's target or trace
    const configB = await service.getConfig(ADMIN, projectB);
    expect(configB.targets).toHaveLength(0);
    await expect(
      service.execute(
        REVIEWER,
        {
          targetId: created.id,
          model: "gpt-4o-mini",
          messages: [{ role: "user", content: "Cross project attempt" }],
        },
        projectB,
      ),
    ).rejects.toBeInstanceOf(ReplayNotFoundError);

    const targetB = await service.createTarget(
      ADMIN,
      {
        name: "Project B Target",
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
        defaultModel: "gpt-4o-mini",
      },
      projectB,
    );
    await expect(
      service.execute(
        REVIEWER,
        {
          targetId: targetB.id,
          model: "gpt-4o-mini",
          messages: [{ role: "user", content: "Steal trace reference" }],
          sourceTraceId: traceA,
        },
        projectB,
      ),
    ).rejects.toBeInstanceOf(ReplayNotFoundError);
  });
});
