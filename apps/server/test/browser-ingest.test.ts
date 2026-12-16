import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.js";
import {
  createBrowserIngestService,
  type BrowserIngestRepository,
  type BrowserKeyRecord,
} from "../src/application/browser-ingest.js";
import type { ServerDependencies } from "../src/application/dependencies.js";
import { createDevHumanAuth } from "../src/infrastructure/auth/dev-auth.js";
import {
  createOtlpIngestService,
  InvalidOtlpBatchError,
  BrowserDecodedLimitError,
  BrowserIngestQuotaError,
} from "../src/application/ingest.js";
const projectId = "00000000-0000-4000-8000-000000000001";
const key: BrowserKeyRecord = {
  id: "00000000-0000-4000-8000-000000000002",
  projectId,
  name: "browser",
  appName: "bound-app",
  environment: "test",
  origins: ["https://app.example"],
  contentEnabled: true,
  expiresAt: new Date(Date.now() + 60000).toISOString(),
  createdAt: new Date().toISOString(),
  revokedAt: null,
  requestsPerMinute: 120,
  bytesPerDay: 52428800,
  contentBytesPerDay: 10485760,
};
const admin = {
  subject: "test",
  displayName: "Test",
  email: null,
  role: "admin" as const,
};
function setup() {
  const repository: BrowserIngestRepository = {
    issue: vi.fn().mockResolvedValue(key),
    list: vi.fn().mockResolvedValue([key]),
    revoke: vi.fn().mockResolvedValue(true),
    authenticate: vi.fn().mockResolvedValue(key),
    hasOrigin: vi
      .fn()
      .mockImplementation(async (origin) => key.origins.includes(origin)),
    policy: vi
      .fn()
      .mockResolvedValue({ captureMode: "full", sampleRate: 1, version: 1 }),
    reserve: vi.fn().mockResolvedValue(true),
    ownsTrace: vi.fn().mockResolvedValue(true),
  };
  const browser = createBrowserIngestService(repository);
  const upload = vi.fn().mockResolvedValue({
    contentId: "content",
    sizeBytes: 5,
    sha256: "hash",
    status: "available",
  });
  const receive = vi.fn().mockResolvedValue({ responseBody: new Uint8Array() });
  const feedback = vi.fn().mockResolvedValue({ created: true });
  const app = buildApp({
    dependencies: {
      browserIngest: browser,
      humanAuth: createDevHumanAuth(admin),
      content: { upload },
      ingest: { receive },
      feedback: { create: feedback },
      authorizeIngest: (request) =>
        browser.authenticate(request.authorization, request.origin),
    } as unknown as ServerDependencies,
  });
  const headers = {
    origin: "https://app.example",
    authorization: "Bearer rp_browser_test",
  };
  return { app, repository, browser, headers, upload, receive, feedback };
}
describe("browser ingest authorization and CORS", () => {
  it("issues hash-only credentials, validates exact origins and requires admins", async () => {
    const { app, repository, browser } = setup();
    const input = {
      ...key,
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
    };
    const issued = await browser.issue(admin, projectId, input);
    expect(issued.key).toMatch(/^rp_browser_/);
    expect(repository.issue).toHaveBeenCalledWith(
      projectId,
      expect.any(Object),
      expect.stringMatching(/^[0-9a-f]{64}$/),
      admin.subject,
    );
    await expect(
      browser.issue({ ...admin, role: "viewer" }, projectId, input),
    ).rejects.toThrow(/Administrator/);
    for (const origin of [
      "*",
      "null",
      "https://app.example/path",
      "https://app.example/",
      "http://public.example",
    ])
      await expect(
        browser.issue(admin, projectId, { ...input, origins: [origin] }),
      ).rejects.toThrow(/origins/);
    await app.close();
  });
  it("serves credential-free preflight and readable success/error responses", async () => {
    const { app, headers } = setup();
    const preflight = await app.inject({
      method: "OPTIONS",
      url: "/v1/traces",
      headers: {
        origin: headers.origin,
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization,content-type",
      },
    });
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe(
      headers.origin,
    );
    expect(preflight.headers["vary"]).toBe("Origin");
    const denied = await app.inject({
      method: "OPTIONS",
      url: "/v1/traces",
      headers: {
        origin: headers.origin,
        "access-control-request-method": "POST",
        "access-control-request-headers": "x-api-key",
      },
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.headers["access-control-allow-origin"]).toBe(headers.origin);
    const config = await app.inject({
      method: "GET",
      url: "/api/v1/browser/config",
      headers,
    });
    expect(config.statusCode).toBe(200);
    expect(config.json()).toMatchObject({
      appName: key.appName,
      environment: key.environment,
      captureMode: "full",
    });
    expect(config.headers["cache-control"]).toBe("no-store");
    const invalid = await app.inject({
      method: "GET",
      url: "/api/v1/browser/config",
      headers: { ...headers, origin: "https://evil.example" },
    });
    expect(invalid.statusCode).toBe(401);
    expect(invalid.headers["access-control-allow-origin"]).toBeUndefined();
    await app.close();
  });
  it("denies every read/management route even in dev auth mode", async () => {
    const { app, headers } = setup();
    const endpoints = [
      ["GET", "/api/v1/traces"],
      ["GET", "/api/v1/content/owned-id"],
      ["GET", "/api/v1/datasets"],
      ["POST", "/api/v1/ci/experiments"],
      ["GET", "/api/v1/projects"],
      ["POST", `/api/v1/projects/${projectId}/browser-keys`],
      ["GET", "/healthz"],
      ["GET", "/api/v1/me"],
      ["GET", "/api/v1/operations"],
      ["POST", "/api/v1/reviews"],
      ["POST", "/api/v1/feedback/extra"],
    ];
    for (const [method, url] of endpoints)
      expect(
        (
          await app.inject({
            method: method as "GET" | "POST",
            url: url!,
            headers,
          })
        ).statusCode,
        `${method} ${url}`,
      ).toBe(403);
    await app.close();
  });
  it("binds project and app on writes, enforces policy, quotas and feedback ownership", async () => {
    const { app, headers, repository, receive, upload, feedback } = setup();
    const trace = await app.inject({
      method: "POST",
      url: "/v1/traces",
      headers: {
        ...headers,
        "content-type": "application/x-protobuf",
        "x-runprism-project-id": "00000000-0000-4000-8000-000000000099",
      },
      payload: Buffer.from([]),
    });
    expect(trace.statusCode).toBe(200);
    expect(receive).toHaveBeenCalledWith(
      expect.any(Buffer),
      expect.objectContaining({
        projectId,
        credentialKind: "browser",
        browserKeyId: key.id,
      }),
    );
    const body = {
      ownerApp: "forged",
      contentKind: "llm_input",
      mediaType: "text/plain",
      captureMode: "full",
      content: "hello",
      redactionRuleVersion: "v1",
    };
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/content",
          headers,
          payload: body,
        })
      ).statusCode,
    ).toBe(201);
    expect(upload).toHaveBeenCalledWith(
      expect.objectContaining({ ownerApp: key.appName }),
      { projectId, browserKeyId: key.id },
    );
    vi.mocked(repository.policy).mockResolvedValue({
      captureMode: "metadata_only",
      sampleRate: 1,
      version: 2,
    });
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/content",
          headers,
          payload: body,
        })
      ).statusCode,
    ).toBe(403);
    vi.mocked(repository.reserve).mockResolvedValue(false);
    const limited = await app.inject({
      method: "POST",
      url: "/v1/traces",
      headers: { ...headers, "content-type": "application/x-protobuf" },
      payload: Buffer.from([]),
    });
    expect(limited.statusCode).toBe(429);
    expect(limited.headers["retry-after"]).toBe("60");
    expect(limited.headers["access-control-expose-headers"]).toBe(
      "Retry-After",
    );
    vi.mocked(repository.reserve).mockResolvedValue(true);
    vi.mocked(repository.ownsTrace).mockResolvedValue(false);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/feedback",
          headers,
          payload: {
            traceId: "a".repeat(32),
            eventId: "feedback",
            type: "thumbs_up",
          },
        })
      ).statusCode,
    ).toBe(404);
    expect(feedback).not.toHaveBeenCalled();
    vi.mocked(repository.authenticate).mockResolvedValue(null);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/v1/browser/config",
          headers,
        })
      ).statusCode,
    ).toBe(401);
    await app.close();
  });
  it("rejects excessive bodies and decoded span counts before persistence", async () => {
    const { app, headers, receive } = setup();
    const tooLarge = await app.inject({
      method: "POST",
      url: "/v1/traces",
      headers: { ...headers, "content-type": "application/x-protobuf" },
      payload: Buffer.alloc(262145),
    });
    expect(tooLarge.statusCode).toBe(413);
    expect(receive).not.toHaveBeenCalled();
    const persist = vi.fn();
    const ingest = createOtlpIngestService(
      {
        decode: async () => ({ spans: Array(129).fill({}), rejected: [] }),
        encodeResponse: async () => new Uint8Array(),
      },
      { persist },
    );
    await expect(
      ingest.receive(new Uint8Array(), {
        credentialKind: "browser",
        browser: key,
        browserKeyId: key.id,
      }),
    ).rejects.toBeInstanceOf(InvalidOtlpBatchError);
    const attributes = Object.fromEntries(
      Array.from({ length: 80 }, (_, index) => [
        `attribute.${index}`,
        "x".repeat(1024),
      ]),
    );
    const expanded = createOtlpIngestService(
      {
        decode: async () => ({
          spans: Array.from(
            { length: 14 },
            () =>
              ({
                attributes: {},
                resourceAttributes: attributes,
                events: [],
              }) as never,
          ),
          rejected: [],
        }),
        encodeResponse: async () => new Uint8Array(),
      },
      { persist },
    );
    await expect(
      expanded.receive(new Uint8Array(), {
        credentialKind: "browser",
        browser: key,
        browserKeyId: key.id,
      }),
    ).rejects.toBeInstanceOf(BrowserDecodedLimitError);
    const storageQuota = createOtlpIngestService(
      {
        decode: async () => ({
          spans: [
            { attributes: {}, resourceAttributes: {}, events: [] } as never,
          ],
          rejected: [],
        }),
        encodeResponse: async () => new Uint8Array(),
      },
      { persist },
    );
    await expect(
      storageQuota.receive(new Uint8Array(), {
        credentialKind: "browser",
        browser: key,
        browserKeyId: key.id,
        reserveDecoded: async () => false,
      }),
    ).rejects.toBeInstanceOf(BrowserIngestQuotaError);
    expect(persist).not.toHaveBeenCalled();
    await app.close();
  });
});
