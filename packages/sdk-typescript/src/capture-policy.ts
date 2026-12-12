import { createHmac, timingSafeEqual } from "node:crypto";

import { recordTelemetryHealth } from "./telemetry-health.js";

export interface ResolvedCapturePolicy {
  status: "signed" | "missing" | "invalid";
  projectId?: string;
  environment?: string;
  captureMode: "full" | "metadata_only";
  sampleRate: number;
  version: number;
}

interface SignedCapturePayload {
  schema: "runprism.capture.v1";
  projectId: string;
  environment: string;
  captureMode: "full" | "metadata_only";
  sampleRate: number;
  version: number;
  issuedAt: string;
  expiresAt: string;
}

export const DEFAULT_CAPTURE_POLICY: ResolvedCapturePolicy = {
  status: "missing",
  captureMode: "metadata_only",
  sampleRate: 1,
  version: 1,
};

export function resolveCapturePolicy(
  environment: NodeJS.ProcessEnv = process.env,
  now = new Date(),
): ResolvedCapturePolicy {
  const compact = environment.RUNPRISM_CAPTURE_CONFIG?.trim();
  if (compact === undefined || compact === "") {
    return DEFAULT_CAPTURE_POLICY;
  }
  const signingKey = environment.RUNPRISM_CAPTURE_CONFIG_KEY?.trim();
  if (signingKey === undefined || signingKey.length < 32) {
    recordTelemetryHealth("configRejected");
    return { ...DEFAULT_CAPTURE_POLICY, status: "invalid" };
  }

  const [prefix, encodedPayload, encodedSignature, extra] = compact.split(".");
  if (
    prefix !== "v1" ||
    encodedPayload === undefined ||
    encodedSignature === undefined ||
    extra !== undefined
  ) {
    recordTelemetryHealth("configRejected");
    return { ...DEFAULT_CAPTURE_POLICY, status: "invalid" };
  }
  const expected = createHmac("sha256", signingKey)
    .update(encodedPayload)
    .digest();
  let actual: Buffer;
  try {
    actual = Buffer.from(encodedSignature, "base64url");
  } catch {
    recordTelemetryHealth("configRejected");
    return { ...DEFAULT_CAPTURE_POLICY, status: "invalid" };
  }
  if (
    expected.length !== actual.length ||
    !timingSafeEqual(expected, actual)
  ) {
    recordTelemetryHealth("configRejected");
    return { ...DEFAULT_CAPTURE_POLICY, status: "invalid" };
  }

  let payload: SignedCapturePayload;
  try {
    payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    ) as SignedCapturePayload;
  } catch {
    recordTelemetryHealth("configRejected");
    return { ...DEFAULT_CAPTURE_POLICY, status: "invalid" };
  }
  if (!validPayload(payload, now)) {
    recordTelemetryHealth("configRejected");
    return { ...DEFAULT_CAPTURE_POLICY, status: "invalid" };
  }
  return {
    status: "signed",
    projectId: payload.projectId,
    environment: payload.environment,
    captureMode: payload.captureMode,
    sampleRate: payload.sampleRate,
    version: payload.version,
  };
}

function validPayload(payload: SignedCapturePayload, now: Date): boolean {
  const expiresAt = new Date(payload.expiresAt);
  return (
    payload.schema === "runprism.capture.v1" &&
    typeof payload.projectId === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      payload.projectId,
    ) &&
    (payload.environment === "prod" ||
      payload.environment === "staging" ||
      payload.environment === "dev" ||
      payload.environment === "test") &&
    (payload.captureMode === "full" ||
      payload.captureMode === "metadata_only") &&
    typeof payload.sampleRate === "number" &&
    payload.sampleRate >= 0 &&
    payload.sampleRate <= 1 &&
    Number.isInteger(payload.version) &&
    payload.version > 0 &&
    Number.isFinite(expiresAt.getTime()) &&
    expiresAt > now
  );
}
