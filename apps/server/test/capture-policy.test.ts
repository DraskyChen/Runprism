import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import { signCapturePolicy } from "../src/application/capture-policy.js";

describe("capture policy signing", () => {
  it("produces a compact HMAC-signed policy with expiry", () => {
    const key = "x".repeat(40);
    const signed = signCapturePolicy(
      {
        projectId: "00000000-0000-4000-8000-000000000010",
        environment: "staging",
        captureMode: "full",
        sampleRate: 0.25,
        version: 2,
        updatedAt: "2026-12-10T00:00:00.000Z",
      },
      key,
      new Date("2026-12-10T00:00:00.000Z"),
    );
    const [prefix, payload, signature] = signed.split(".");

    expect(prefix).toBe("v1");
    expect(signature).toBe(
      createHmac("sha256", key).update(payload ?? "").digest("base64url"),
    );
    expect(
      JSON.parse(Buffer.from(payload ?? "", "base64url").toString("utf8")),
    ).toMatchObject({
      captureMode: "full",
      sampleRate: 0.25,
      expiresAt: "2027-01-09T00:00:00.000Z",
    });
  });
});
