import { createHash, randomBytes } from "node:crypto";

import type {
  ProjectCapturePolicy,
  ProjectCapturePolicyUpdateRequest,
  ProjectCreateRequest,
  ProjectSummary,
  ProjectTokenIssueRequest,
  ProjectTokenIssueResponse,
  ProjectTokenScope,
  ProjectTokenSummary,
  SignedProjectCapturePolicy,
} from "@runprism/contracts";
import { DEFAULT_PROJECT_ID } from "@runprism/contracts";

import type { HumanPrincipal } from "./auth.js";
import { signCapturePolicy } from "./capture-policy.js";

export { DEFAULT_PROJECT_ID };

export interface ProjectPrincipal {
  credentialKind?: "project_token" | "browser";
  browser?: import("./browser-ingest.js").BrowserKeyRecord;
  projectId: string;
  tokenId: string;
  scopes: ProjectTokenScope[];
}

export interface ProjectTokenRecord extends ProjectTokenSummary {
  projectId: string;
}

export interface ProjectRepository {
  list(): Promise<ProjectSummary[]>;
  hasProject(projectId: string): Promise<boolean>;
  create(input: { slug: string; name: string }): Promise<ProjectSummary | null>;
  listTokens(projectId: string): Promise<ProjectTokenRecord[]>;
  issueToken(input: {
    projectId: string;
    name: string;
    tokenHash: string;
    scopes: ProjectTokenScope[];
    principal: HumanPrincipal;
    now: Date;
  }): Promise<ProjectTokenRecord | null>;
  revokeToken(
    projectId: string,
    tokenId: string,
    now: Date,
  ): Promise<boolean>;
  authenticate(tokenHash: string, now: Date): Promise<ProjectPrincipal | null>;
  upsertLegacyToken(input: {
    tokenHash: string;
    now: Date;
  }): Promise<void>;
  getCapturePolicy(
    projectId: string,
    environment: ProjectCapturePolicy["environment"],
  ): Promise<ProjectCapturePolicy | null>;
  setCapturePolicy(
    policy: ProjectCapturePolicy,
    principal: HumanPrincipal,
  ): Promise<ProjectCapturePolicy | null>;
}

export class ProjectValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProjectValidationError";
  }
}

export class ProjectNotFoundError extends Error {
  constructor() {
    super("Project not found");
    this.name = "ProjectNotFoundError";
  }
}

export class ProjectConflictError extends Error {
  constructor() {
    super("Project slug already exists");
    this.name = "ProjectConflictError";
  }
}

export class ProjectPermissionError extends Error {
  constructor() {
    super("Administrator access is required");
    this.name = "ProjectPermissionError";
  }
}

export interface ProjectService {
  list(): Promise<ProjectSummary[]>;
  create(
    principal: HumanPrincipal,
    input: ProjectCreateRequest,
  ): Promise<ProjectSummary>;
  listTokens(
    principal: HumanPrincipal,
    projectId: string,
  ): Promise<ProjectTokenRecord[]>;
  issueToken(
    principal: HumanPrincipal,
    projectId: string,
    input: ProjectTokenIssueRequest,
  ): Promise<ProjectTokenIssueResponse>;
  revokeToken(
    principal: HumanPrincipal,
    projectId: string,
    tokenId: string,
  ): Promise<void>;
  authenticateRequest(request: {
    authorization?: string;
    apiKey?: string;
  }): Promise<ProjectPrincipal | null>;
  bootstrapLegacyToken(token: string): Promise<void>;
  getSignedCapturePolicy(
    principal: HumanPrincipal,
    projectId: string,
    environment: ProjectCapturePolicy["environment"],
  ): Promise<SignedProjectCapturePolicy>;
  updateCapturePolicy(
    principal: HumanPrincipal,
    input: ProjectCapturePolicyUpdateRequest,
  ): Promise<SignedProjectCapturePolicy>;
}

const PROJECT_SCOPES = new Set<ProjectTokenScope>([
  "ingest",
  "datasets:read",
  "datasets:content:read",
  "experiments:run",
]);

export function createProjectService(
  repository: ProjectRepository,
  options: {
    now?: () => Date;
    captureConfigSigningKey?: string;
  } = {},
): ProjectService {
  const now = options.now ?? (() => new Date());
  const signingKey =
    options.captureConfigSigningKey ??
    "runprism-local-capture-config-signing-key";
  return {
    list() {
      return repository.list();
    },

    async create(principal, input) {
      requireAdmin(principal);
      const name = requiredText(input?.name, "name", 120);
      const slug = normalizeSlug(input?.slug);
      const project = await repository.create({ slug, name });
      if (project === null) {
        throw new ProjectConflictError();
      }
      return project;
    },

    async listTokens(principal, projectId) {
      requireAdmin(principal);
      const id = validateProjectId(projectId);
      return repository.listTokens(id);
    },

    async issueToken(principal, projectId, input) {
      requireAdmin(principal);
      const id = validateProjectId(projectId);
      const name = requiredText(input?.name, "name", 120);
      const scopes = normalizeScopes(input?.scopes);
      const token = `rp_${randomBytes(32).toString("base64url")}`;
      const record = await repository.issueToken({
        projectId: id,
        name,
        tokenHash: hashToken(token),
        scopes,
        principal,
        now: now(),
      });
      if (record === null) {
        throw new ProjectNotFoundError();
      }
      return { ...record, token };
    },

    async revokeToken(principal, projectId, tokenId) {
      requireAdmin(principal);
      const project = validateProjectId(projectId);
      const token = validateUuid(tokenId, "tokenId");
      if (!(await repository.revokeToken(project, token, now()))) {
        throw new ProjectNotFoundError();
      }
    },

    authenticateRequest(request) {
      const token = bearerToken(request.authorization) ?? request.apiKey;
      return token === undefined || token.trim() === ""
        ? Promise.resolve(null)
        : repository.authenticate(hashToken(token.trim()), now());
    },

    bootstrapLegacyToken(token) {
      return repository.upsertLegacyToken({
        tokenHash: hashToken(token),
        now: now(),
      });
    },

    async getSignedCapturePolicy(principal, projectId, environment) {
      requireAdmin(principal);
      const id = validateProjectId(projectId);
      const normalizedEnvironment = validateEnvironment(environment);
      if (!(await repository.hasProject(id))) {
        throw new ProjectNotFoundError();
      }
      const policy =
        (await repository.getCapturePolicy(id, normalizedEnvironment)) ??
        defaultCapturePolicy(id, normalizedEnvironment, now());
      return signedPolicy(policy, signingKey, now());
    },

    async updateCapturePolicy(principal, input) {
      requireAdmin(principal);
      const projectId = validateProjectId(input?.projectId);
      const environment = validateEnvironment(input?.environment);
      const captureMode = input?.captureMode;
      if (captureMode !== "full" && captureMode !== "metadata_only") {
        throw new ProjectValidationError("Invalid captureMode");
      }
      const sampleRate = input.sampleRate;
      if (
        typeof sampleRate !== "number" ||
        !Number.isFinite(sampleRate) ||
        sampleRate < 0 ||
        sampleRate > 1
      ) {
        throw new ProjectValidationError(
          "sampleRate must be between 0 and 1",
        );
      }
      const existing = await repository.getCapturePolicy(
        projectId,
        environment,
      );
      const policy = await repository.setCapturePolicy(
        {
          projectId,
          environment,
          captureMode,
          sampleRate,
          version: (existing?.version ?? 0) + 1,
          updatedAt: now().toISOString(),
        },
        principal,
      );
      if (policy === null) {
        throw new ProjectNotFoundError();
      }
      return signedPolicy(policy, signingKey, now());
    },
  };
}

function signedPolicy(
  policy: ProjectCapturePolicy,
  signingKey: string,
  now: Date,
): SignedProjectCapturePolicy {
  const signedConfig = signCapturePolicy(policy, signingKey, now);
  return {
    policy,
    signedConfig,
    environmentVariable: `RUNPRISM_CAPTURE_CONFIG=${signedConfig}`,
  };
}

function defaultCapturePolicy(
  projectId: string,
  environment: ProjectCapturePolicy["environment"],
  now: Date,
): ProjectCapturePolicy {
  return {
    projectId,
    environment,
    captureMode: "metadata_only",
    sampleRate: 1,
    version: 1,
    updatedAt: now.toISOString(),
  };
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function requireAdmin(principal: HumanPrincipal): void {
  if (principal.role !== "admin") {
    throw new ProjectPermissionError();
  }
}

function bearerToken(authorization: string | undefined): string | undefined {
  return authorization?.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : undefined;
}

function normalizeScopes(
  scopes: ProjectTokenScope[] | undefined,
): ProjectTokenScope[] {
  const values = scopes ?? ["ingest"];
  if (!Array.isArray(values) || values.length === 0) {
    throw new ProjectValidationError("At least one token scope is required");
  }
  const unique = [...new Set(values)];
  for (const scope of unique) {
    if (!PROJECT_SCOPES.has(scope)) {
      throw new ProjectValidationError(`Invalid token scope ${scope}`);
    }
  }
  return unique;
}

function normalizeSlug(value: string | undefined): string {
  const slug = requiredText(value, "slug", 64).toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
    throw new ProjectValidationError(
      "slug must contain only lowercase letters, numbers, and hyphens",
    );
  }
  return slug;
}

function requiredText(
  value: string | undefined,
  name: string,
  max: number,
): string {
  const normalized = value?.trim() ?? "";
  if (normalized === "" || normalized.length > max) {
    throw new ProjectValidationError(
      `${name} must be 1-${max} characters`,
    );
  }
  return normalized;
}

function validateProjectId(value: string): string {
  return validateUuid(value, "projectId");
}

function validateUuid(value: string, name: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new ProjectValidationError(`${name} must be a UUID`);
  }
  return value;
}

function validateEnvironment(
  value: ProjectCapturePolicy["environment"],
): ProjectCapturePolicy["environment"] {
  if (
    value !== "prod" &&
    value !== "staging" &&
    value !== "dev" &&
    value !== "test"
  ) {
    throw new ProjectValidationError("Invalid environment");
  }
  return value;
}
