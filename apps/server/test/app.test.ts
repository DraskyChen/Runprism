import { Readable } from "node:stream";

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
    expect(list).toHaveBeenCalledWith(
      {
      projectId: "00000000-0000-4000-8000-000000000001",
      status: "failed",
      startedAfter: "2026-11-20T12:00:00.000Z",
      limit: 25,
      },
    );
    await app.close();
  });

  it("propagates the selected project through human query routes", async () => {
    const projectId = "00000000-0000-4000-8000-000000000002";
    const tracesList = vi.fn().mockResolvedValue({
      items: [],
      nextCursor: null,
    });
    const datasetsList = vi.fn().mockResolvedValue([]);
    const evaluationsList = vi.fn().mockResolvedValue([]);
    const automationsList = vi.fn().mockResolvedValue([]);
    const promptsList = vi.fn().mockResolvedValue({
      entries: [],
      observedUnregistered: [],
    });
    const metricsOverview = vi.fn().mockResolvedValue({});
    const operationsHealth = vi.fn().mockResolvedValue({});
    const app = buildApp({
      dependencies: testDependencies({
        traces: {
          ...testDependencies().traces,
          list: tracesList,
        },
        datasets: {
          ...testDependencies().datasets,
          list: datasetsList,
        },
        evaluations: {
          ...testDependencies().evaluations,
          list: evaluationsList,
        },
        automations: {
          ...testDependencies().automations,
          list: automationsList,
        },
        prompts: {
          ...testDependencies().prompts,
          list: promptsList,
        },
        metrics: {
          ...testDependencies().metrics,
          overview: metricsOverview,
        },
        operations: {
          ...testDependencies().operations,
          ingestHealth: operationsHealth,
        },
      }),
    });
    const headers = { "x-runprism-project-id": projectId };

    for (const url of [
      "/api/v1/traces",
      "/api/v1/datasets",
      "/api/v1/evaluations",
      "/api/v1/evaluation-automations",
      "/api/v1/prompts",
      "/api/v1/metrics/overview",
      "/api/v1/operations/ingest",
    ]) {
      expect((await app.inject({ method: "GET", url, headers })).statusCode)
        .toBe(200);
    }

    expect(tracesList.mock.calls[0]?.[1]).toBe(projectId);
    expect(datasetsList).toHaveBeenCalledWith(projectId);
    expect(evaluationsList).toHaveBeenCalledWith(projectId);
    expect(automationsList).toHaveBeenCalledWith(projectId);
    expect(promptsList).toHaveBeenCalledWith(projectId);
    expect(metricsOverview.mock.calls[0]?.[1]).toBe(projectId);
    expect(operationsHealth.mock.calls[0]?.[1]).toBe(projectId);
    await app.close();
  });

  it("rejects an invalid project header before dispatching", async () => {
    const app = buildApp({ dependencies: testDependencies() });
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/traces",
      headers: { "x-runprism-project-id": "not-a-project" },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      code: "PROJECT_CONTEXT_INVALID",
    });
    await app.close();
  });

  it("rejects ingest before calling the ingest service when authorization fails", async () => {
    const receive = vi.fn();
    const app = buildApp({
      dependencies: testDependencies({
        authorizeIngest: async () => null,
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
        authorizeIngest: async () => null,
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
    expect(preflight).toHaveBeenCalledWith(
      payload,
      "00000000-0000-4000-8000-000000000001",
    );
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
    expect(upsert).toHaveBeenCalledWith(
      expect.anything(),
      payload,
      "00000000-0000-4000-8000-000000000001",
    );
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

  it("scopes CI dataset and experiment routes to the Project API Token", async () => {
    const getRevisionForProject = vi.fn().mockResolvedValue({
      revisionId: "00000000-0000-4000-8000-000000000020",
      datasetId: "00000000-0000-4000-8000-000000000010",
      revision: 1,
      itemCount: 0,
      note: null,
      createdBy: "Reviewer",
      createdAt: "2026-12-10T00:00:00.000Z",
      items: [],
    });
    const hasRevisionForProject = vi.fn().mockResolvedValue(true);
    const createExperiment = vi.fn().mockResolvedValue({
      experimentId: "00000000-0000-4000-8000-000000000030",
      status: "queued",
    });
    const app = buildApp({
      dependencies: testDependencies({
        projects: {
          ...testDependencies().projects,
          authenticateRequest: vi.fn().mockResolvedValue({
            projectId: "00000000-0000-4000-8000-000000000001",
            tokenId: "00000000-0000-4000-8000-000000000002",
            scopes: [
              "datasets:read",
              "datasets:content:read",
              "experiments:run",
            ],
          }),
        },
        datasets: {
          ...testDependencies().datasets,
          getRevisionForProject,
          hasRevisionForProject,
        },
        evaluations: {
          ...testDependencies().evaluations,
          createExperiment,
        },
      }),
    });

    const revisionResponse = await app.inject({
      method: "GET",
      url: "/api/v1/ci/datasets/00000000-0000-4000-8000-000000000010/revisions/00000000-0000-4000-8000-000000000020",
      headers: { authorization: "Bearer rp_project_token" },
    });
    expect(revisionResponse.statusCode).toBe(200);
    expect(getRevisionForProject).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000010",
      "00000000-0000-4000-8000-000000000020",
    );

    const experimentResponse = await app.inject({
      method: "POST",
      url: "/api/v1/ci/experiments",
      headers: { authorization: "Bearer rp_project_token" },
      payload: {
        name: "CI regression",
        datasetRevisionId: "00000000-0000-4000-8000-000000000020",
        evaluatorIds: ["00000000-0000-4000-8000-000000000040"],
        traceSelector: {},
      },
    });
    expect(experimentResponse.statusCode).toBe(201);
    expect(hasRevisionForProject).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000020",
    );
    expect(createExperiment).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: "project-token:00000000-0000-4000-8000-000000000002",
        role: "reviewer",
      }),
      expect.objectContaining({ name: "CI regression" }),
      "00000000-0000-4000-8000-000000000001",
    );
    await app.close();
  });

  it("rejects a Project API Token without the required CI scope", async () => {
    const getRevisionForProject = vi.fn();
    const app = buildApp({
      dependencies: testDependencies({
        projects: {
          ...testDependencies().projects,
          authenticateRequest: async () => ({
            projectId: "00000000-0000-4000-8000-000000000001",
            tokenId: "00000000-0000-4000-8000-000000000002",
            scopes: ["ingest"],
          }),
        },
        datasets: {
          ...testDependencies().datasets,
          getRevisionForProject,
        },
      }),
    });

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/ci/datasets/00000000-0000-4000-8000-000000000010/revisions/00000000-0000-4000-8000-000000000020",
      headers: { authorization: "Bearer rp_project_token" },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({
      code: "PROJECT_SCOPE_REQUIRED",
    });
    expect(getRevisionForProject).not.toHaveBeenCalled();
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

  it("does not expose content owned by another project to a CI token", async () => {
    const auditDenied = vi.fn().mockResolvedValue(undefined);
    const app = buildApp({
      dependencies: testDependencies({
        projects: {
          ...testDependencies().projects,
          authenticateRequest: async () => ({
            projectId: "00000000-0000-4000-8000-000000000001",
            tokenId: "00000000-0000-4000-8000-000000000002",
            scopes: ["datasets:content:read"],
          }),
        },
        content: {
          upload: async () => {
            throw new Error("not configured");
          },
          get: async () => ({
            metadata: {
              contentId: "00000000-0000-4000-8000-000000000050",
              projectId: "00000000-0000-4000-8000-000000000099",
              objectKey: "content/test.txt",
              ownerApp: "test",
              contentKind: "dataset_input",
              mediaType: "text/plain",
              captureMode: "full",
              sizeBytes: 4,
              sha256: "hash",
              redactionRuleVersion: "v1",
              encryption: "managed",
              status: "available",
              expiresAt: null,
            },
            body: Readable.from([Buffer.from("test")]),
          }),
          copy: async () => {
            throw new Error("not configured");
          },
          discard: async () => undefined,
          auditDenied,
        },
      }),
    });

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/content/00000000-0000-4000-8000-000000000050",
      headers: { authorization: "Bearer rp_project_token" },
    });

    expect(response.statusCode).toBe(404);
    expect(auditDenied).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000050",
      "project-token:00000000-0000-4000-8000-000000000002",
    );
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
    issues: {
      list: async () => ({
        items: [],
        counts: {
          open: 0,
          new: 0,
          investigating: 0,
          awaitingVerification: 0,
          verified: 0,
          reopened: 0,
          ignored: 0,
          all: 0,
        },
        total: 0,
      }),
      get: async () => {
        throw new Error("not configured");
      },
      create: async () => {
        throw new Error("not configured");
      },
      update: async () => {
        throw new Error("not configured");
      },
      linkTrace: async () => {
        throw new Error("not configured");
      },
      removeTrace: async () => {
        throw new Error("not configured");
      },
      linkDatasetCase: async () => {
        throw new Error("not configured");
      },
      syncProject: async () => ({
        scannedTraces: 0,
        issuesTouched: 0,
        linksRecorded: 0,
      }),
    },
    replay: {
      getConfig: async () => ({
        targets: [],
        recentRuns: [],
        canReplay: true,
        canManageTargets: true,
      }),
      createTarget: async () => {
        throw new Error("not implemented");
      },
      updateTarget: async () => {
        throw new Error("not implemented");
      },
      deleteTarget: async () => undefined,
      execute: async () => {
        throw new Error("not implemented");
      },
    },
    reports: {
      list: async () => ({ items: [], total: 0 }),
      get: async () => {
        throw new Error("not configured");
      },
      getMarkdown: async () => "",
      create: async () => {
        throw new Error("not configured");
      },
    },
    datasets: {
      list: async () => [],
      hasProject: async () => true,
      get: async () => null,
      getRevision: async () => null,
      getRevisionForProject: async () => null,
      hasRevisionForProject: async () => true,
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
      listScoreConfigs: async () => [],
      createScoreConfig: async () => {
        throw new Error("not configured");
      },
      listExperiments: async () => [],
      getExperiment: async () => null,
      getExperimentForProject: async () => null,
      createExperiment: async () => {
        throw new Error("not configured");
      },
      compareExperiments: async () => {
        throw new Error("not configured");
      },
      compareExperimentsForProject: async () => {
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
    alerts: {
      overview: async () => ({
        rules: [],
        notification: {
          configured: false,
          enabled: false,
          webhookDomain: null,
          lastDeliveryAt: null,
          lastError: null,
          lastErrorAt: null,
        },
        events: [],
      }),
      createRule: async () => {
        throw new Error("not configured");
      },
      updateRule: async () => {
        throw new Error("not configured");
      },
      deleteRule: async () => undefined,
      updateNotificationConfig: async () => {
        throw new Error("not configured");
      },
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
    projects: {
      list: async () => [],
      create: async (_principal, input) => ({
        projectId: "00000000-0000-4000-8000-000000000001",
        slug: input.slug,
        name: input.name,
        createdAt: "2026-12-10T00:00:00.000Z",
      }),
      listTokens: async () => [],
      issueToken: async () => {
        throw new Error("not configured");
      },
      revokeToken: async () => undefined,
      getSignedCapturePolicy: async () => {
        throw new Error("not configured");
      },
      updateCapturePolicy: async () => {
        throw new Error("not configured");
      },
      bootstrapLegacyToken: async () => undefined,
      authenticateRequest: async () => ({
        projectId: "00000000-0000-4000-8000-000000000001",
        tokenId: "00000000-0000-4000-8000-000000000002",
        scopes: ["ingest"],
      }),
    },
    authorizeIngest: async () => ({
      projectId: "00000000-0000-4000-8000-000000000001",
      tokenId: "00000000-0000-4000-8000-000000000002",
      scopes: ["ingest"],
    }),
    ...overrides,
  };
}

