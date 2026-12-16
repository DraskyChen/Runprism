import { randomBytes } from "node:crypto";
import type {
  Environment,
  BrowserKeyInput,
  BrowserKeyRecord,
  BrowserConfig,
} from "@runprism/contracts";
import type { HumanPrincipal } from "./auth.js";
import {
  hashToken,
  ProjectPermissionError,
  ProjectValidationError,
} from "./projects.js";
export type {
  BrowserKeyInput,
  BrowserKeyRecord,
  BrowserConfig,
} from "@runprism/contracts";
export interface BrowserCredential {
  credentialKind: "browser";
  projectId: string;
  tokenId: string;
  scopes: ["ingest"];
  browser: BrowserKeyRecord;
}
export interface BrowserIngestRepository {
  issue(
    projectId: string,
    input: Required<BrowserKeyInput>,
    keyHash: string,
    subject: string,
  ): Promise<BrowserKeyRecord | null>;
  list(projectId: string): Promise<BrowserKeyRecord[]>;
  revoke(projectId: string, id: string): Promise<boolean>;
  authenticate(keyHash: string): Promise<BrowserKeyRecord | null>;
  hasOrigin(origin: string): Promise<boolean>;
  policy(
    projectId: string,
    environment: Environment,
  ): Promise<{
    captureMode: string;
    sampleRate: number;
    version: number;
  } | null>;
  reserve(
    key: BrowserKeyRecord,
    ipHash: string,
    bytes: number,
    contentBytes: number,
    requests?: number,
  ): Promise<boolean>;
  ownsTrace(traceId: string, credential: BrowserCredential): Promise<boolean>;
}
export interface BrowserIngestService {
  issue(
    principal: HumanPrincipal,
    projectId: string,
    input: BrowserKeyInput,
  ): Promise<{ key: string; record: BrowserKeyRecord }>;
  list(
    principal: HumanPrincipal,
    projectId: string,
  ): Promise<BrowserKeyRecord[]>;
  revoke(
    principal: HumanPrincipal,
    projectId: string,
    id: string,
  ): Promise<boolean>;
  authenticate(
    authorization: string | undefined,
    origin: string | undefined,
  ): Promise<BrowserCredential | null>;
  hasOrigin(origin: string): Promise<boolean>;
  config(credential: BrowserCredential): Promise<BrowserConfig>;
  reserve(
    credential: BrowserCredential,
    ip: string,
    bytes: number,
    contentBytes: number,
  ): Promise<boolean>;
  reserveDecoded(
    credential: BrowserCredential,
    ip: string,
    bytes: number,
  ): Promise<boolean>;
  ownsTrace(traceId: string, credential: BrowserCredential): Promise<boolean>;
}
export function createBrowserIngestService(
  repository: BrowserIngestRepository,
): BrowserIngestService {
  return {
    async issue(principal, projectId, input) {
      admin(principal);
      uuid(projectId);
      if (
        !Array.isArray(input?.origins) ||
        input.origins.some((origin) => typeof origin !== "string")
      )
        throw new ProjectValidationError(
          "origins must be an array of complete origins",
        );
      const origins = [...new Set(input.origins)];
      if (
        origins.length < 1 ||
        origins.length > 20 ||
        origins.some((origin) => !validOrigin(origin))
      )
        throw new ProjectValidationError(
          "Use 1-20 complete HTTPS origins (HTTP is allowed for localhost)",
        );
      if (
        typeof input.name !== "string" ||
        typeof input.appName !== "string" ||
        !input.name.trim() ||
        input.name.length > 120 ||
        !input.appName.trim() ||
        input.appName.length > 120
      )
        throw new ProjectValidationError(
          "name and appName must be 1-120 characters",
        );
      if (!["prod", "staging", "dev", "test"].includes(input.environment))
        throw new ProjectValidationError("Invalid environment");
      if (typeof input.expiresAt !== "string")
        throw new ProjectValidationError("expiresAt must be an ISO date");
      const expiry = Date.parse(input.expiresAt);
      if (
        !Number.isFinite(expiry) ||
        expiry <= Date.now() ||
        expiry > Date.now() + 366 * 86400_000
      )
        throw new ProjectValidationError(
          "expiresAt must be within the next year",
        );
      const normalized: Required<BrowserKeyInput> = {
        ...input,
        origins,
        name: input.name.trim(),
        appName: input.appName.trim(),
        contentEnabled: input.contentEnabled === true,
        requestsPerMinute: quota(input.requestsPerMinute, 120, 1, 600),
        bytesPerDay: quota(input.bytesPerDay, 52428800, 1024, 1073741824),
        contentBytesPerDay: quota(
          input.contentBytesPerDay,
          10485760,
          0,
          1073741824,
        ),
      };
      const key = `rp_browser_${randomBytes(32).toString("base64url")}`;
      const record = await repository.issue(
        projectId,
        normalized,
        hashToken(key),
        principal.subject,
      );
      if (record === null)
        throw new ProjectValidationError("Project not found");
      return { key, record };
    },
    list(principal, projectId) {
      admin(principal);
      uuid(projectId);
      return repository.list(projectId);
    },
    revoke(principal, projectId, id) {
      admin(principal);
      uuid(projectId);
      uuid(id);
      return repository.revoke(projectId, id);
    },
    async authenticate(authorization, origin) {
      if (
        !authorization?.startsWith("Bearer rp_browser_") ||
        origin === undefined
      )
        return null;
      const record = await repository.authenticate(
        hashToken(authorization.slice(7)),
      );
      if (record === null || !record.origins.includes(origin)) return null;
      return {
        credentialKind: "browser",
        projectId: record.projectId,
        tokenId: record.id,
        scopes: ["ingest"],
        browser: record,
      };
    },
    hasOrigin: (origin) => repository.hasOrigin(origin),
    async config(credential) {
      const key = credential.browser;
      const policy = await repository.policy(key.projectId, key.environment);
      return {
        projectId: key.projectId,
        appName: key.appName,
        environment: key.environment,
        captureMode:
          key.contentEnabled && policy?.captureMode === "full"
            ? "full"
            : "metadata_only",
        sampleRate: policy?.sampleRate ?? 0,
        policyVersion: policy?.version ?? 0,
        contentMaxBytes: 262144,
        maxSpans: 128,
        maxBytes: 262144,
        expiresAt: new Date(
          Math.min(Date.now() + 300_000, Date.parse(key.expiresAt)),
        ).toISOString(),
      };
    },
    reserve: (credential, ip, bytes, contentBytes) =>
      repository.reserve(
        credential.browser,
        hashToken(ip),
        bytes,
        contentBytes,
      ),
    reserveDecoded: (credential, ip, bytes) =>
      repository.reserve(credential.browser, hashToken(ip), bytes, 0, 0),
    ownsTrace: (traceId, credential) =>
      repository.ownsTrace(traceId, credential),
  };
}
function admin(principal: HumanPrincipal): void {
  if (principal.role !== "admin") throw new ProjectPermissionError();
}
function uuid(value: string): void {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  )
    throw new ProjectValidationError("Invalid UUID");
}
function quota(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new ProjectValidationError("Quota is out of range");
  return value;
}
function validOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.origin === value &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
    );
  } catch {
    return false;
  }
}
