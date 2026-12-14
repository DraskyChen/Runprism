import { createHmac } from "node:crypto";

import type {
  ProjectCapturePolicy,
} from "@runprism/contracts";

export interface SignedCapturePolicyPayload {
  schema: "runprism.capture.v1";
  projectId: string;
  environment: string;
  captureMode: "full" | "metadata_only";
  sampleRate: number;
  version: number;
  issuedAt: string;
  expiresAt: string;
}

export function signCapturePolicy(
  policy: ProjectCapturePolicy,
  signingKey: string,
  now: Date,
  ttlSeconds = 30 * 24 * 60 * 60,
): string {
  const payload: SignedCapturePolicyPayload = {
    schema: "runprism.capture.v1",
    projectId: policy.projectId,
    environment: policy.environment,
    captureMode: policy.captureMode,
    sampleRate: policy.sampleRate,
    version: policy.version,
    issuedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttlSeconds * 1000).toISOString(),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const signature = createHmac("sha256", signingKey)
    .update(encodedPayload)
    .digest("base64url");
  return `v1.${encodedPayload}.${signature}`;
}
