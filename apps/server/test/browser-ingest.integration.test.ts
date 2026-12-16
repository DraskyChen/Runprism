import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import type { CanonicalSpan } from "@runprism/contracts";
import { DEFAULT_PROJECT_ID } from "@runprism/contracts";
import { createPool } from "../src/db/pool.js";
import { createBrowserIngestService } from "../src/application/browser-ingest.js";
import { createPostgresBrowserIngestRepository } from "../src/infrastructure/postgres/browser-ingest-repository.js";
import { createPostgresContentRepository } from "../src/infrastructure/postgres/content-repository.js";
import { createPostgresFeedbackRepository } from "../src/infrastructure/postgres/feedback-repository.js";
import { createContentService } from "../src/application/content.js";
import { InvalidOtlpBatchError } from "../src/application/ingest.js";
import { persistBatch } from "../src/infrastructure/postgres/ingest-store.js";
import { createPostgresAggregationJobStore } from "../../worker/src/infrastructure/postgres/aggregation-job-store.js";
import { aggregateTraceSpans } from "../../worker/src/domain/trace-aggregation.js";
const enabled = process.env.RUNPRISM_INTEGRATION === "1";
describe.skipIf(!enabled)("browser PostgreSQL boundaries", () => {
  const pool = createPool({ connectionString: process.env.DATABASE_URL });
  const repository = createPostgresBrowserIngestRepository(pool);
  const service = createBrowserIngestService(repository);
  const admin = {
    subject: "browser-test",
    displayName: "Browser test",
    email: null,
    role: "admin" as const,
  };
  let first: Awaited<ReturnType<typeof service.issue>>;
  let second: Awaited<ReturnType<typeof service.issue>>;
  beforeAll(async () => {
    const input = {
      name: "browser-test",
      origins: ["https://app.example"],
      appName: "browser-integration",
      environment: "test" as const,
      expiresAt: new Date(Date.now() + 60000).toISOString(),
      contentEnabled: true,
    };
    first = await service.issue(admin, DEFAULT_PROJECT_ID, input);
    second = await service.issue(admin, DEFAULT_PROJECT_ID, input);
  });
  afterAll(async () => {
    await pool.end();
  });
  function input(spans: CanonicalSpan[], keyId = first.record.id) {
    return {
      projectId: DEFAULT_PROJECT_ID,
      credentialKind: "browser" as const,
      browserKeyId: keyId,
      payload: new Uint8Array(),
      rejected: [],
      spans,
    };
  }
  it("hashes, rotates, expires and revokes credentials without retaining the raw key", async () => {
    const row = (
      await pool.query(
        "select key_hash from browser_ingest_keys where id = $1",
        [first.record.id],
      )
    ).rows[0];
    expect(row.key_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.key_hash).not.toBe(first.key);
    expect(
      (await service.authenticate(`Bearer ${first.key}`, "https://app.example"))
        ?.tokenId,
    ).toBe(first.record.id);
    expect(
      await service.authenticate(`Bearer ${first.key}`, "https://evil.example"),
    ).toBeNull();
    const rotate = await service.issue(admin, DEFAULT_PROJECT_ID, {
      ...first.record,
      name: "rotate",
    });
    await service.revoke(admin, DEFAULT_PROJECT_ID, rotate.record.id);
    expect(
      await service.authenticate(`Bearer ${rotate.key}`, "https://app.example"),
    ).toBeNull();
    const expired = await service.issue(admin, DEFAULT_PROJECT_ID, {
      ...first.record,
      name: "expired",
    });
    await pool.query(
      "update browser_ingest_keys set expires_at = now() - interval '1 second' where id = $1",
      [expired.record.id],
    );
    expect(
      await service.authenticate(
        `Bearer ${expired.key}`,
        "https://app.example",
      ),
    ).toBeNull();
  });
  it("atomically blocks cross-category/key appends and deduplicates same-ID retries", async () => {
    const root = span();
    expect(
      (await persistBatch(pool, input([root]), { maxLatenessHours: 24 }))
        .acceptedCount,
    ).toBe(1);
    expect(
      (await persistBatch(pool, input([root]), { maxLatenessHours: 24 }))
        .acceptedCount,
    ).toBe(0);
    const duplicateCount = await pool.query(
      "select count(*) from spans where trace_id = $1",
      [root.traceId],
    );
    expect(Number(duplicateCount.rows[0].count)).toBe(1);
    const newTrace = span();
    await expect(
      persistBatch(
        pool,
        input(
          [
            newTrace,
            { ...root, spanId: randomUUID().replaceAll("-", "").slice(0, 16) },
          ],
          second.record.id,
        ),
        { maxLatenessHours: 24 },
      ),
    ).rejects.toBeInstanceOf(InvalidOtlpBatchError);
    expect(
      (
        await pool.query("select 1 from spans where trace_id = $1", [
          newTrace.traceId,
        ])
      ).rows,
    ).toHaveLength(0);
    expect(
      (
        await pool.query("select 1 from trace_ownership where trace_id = $1", [
          newTrace.traceId,
        ])
      ).rows,
    ).toHaveLength(0);
    expect(
      (
        await persistBatch(
          pool,
          {
            ...input([{ ...root, spanId: "a".repeat(16) }]),
            credentialKind: "project_token",
            browserKeyId: undefined,
          },
          { maxLatenessHours: 24 },
        )
      ).acceptedCount,
    ).toBe(0);
    const trusted = span();
    await persistBatch(
      pool,
      {
        ...input([trusted]),
        credentialKind: "project_token",
        browserKeyId: undefined,
      },
      { maxLatenessHours: 24 },
    );
    await expect(
      persistBatch(pool, input([{ ...trusted, spanId: "b".repeat(16) }]), {
        maxLatenessHours: 24,
      }),
    ).rejects.toBeInstanceOf(InvalidOtlpBatchError);
  });
  it("restricts content references to the uploading key and persists feedback source idempotently", async () => {
    const content = createContentService(
      {
        put: async () => undefined,
        get: async () => {
          throw new Error("unused");
        },
        delete: async () => undefined,
      },
      createPostgresContentRepository(pool),
      { maxBytes: 262144, retentionDays: 30 },
    );
    const stored = await content.upload(
      {
        ownerApp: "browser-integration",
        contentKind: "llm_input",
        mediaType: "text/plain",
        captureMode: "full",
        redactionRuleVersion: "v1",
        body: Buffer.from("hello"),
      },
      { projectId: DEFAULT_PROJECT_ID, browserKeyId: first.record.id },
    );
    const root = span();
    root.inputContentId = stored.contentId;
    await expect(
      persistBatch(pool, input([root], second.record.id), {
        maxLatenessHours: 24,
      }),
    ).rejects.toBeInstanceOf(InvalidOtlpBatchError);
    expect(
      (await persistBatch(pool, input([root]), { maxLatenessHours: 24 }))
        .acceptedCount,
    ).toBe(1);
    const store = createPostgresAggregationJobStore(pool);
    await store.transaction(async (transaction) => {
      const spans = await transaction.loadSpans(root.traceId);
      await transaction.saveTrace(
        aggregateTraceSpans(root.traceId, spans, {
          now: new Date(Date.now() + 120000),
          rootSealGraceMs: 1000,
          idleTimeoutMs: 1000,
        }),
      );
    });
    const feedback = createPostgresFeedbackRepository(pool);
    const request = {
      traceId: root.traceId,
      spanId: null,
      eventId: "stable",
      type: "thumbs_up" as const,
      actorRef: null,
      comment: null,
      credentialKind: "browser" as const,
      browserKeyId: first.record.id,
    };
    expect((await feedback.create(request, DEFAULT_PROJECT_ID)).created).toBe(
      true,
    );
    const retry = await feedback.create(request, DEFAULT_PROJECT_ID);
    expect(retry.created).toBe(false);
    expect(retry.feedback.credentialKind).toBe("browser");
    expect(
      await repository.ownsTrace(
        root.traceId,
        (await service.authenticate(
          `Bearer ${second.key}`,
          "https://app.example",
        ))!,
      ),
    ).toBe(false);
  });
  it("reserves quotas atomically across concurrent instances and keeps content bytes independent", async () => {
    const quota = await service.issue(admin, DEFAULT_PROJECT_ID, {
      ...first.record,
      name: "quota",
      requestsPerMinute: 1,
      contentBytesPerDay: 1,
    });
    const credential = (await service.authenticate(
      `Bearer ${quota.key}`,
      "https://app.example",
    ))!;
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        service.reserve(credential, "127.0.0.1", 10, 0),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await service.reserveDecoded(credential, "127.0.0.1", 100)).toBe(
      true,
    );
    expect(
      await service.reserveDecoded(
        credential,
        "127.0.0.1",
        quota.record.bytesPerDay,
      ),
    ).toBe(false);
    const contentQuota = await service.issue(admin, DEFAULT_PROJECT_ID, {
      ...first.record,
      name: "content-quota",
      contentBytesPerDay: 1,
    });
    const secondCredential = (await service.authenticate(
      `Bearer ${contentQuota.key}`,
      "https://app.example",
    ))!;
    expect(await service.reserve(secondCredential, "127.0.0.1", 10, 2)).toBe(
      false,
    );
    expect(await service.reserve(secondCredential, "127.0.0.1", 10, 0)).toBe(
      true,
    );
  });
});
function span(): CanonicalSpan {
  const now = Date.now();
  return {
    traceId: randomUUID().replaceAll("-", ""),
    spanId: randomUUID().replaceAll("-", "").slice(0, 16),
    name: "browser root",
    spanType: "agent.run",
    startTimeUnixNano: String(BigInt(now - 10) * 1000000n),
    endTimeUnixNano: String(BigInt(now) * 1000000n),
    status: "OK",
    serviceName: "browser",
    serviceVersion: "test",
    environment: "test",
    resourceAttributes: {
      "agent.app.name": "browser-integration",
      "agent.sdk.runtime": "browser",
    },
    attributes: {
      "agent.run.status": "success",
      "agent.run.expected_child_spans": 0,
    },
    events: [],
    contentRecorded: "metadata_only",
    schemaVersion: "0.1",
    receivedAt: new Date().toISOString(),
  };
}
