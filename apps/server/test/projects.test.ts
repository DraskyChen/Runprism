import { describe, expect, it, vi } from "vitest";

import { createProjectService } from "../src/application/projects.js";
import type { HumanPrincipal } from "../src/application/auth.js";

const admin: HumanPrincipal = {
  subject: "admin-1",
  displayName: "Admin",
  email: null,
  role: "admin",
};

describe("project service", () => {
  it("issues a project token and stores only its hash", async () => {
    const issueToken = vi.fn().mockResolvedValue({
      projectId: "00000000-0000-4000-8000-000000000010",
      tokenId: "00000000-0000-4000-8000-000000000020",
      name: "support-agent",
      scopes: ["ingest"],
      createdAt: "2026-12-10T00:00:00.000Z",
      lastUsedAt: null,
      revokedAt: null,
    });
    const service = createProjectService({
      list: vi.fn(),
      hasProject: vi.fn().mockResolvedValue(true),
      create: vi.fn(),
      listTokens: vi.fn(),
      issueToken,
      revokeToken: vi.fn(),
      authenticate: vi.fn(),
      upsertLegacyToken: vi.fn(),
    });

    const issued = await service.issueToken(
      admin,
      "00000000-0000-4000-8000-000000000010",
      { name: "support-agent", scopes: ["ingest"] },
    );

    expect(issued.token).toMatch(/^rp_/);
    expect(issueToken).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "00000000-0000-4000-8000-000000000010",
        name: "support-agent",
        scopes: ["ingest"],
        tokenHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      }),
    );
  });

  it("requires administrator access for project and token changes", async () => {
    const service = createProjectService({
      list: vi.fn(),
      hasProject: vi.fn().mockResolvedValue(true),
      create: vi.fn(),
      listTokens: vi.fn(),
      issueToken: vi.fn(),
      revokeToken: vi.fn(),
      authenticate: vi.fn(),
      upsertLegacyToken: vi.fn(),
    });

    await expect(
      service.create(
        { ...admin, role: "reviewer" },
        { slug: "support", name: "Support" },
      ),
    ).rejects.toThrow(/Administrator/);
  });

  it("authenticates bearer and x-api-key credentials through hashes", async () => {
    const authenticate = vi.fn().mockResolvedValue({
      projectId: "00000000-0000-4000-8000-000000000010",
      tokenId: "00000000-0000-4000-8000-000000000020",
      scopes: ["ingest"],
    });
    const service = createProjectService({
      list: vi.fn(),
      hasProject: vi.fn().mockResolvedValue(true),
      create: vi.fn(),
      listTokens: vi.fn(),
      issueToken: vi.fn(),
      revokeToken: vi.fn(),
      authenticate,
      upsertLegacyToken: vi.fn(),
    });

    await service.authenticateRequest({ authorization: "Bearer secret-token" });
    await service.authenticateRequest({ apiKey: "secret-token" });

    expect(authenticate).toHaveBeenCalledTimes(2);
    expect(authenticate.mock.calls[0]?.[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(authenticate.mock.calls[1]?.[0]).toBe(
      authenticate.mock.calls[0]?.[0],
    );
  });

  it("signs project capture policies without contacting the SDK runtime", async () => {
    const service = createProjectService(
      {
        list: vi.fn(),
        hasProject: vi.fn().mockResolvedValue(true),
        create: vi.fn(),
        listTokens: vi.fn(),
        issueToken: vi.fn(),
        revokeToken: vi.fn(),
        authenticate: vi.fn(),
        upsertLegacyToken: vi.fn(),
        getCapturePolicy: vi.fn().mockResolvedValue(null),
        setCapturePolicy: vi.fn().mockResolvedValue({
          projectId: "00000000-0000-4000-8000-000000000010",
          environment: "staging",
          captureMode: "full",
          sampleRate: 0.5,
          version: 1,
          updatedAt: "2026-12-10T00:00:00.000Z",
        }),
      },
      {
        now: () => new Date("2026-12-10T00:00:00.000Z"),
        captureConfigSigningKey: "x".repeat(40),
      },
    );

    const result = await service.updateCapturePolicy(admin, {
      projectId: "00000000-0000-4000-8000-000000000010",
      environment: "staging",
      captureMode: "full",
      sampleRate: 0.5,
    });

    expect(result.signedConfig).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(result.policy.captureMode).toBe("full");
  });
});
