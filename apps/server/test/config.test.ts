import { describe, expect, it } from "vitest";

import { loadServerConfig } from "../src/config.js";

describe("server auth configuration", () => {
  it("defaults local development to the explicit dev identity", () => {
    const config = loadServerConfig({});
    expect(config.auth.mode).toBe("dev");
    expect(config.evaluationJudgeEnabled).toBe(false);
    if (config.auth.mode === "dev") {
      expect(config.auth.dev.role).toBe("admin");
    }
  });

  it("never permits dev identity in production", () => {
    expect(() =>
      loadServerConfig({
        NODE_ENV: "production",
        AGENT_OPS_AUTH_MODE: "dev",
      }),
    ).toThrow(/not allowed in production/);
  });

  it("requires OIDC settings when production omits the auth mode", () => {
    expect(() =>
      loadServerConfig({
        NODE_ENV: "production",
        RUNPRISM_INGEST_TOKEN: "test-ingest-token",
      }),
    ).toThrow(/OIDC_ISSUER is required/);
  });

  it("prefers Runprism environment names over legacy aliases", () => {
    const config = loadServerConfig({
      RUNPRISM_SERVER_PORT: "5001",
      AGENT_OPS_SERVER_PORT: "5000",
      RUNPRISM_INGEST_TOKEN: "runprism-token",
      AGENT_OPS_INGEST_TOKEN: "legacy-token",
      RUNPRISM_DEV_NAME: "Runprism Developer",
      AGENT_OPS_DEV_NAME: "Legacy Developer",
    });

    expect(config.port).toBe(5001);
    expect(config.ingestToken).toBe("runprism-token");
    if (config.auth.mode === "dev") {
      expect(config.auth.dev.displayName).toBe("Runprism Developer");
    }
  });

  it("keeps legacy environment aliases working during migration", () => {
    const config = loadServerConfig({
      RUNPRISM_SERVER_PORT: "",
      RUNPRISM_SESSION_TTL_HOURS: "",
      RUNPRISM_INGEST_TOKEN: "",
      AGENT_OPS_SERVER_PORT: "5000",
      AGENT_OPS_SESSION_TTL_HOURS: "12",
      AGENT_OPS_INGEST_TOKEN: "legacy-token",
    });

    expect(config.port).toBe(5000);
    expect(config.ingestToken).toBe("legacy-token");
    if (config.auth.mode === "dev") {
      expect(config.auth.sessionTtlHours).toBe(12);
    }
  });

  it("requires an ingest token in production", () => {
    expect(() =>
      loadServerConfig({
        NODE_ENV: "production",
        OIDC_ISSUER: "https://id.example.test",
        OIDC_CLIENT_ID: "runprism",
        OIDC_CLIENT_SECRET: "secret",
        OIDC_REDIRECT_URI: "https://runprism.example.test/auth/callback",
      }),
    ).toThrow(/RUNPRISM_INGEST_TOKEN is required in production/);
  });

  it("accepts both Runprism and legacy OIDC groups by default", () => {
    const config = loadServerConfig({
      NODE_ENV: "production",
      OIDC_ISSUER: "https://id.example.test",
      OIDC_CLIENT_ID: "runprism",
      OIDC_CLIENT_SECRET: "secret",
      OIDC_REDIRECT_URI: "https://runprism.example.test/auth/callback",
      RUNPRISM_INGEST_TOKEN: "test-ingest-token",
    });

    if (config.auth.mode === "oidc") {
      expect(config.auth.oidc.adminGroups).toEqual([
        "runprism-admins",
        "agent-ops-admins",
      ]);
      expect(config.auth.oidc.reviewerGroups).toEqual([
        "runprism-reviewers",
        "agent-ops-reviewers",
      ]);
    }
  });
});
