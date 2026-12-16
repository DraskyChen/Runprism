import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  getTelemetryHealth,
  resetTelemetryHealth,
  resolveCapturePolicy,
} from "../src/index.js";
import { CountingSpanExporter } from "../src/runtime.js";

const signingKey = "x".repeat(40);

describe("signed capture policy", () => {
  it("accepts a valid signed policy", () => {
    const signed = sign({
      schema: "runprism.capture.v1",
      projectId: "00000000-0000-4000-8000-000000000010",
      environment: "staging",
      captureMode: "full",
      sampleRate: 0.25,
      version: 2,
      issuedAt: "2026-12-10T00:00:00.000Z",
      expiresAt: "2027-12-10T00:00:00.000Z",
    });
    const policy = resolveCapturePolicy(
      {
        RUNPRISM_CAPTURE_CONFIG: signed,
        RUNPRISM_CAPTURE_CONFIG_KEY: signingKey,
      },
      new Date("2026-12-10T01:00:00.000Z"),
    );

    expect(policy).toMatchObject({
      status: "signed",
      captureMode: "full",
      sampleRate: 0.25,
      version: 2,
    });
  });

  it("falls back to metadata-only when the signature is invalid", () => {
    resetTelemetryHealth();
    const policy = resolveCapturePolicy(
      {
        RUNPRISM_CAPTURE_CONFIG: "v1.invalid.signature",
        RUNPRISM_CAPTURE_CONFIG_KEY: signingKey,
      },
      new Date("2026-12-10T01:00:00.000Z"),
    );

    expect(policy.captureMode).toBe("metadata_only");
    expect(policy.status).toBe("invalid");
    expect(getTelemetryHealth().configRejected).toBe(1);
  });

  it("counts failed span exports without throwing into the application", () => {
    resetTelemetryHealth();
    const exporter = new CountingSpanExporter({
      export(_spans, callback) {
        callback({
          code: 1 as never,
          error: new Error("collector unavailable"),
        });
      },
      shutdown: async () => undefined,
    });

    exporter.export([{} as never], () => undefined);

    expect(getTelemetryHealth()).toMatchObject({
      exportFailures: 1,
      droppedSpans: 1,
    });
  });
  it("isolates synchronous exporter failures and ignores duplicate completion callbacks", () => {
    resetTelemetryHealth();
    const exporter = new CountingSpanExporter({
      export(_spans, callback) {
        callback({ code: 1 });
        callback({ code: 1 });
        throw new Error("after completion");
      },
      shutdown: async () => undefined,
    });
    let calls = 0;
    expect(() =>
      exporter.export([{} as never], () => {
        calls++;
      }),
    ).not.toThrow();
    expect(calls).toBe(1);
    expect(getTelemetryHealth().exportFailures).toBe(1);
  });
});

function sign(payload: Record<string, unknown>): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", signingKey)
    .update(encoded)
    .digest("base64url");
  return `v1.${encoded}.${signature}`;
}
