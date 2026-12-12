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
        RUNPRISM_AUTH_MODE: "dev",
      }),
    ).toThrow(/not allowed in production/);
  });

  it("requires OIDC settings when production omits the auth mode", () => {
    expect(() =>
      loadServerConfig({
        NODE_ENV: "production",
        RUNPRISM_INGEST_TOKEN: "test-ingest-token",
        CAPTURE_CONFIG_SIGNING_KEY: "x".repeat(40),
        ALERT_CONFIG_ENCRYPTION_KEY: "a".repeat(40),
      }),
    ).toThrow(/OIDC_ISSUER is required/);
  });

  it("reads Runprism environment configuration", () => {
    const config = loadServerConfig({
      RUNPRISM_SERVER_PORT: "5001",
      RUNPRISM_INGEST_TOKEN: "runprism-token",
      RUNPRISM_SESSION_TTL_HOURS: "12",
      RUNPRISM_DEV_NAME: "Runprism Developer",
    });

    expect(config.port).toBe(5001);
    expect(config.ingestToken).toBe("runprism-token");
    if (config.auth.mode === "dev") {
      expect(config.auth.sessionTtlHours).toBe(12);
      expect(config.auth.dev.displayName).toBe("Runprism Developer");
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
        CAPTURE_CONFIG_SIGNING_KEY: "x".repeat(40),
        ALERT_CONFIG_ENCRYPTION_KEY: "a".repeat(40),
      }),
    ).toThrow(/RUNPRISM_INGEST_TOKEN is required in production/);
  });

  it("uses Runprism OIDC groups by default", () => {
    const config = loadServerConfig({
      NODE_ENV: "production",
      OIDC_ISSUER: "https://id.example.test",
      OIDC_CLIENT_ID: "runprism",
      OIDC_CLIENT_SECRET: "secret",
      OIDC_REDIRECT_URI: "https://runprism.example.test/auth/callback",
        CAPTURE_CONFIG_SIGNING_KEY: "x".repeat(40),
        ALERT_CONFIG_ENCRYPTION_KEY: "a".repeat(40),
      RUNPRISM_INGEST_TOKEN: "test-ingest-token",
    });

    if (config.auth.mode === "oidc") {
      expect(config.auth.oidc.adminGroups).toEqual(["runprism-admins"]);
      expect(config.auth.oidc.reviewerGroups).toEqual(["runprism-reviewers"]);
    }
  });

  it("requires a capture-policy signing key in production", () => {
    expect(() =>
      loadServerConfig({
        NODE_ENV: "production",
        RUNPRISM_INGEST_TOKEN: "test-ingest-token",
        OIDC_ISSUER: "https://issuer.example.test",
        OIDC_CLIENT_ID: "runprism",
        OIDC_CLIENT_SECRET: "client-secret",
        OIDC_REDIRECT_URI: "https://runprism.example.test/auth/callback",
      }),
    ).toThrow(/CAPTURE_CONFIG_SIGNING_KEY/);
  });

  it("requires an alert encryption key in production", () => {
    expect(() =>
      loadServerConfig({
        NODE_ENV: "production",
        RUNPRISM_INGEST_TOKEN: "test-ingest-token",
        CAPTURE_CONFIG_SIGNING_KEY: "x".repeat(40),
        OIDC_ISSUER: "https://issuer.example.test",
        OIDC_CLIENT_ID: "runprism",
        OIDC_CLIENT_SECRET: "client-secret",
        OIDC_REDIRECT_URI: "https://runprism.example.test/auth/callback",
      }),
    ).toThrow(/ALERT_CONFIG_ENCRYPTION_KEY/);
  });
});
