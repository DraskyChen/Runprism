import { describe, expect, it, vi } from "vitest";

import { buildApp } from "../src/app.js";
import type { ServerDependencies } from "../src/application/dependencies.js";
import { createOtlpIngestService } from "../src/application/ingest.js";
import { createTraceQueryService } from "../src/application/traces.js";
import {
  HUMAN_SESSION_COOKIE,
  OIDC_STATE_COOKIE,
} from "../src/http/auth-context.js";
import { createDevHumanAuth } from "../src/infrastructure/auth/dev-auth.js";
import { otlpCodec } from "../src/infrastructure/otlp/codec.js";

describe("Runprism server", () => {
  it("exposes service and contract health without starting a listening socket", async () => {
    const app = buildApp({
      dependencies: testDependencies(),
    });
    const response = await app.inject({
      method: "GET",
      url: "/healthz",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: "ok",
      schemaVersion: "0.1",
      database: "connected",
    });
    await app.close();
  });

  it("returns the account avatar with the current principal", async () => {
    const app = buildApp({
      dependencies: testDependencies({
        humanAuth: createDevHumanAuth({
          subject: "avatar-user",
          displayName: "Avatar User",
          email: "avatar@example.com",
          avatarUrl: "https://images.example.com/avatar.png",
          role: "viewer",
        }),
      }),
    });
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/me",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      displayName: "Avatar User",
      avatarUrl: "https://images.example.com/avatar.png",
    });
    await app.close();
  });

  it("rejects an invalid OTLP body through the protobuf endpoint", async () => {
    const app = buildApp({
      dependencies: testDependencies({
        ingest: createOtlpIngestService(otlpCodec, {
          persist: async () => ({ acceptedCount: 0, rejectedCount: 0 }),
        }),
      }),
    });
    const response = await app.inject({
      method: "POST",
      url: "/v1/traces",
      payload: Buffer.from([0]),
      headers: {
        "content-type": "application/x-protobuf",
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      code: "OTLP_INGEST_FAILED",
    });
    await app.close();
  });

  it("delegates trace queries through the application service", async () => {
    const list = vi.fn().mockResolvedValue({
      items: [],
      nextCursor: null,
    });
    const app = buildApp({
      dependencies: testDependencies({
        traces: createTraceQueryService(
          {
            list,
            listSessions: async () => [],
            listBySession: async () => [],
            get: async () => null,
          },
          { now: () => new Date("2026-11-21T12:00:00.000Z") },
        ),
      }),
    });

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/traces?status=failed&limit=25",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ items: [], nextCursor: null });
    expect(list).toHaveBeenCalledWith({
      status: "failed",
      startedAfter: "2026-11-20T12:00:00.000Z",
      limit: 25,
    });
    await app.close();
  });

  it("rejects ingest before calling the ingest service when authorization fails", async () => {
    const receive = vi.fn();
    const app = buildApp({
      dependencies: testDependencies({
        authorizeIngest: () => false,
        ingest: { receive },
      }),
    });

    const response = await app.inject({
      method: "POST",
      url: "/v1/traces",
      payload: Buffer.from([]),
      headers: {
        "content-type": "application/x-protobuf",
      },
    });

    expect(response.statusCode).toBe(401);
    expect(receive).not.toHaveBeenCalled();
    await app.close();
  });

  it("requires the application credential for feedback writes", async () => {
    const create = vi.fn();
    const app = buildApp({
      dependencies: testDependencies({
        authorizeIngest: () => false,
        feedback: { create },
      }),
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/feedback",
      payload: {
        traceId: "trace-1",
        eventId: "event-1",
        type: "thumbs_down",
      },
    });

    expect(response.statusCode).toBe(401);
    expect(create).not.toHaveBeenCalled();
    await app.close();
  });

  it("prevents metadata-only viewers from writing a review", async () => {
    const create = vi.fn();
    const app = buildApp({
      dependencies: testDependencies({
        humanAuth: createDevHumanAuth({
          subject: "viewer",
          displayName: "Viewer",
          email: null,
          role: "viewer",
        }),
        reviews: { create },
      }),
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/traces/trace-1/reviews",
      payload: {
        status: "resolved",
      },
    });

    expect(response.statusCode).toBe(403);
    expect(create).not.toHaveBeenCalled();
    await app.close();
  });

  it("previews evaluation candidate coverage through the workbench API", async () => {
    const preflight = vi.fn().mockResolvedValue({
      datasetId: "00000000-0000-4000-8000-000000000003",
      datasetName: "Refund regressions",
      datasetRevisionId: "00000000-0000-4000-8000-000000000001",
      datasetRevision: 1,
      totalCases: 1,
      readyCases: 1,
      missingCases: 0,
      ambiguousCases: 0,
      cases: [],
    });
    const app = buildApp({
      dependencies: testDependencies({
        evaluations: {
          ...testDependencies().evaluations,
          preflight,
        },
      }),
    });
    const payload = {
      datasetRevisionId: "00000000-0000-4000-8000-000000000001",
      traceSelector: { promptVersion: "prompt-v3" },
    };

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/evaluations/preflight",
      payload,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      readyCases: 1,
      totalCases: 1,
    });
    expect(preflight).toHaveBeenCalledWith(payload);
    await app.close();
  });

  it("configures online evaluation for a saved evaluator", async () => {
    const upsert = vi.fn().mockResolvedValue({
      automationId: "00000000-0000-4000-8000-000000000030",
      evaluatorId: "00000000-0000-4000-8000-000000000020",
      evaluatorName: "valid-json",
      evaluatorVersion: 1,
      evaluatorKind: "json_valid",
      mode: "realtime",
      targetType: "trace",
      spanSelector: {},
      selector: { environment: "prod" },
      sampleRate: 0.1,
      enabled: true,
      lastScanAt: "2026-12-03T09:00:00.000Z",
      createdAt: "2026-12-03T09:00:00.000Z",
      stats: {
        pending: 0,
        running: 0,
        completed: 0,
        unscorable: 0,
        failed: 0,
        deepReviews: 0,
      },
    });
    const dependencies = testDependencies();
    const app = buildApp({
      dependencies: testDependencies({
        automations: {
          ...dependencies.automations,
          upsert,
        },
      }),
    });
    const payload = {
      evaluatorId: "00000000-0000-4000-8000-000000000020",
      selector: { environment: "prod" },
      sampleRate: 0.1,
    };

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/evaluation-automations",
      payload,
    });

    expect(response.statusCode).toBe(201);
    expect(upsert).toHaveBeenCalledWith(expect.anything(), payload);
    expect(response.json()).toMatchObject({ mode: "realtime" });
    await app.close();
  });

  it("prevents metadata-only viewers from creating datasets", async () => {
    const create = vi.fn();
    const app = buildApp({
      dependencies: testDependencies({
        humanAuth: createDevHumanAuth({
          subject: "viewer",
          displayName: "Viewer",
          email: null,
          role: "viewer",
        }),
        datasets: {
          ...testDependencies().datasets,
          create,
        },
      }),
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/datasets",
      payload: { name: "Regression cases" },
    });

    expect(response.statusCode).toBe(403);
    expect(create).not.toHaveBeenCalled();
    await app.close();
  });

  it("rejects malformed content IDs before querying object metadata", async () => {
    const get = vi.fn();
    const app = buildApp({
      dependencies: testDependencies({
        content: {
          upload: async () => {
            throw new Error("not configured");
          },
          get,
          copy: async () => {
            throw new Error("not configured");
          },
          discard: async () => undefined,
          auditDenied: async () => undefined,
        },
      }),
    });

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/content/not-a-uuid",
    });

    expect(response.statusCode).toBe(404);
    expect(get).not.toHaveBeenCalled();
    await app.close();
  });

  it("requires a human session for trace metadata", async () => {
    const devAuth = createDevHumanAuth({
      subject: "tester",
      displayName: "Tester",
      email: null,
      role: "admin",
    });
    const app = buildApp({
      dependencies: testDependencies({
        humanAuth: {
          ...devAuth,
          authenticate: async () => null,
        },
      }),
    });

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/traces",
    });

    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("audits metadata-only viewers before denying content", async () => {
    const get = vi.fn();
    const auditDenied = vi.fn().mockResolvedValue(undefined);
    const app = buildApp({
      dependencies: testDependencies({
        humanAuth: createDevHumanAuth({
          subject: "viewer",
          displayName: "Viewer",
          email: null,
          role: "viewer",
        }),
        content: {
          upload: async () => {
            throw new Error("not configured");
          },
          get,
          copy: async () => {
            throw new Error("not configured");
          },
          discard: async () => undefined,
          auditDenied,
        },
      }),
    });
    const contentId = "00000000-0000-4000-8000-000000000001";

    const response = await app.inject({
      method: "GET",
      url: `/api/v1/content/${contentId}`,
    });

    expect(response.statusCode).toBe(403);
    expect(auditDenied).toHaveBeenCalledWith(contentId, "viewer");
    expect(get).not.toHaveBeenCalled();
    await app.close();
  });

  it("writes Runprism auth cookies and reads OIDC state", async () => {
    const principal = {
      subject: "oidc-user",
      displayName: "OIDC User",
      email: null,
      role: "admin" as const,
    };
    const beginLogin = vi.fn().mockResolvedValue({
      authorizationUrl: "https://id.example.test/authorize",
      stateToken: "oidc-state",
      maxAgeSeconds: 600,
    });
    const completeLogin = vi.fn().mockResolvedValue({
      sessionToken: "new-session",
      maxAgeSeconds: 28_800,
      principal,
      returnTo: "/console",
    });
    const app = buildApp({
      dependencies: testDependencies({
        humanAuth: {
          mode: "oidc",
          beginLogin,
          completeLogin,
          authenticate: async () => principal,
          logout: async () => undefined,
        },
      }),
    });

    const loginResponse = await app.inject({
      method: "GET",
      url: "/auth/login?returnTo=/console",
    });
    const loginCookies = setCookieHeaders(loginResponse.headers["set-cookie"]);
    expect(loginCookies.join("\n")).toContain(
      `${OIDC_STATE_COOKIE}=oidc-state`,
    );

    const callbackResponse = await app.inject({
      method: "GET",
      url: "/auth/callback?code=code&state=oidc-state",
      headers: {
        cookie: `${OIDC_STATE_COOKIE}=oidc-state`,
      },
    });
    expect(completeLogin).toHaveBeenCalledWith(
      "oidc-state",
      expect.any(URL),
    );
    const callbackCookies = setCookieHeaders(
      callbackResponse.headers["set-cookie"],
    );
    expect(callbackCookies.join("\n")).toContain(
      `${HUMAN_SESSION_COOKIE}=new-session`,
    );
    await app.close();
  });

  it("revokes and clears the session cookie on logout", async () => {
    const logout = vi.fn().mockResolvedValue(undefined);
    const devAuth = createDevHumanAuth({
      subject: "test-reviewer",
      displayName: "Test Reviewer",
      email: null,
      role: "admin",
    });
    const app = buildApp({
      dependencies: testDependencies({
        humanAuth: {
          ...devAuth,
          logout,
        },
      }),
    });

    const response = await app.inject({
      method: "POST",
      url: "/auth/logout",
      headers: {
        cookie: `${HUMAN_SESSION_COOKIE}=new-session`,
      },
    });

    expect(response.statusCode).toBe(204);
    expect(logout).toHaveBeenCalledWith("new-session");
    const cookies = setCookieHeaders(response.headers["set-cookie"]).join("\n");
    expect(cookies).toContain(`${HUMAN_SESSION_COOKIE}=`);
    await app.close();
  });
});

function setCookieHeaders(value: string | string[] | undefined): string[] {
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

function testDependencies(
  overrides: Partial<ServerDependencies> = {},
): ServerDependencies {
  return {
    healthCheck: async () => undefined,
    humanAuth: createDevHumanAuth({
      subject: "test-reviewer",
      displayName: "Test Reviewer",
      email: "reviewer@example.com",
      role: "admin",
    }),
    traces: {
      list: async () => ({ items: [], nextCursor: null }),
      listSessions: async () => ({
        windowHours: 720,
        generatedAt: "2026-11-24T10:00:00.000Z",
        items: [],
      }),
      getSession: async () => null,
      get: async () => null,
    },
    ingest: {
      receive: async () => {
        throw new Error("not configured");
      },
    },
    content: {
      upload: async () => {
        throw new Error("not configured");
      },
      get: async () => {
        throw new Error("not configured");
      },
      copy: async () => {
        throw new Error("not configured");
      },
      discard: async () => undefined,
      auditDenied: async () => undefined,
    },
    candidates: {
      list: async () => ({
        windowHours: 720,
        generatedAt: "2026-11-24T10:00:00.000Z",
        counts: {
          active: 0,
          negativeFeedback: 0,
          reviewOpen: 0,
          runtimeFailure: 0,
          evaluationFailed: 0,
          evaluationBlocked: 0,
          dismissed: 0,
        },
        items: [],
      }),
      dismiss: async (traceId) => ({ traceId, dismissed: true }),
      restore: async (traceId) => ({ traceId, dismissed: false }),
    },
    datasets: {
      list: async () => [],
      get: async () => null,
      getRevision: async () => null,
      compareRevisions: async () => null,
      create: async () => {
        throw new Error("not configured");
      },
      createRevision: async () => {
        throw new Error("not configured");
      },
      importRevision: async () => {
        throw new Error("not configured");
      },
    },
    evaluations: {
      list: async () => [],
      listEvaluators: async () => [],
      createEvaluator: async (_principal, input) => ({
        evaluatorId: "00000000-0000-4000-8000-000000000020",
        evaluator: input.evaluator,
        createdBy: "Reviewer One",
        createdAt: "2026-11-24T10:00:00.000Z",
      }),
      get: async () => null,
      preflight: async () => ({
        datasetId: "00000000-0000-4000-8000-000000000003",
        datasetName: "Refund regressions",
        datasetRevisionId: "00000000-0000-4000-8000-000000000001",
        datasetRevision: 1,
        totalCases: 0,
        readyCases: 0,
        missingCases: 0,
        ambiguousCases: 0,
        cases: [],
      }),
      trial: async () => {
        throw new Error("not configured");
      },
      create: async () => {
        throw new Error("not configured");
      },
      cancel: async () => null,
      compare: async () => {
        throw new Error("not configured");
      },
    },
    automations: {
      list: async () => [],
      upsert: async (_principal, input) => ({
        automationId: "00000000-0000-4000-8000-000000000030",
        evaluatorId: input.evaluatorId,
        evaluatorName: "valid-json",
        evaluatorVersion: 1,
        evaluatorKind: "json_valid",
        mode: "realtime",
        selector: input.selector,
        sampleRate: input.sampleRate,
        enabled: input.enabled ?? true,
        lastScanAt: "2026-12-03T09:00:00.000Z",
        createdAt: "2026-12-03T09:00:00.000Z",
      }),
      setEnabled: async (automationId, enabled) => ({
        automationId,
        evaluatorId: "00000000-0000-4000-8000-000000000020",
        evaluatorName: "valid-json",
        evaluatorVersion: 1,
        evaluatorKind: "json_valid",
        mode: "realtime",
        targetType: "trace",
        spanSelector: {},
        selector: {},
        sampleRate: 1,
        enabled,
        lastScanAt: "2026-12-03T09:00:00.000Z",
        createdAt: "2026-12-03T09:00:00.000Z",
        stats: {
          pending: 0,
          running: 0,
          completed: 0,
          unscorable: 0,
          failed: 0,
          deepReviews: 0,
        },
      }),
      backfill: async (automationId) => ({
        automationId,
        queued: 0,
      }),
      listDeepReviewRules: async () => [],
      createDeepReviewRule: async (_principal, input) => ({
        ruleId: "00000000-0000-4000-8000-000000000040",
        sourceAutomationId: input.sourceAutomationId,
        evaluatorId: input.evaluatorId,
        evaluatorName: "correctness",
        evaluatorVersion: 1,
        evaluatorKind: "llm_judge",
        triggerOn: input.triggerOn,
        sampleRate: input.sampleRate,
        enabled: true,
        createdAt: "2026-12-03T09:00:00.000Z",
      }),
      deleteDeepReviewRule: async () => undefined,
      preview: async () => ({
        matched: 0,
        eligible: 0,
        sampled: 0,
        estimatedJudgeCostMicros: null,
      }),
      listExecutions: async () => [],
      retryExecution: async () => undefined,
    },
    feedback: {
      create: async () => {
        throw new Error("not configured");
      },
    },
    metrics: {
      overview: async () => {
        throw new Error("not configured");
      },
      breakdown: async () => {
        throw new Error("not configured");
      },
    },
    reviews: {
      create: async () => {
        throw new Error("not configured");
      },
    },
    operations: {
      ingestHealth: async () => {
        throw new Error("not configured");
      },
    },
    prompts: {
      list: async () => ({
        entries: [],
        observedUnregistered: [],
      }),
      get: async () => null,
      create: async (_principal, input) => ({
        promptVersion: input.promptVersion,
        name: input.name ?? input.promptVersion,
        owner: input.owner ?? "Test Reviewer",
        description: input.description ?? null,
        status: input.status ?? "active",
        traceCount: 0,
        datasetCount: 0,
        evaluationCount: 0,
        lastSeenAt: null,
        createdAt: "2026-11-24T10:00:00.000Z",
        updatedAt: "2026-11-24T10:00:00.000Z",
      }),
      update: async (_principal, promptVersion, input) => ({
        prompt: {
          promptVersion,
          name: input.name ?? "prompt",
          owner: input.owner ?? null,
          description: input.description ?? null,
          status: input.status ?? "active",
          traceCount: 0,
          datasetCount: 0,
          evaluationCount: 0,
          lastSeenAt: null,
          createdAt: "2026-11-24T10:00:00.000Z",
          updatedAt: "2026-11-24T10:00:00.000Z",
        },
        history: [],
      }),
    },
    authorizeIngest: () => true,
    ...overrides,
  };
}

