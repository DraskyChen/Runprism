import type { ProjectTokenScope } from "@runprism/contracts";
import type { Pool } from "pg";

import {
  DEFAULT_PROJECT_ID,
  type ProjectPrincipal,
  type ProjectRepository,
  type ProjectTokenRecord,
} from "../../application/projects.js";

export function createPostgresProjectRepository(
  pool: Pool,
): ProjectRepository {
  return {
    async list() {
      const result = await pool.query<ProjectRow>(
        `select id, slug, name, created_at
         from projects
         order by created_at, id`,
      );
      return result.rows.map(mapProject);
    },

    async hasProject(projectId) {
      const result = await pool.query("select 1 from projects where id = $1", [
        projectId,
      ]);
      return (result.rowCount ?? 0) > 0;
    },

    async create(input) {
      try {
        const result = await pool.query<ProjectRow>(
          `insert into projects (slug, name)
           values ($1, $2)
           on conflict (slug) do nothing
           returning id, slug, name, created_at`,
          [input.slug, input.name],
        );
        const row = result.rows[0];
        return row === undefined ? null : mapProject(row);
      } catch (error) {
        if (isUniqueViolation(error)) {
          return null;
        }
        throw error;
      }
    },

    async listTokens(projectId) {
      const result = await pool.query<TokenRow>(
        `select
          id, project_id, name, scopes, created_at, last_used_at, revoked_at
         from project_ingest_tokens
         where project_id = $1
         order by created_at desc, id desc`,
        [projectId],
      );
      return result.rows.map(mapToken);
    },

    async issueToken(input) {
      const result = await pool.query<TokenRow>(
        `insert into project_ingest_tokens (
          project_id, name, token_hash, scopes,
          created_by_subject, created_by_name, created_at
        )
        select id, $2, $3, $4::text[], $5, $6, $7
        from projects
        where id = $1
        on conflict (project_id, name) do update set
          token_hash = excluded.token_hash,
          scopes = excluded.scopes,
          created_by_subject = excluded.created_by_subject,
          created_by_name = excluded.created_by_name,
          created_at = excluded.created_at,
          last_used_at = null,
          revoked_at = null
        returning
          id, project_id, name, scopes, created_at, last_used_at, revoked_at`,
        [
          input.projectId,
          input.name,
          input.tokenHash,
          input.scopes,
          input.principal.subject,
          input.principal.displayName,
          input.now,
        ],
      );
      const row = result.rows[0];
      return row === undefined ? null : mapToken(row);
    },

    async revokeToken(projectId, tokenId, now) {
      const result = await pool.query(
        `update project_ingest_tokens set revoked_at = $3
         where id = $1 and project_id = $2 and revoked_at is null`,
        [tokenId, projectId, now],
      );
      return (result.rowCount ?? 0) > 0;
    },

    async authenticate(tokenHash, now) {
      const result = await pool.query<AuthenticationRow>(
        `update project_ingest_tokens set last_used_at = $2
         where token_hash = $1 and revoked_at is null
         returning id, project_id, scopes`,
        [tokenHash, now],
      );
      const row = result.rows[0];
      return row === undefined
        ? null
        : {
            tokenId: row.id,
            projectId: row.project_id,
            scopes: row.scopes.filter(isProjectTokenScope),
          };
    },

    async upsertLegacyToken(input) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query(
          `update project_ingest_tokens set revoked_at = $2
           where project_id = $1 and name = 'legacy-ingest'
             and token_hash <> $3 and revoked_at is null`,
          [DEFAULT_PROJECT_ID, input.now, input.tokenHash],
        );
        await client.query(
          `insert into project_ingest_tokens (
            project_id, name, token_hash, scopes,
            created_by_subject, created_by_name, created_at
          ) values ($1, 'legacy-ingest', $2, array['ingest'], 'system', 'Legacy ingest token', $3)
          on conflict (project_id, name) do update set
            token_hash = excluded.token_hash,
            scopes = array['ingest'],
            revoked_at = null`,
          [DEFAULT_PROJECT_ID, input.tokenHash, input.now],
        );
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },

    async getCapturePolicy(projectId, environment) {
      const result = await pool.query<CapturePolicyRow>(
        `select
          project_id, environment, capture_mode, sample_rate, version, updated_at
         from project_capture_policies
         where project_id = $1 and environment = $2`,
        [projectId, environment],
      );
      const row = result.rows[0];
      return row === undefined ? null : mapCapturePolicy(row);
    },

    async setCapturePolicy(policy, principal) {
      const result = await pool.query<CapturePolicyRow>(
        `insert into project_capture_policies (
          project_id, environment, capture_mode, sample_rate, version,
          updated_by_subject, updated_by_name, updated_at
        )
        select id, $2, $3, $4, $5, $6, $7, $8
        from projects
        where id = $1
        on conflict (project_id, environment) do update set
          capture_mode = excluded.capture_mode,
          sample_rate = excluded.sample_rate,
          version = excluded.version,
          updated_by_subject = excluded.updated_by_subject,
          updated_by_name = excluded.updated_by_name,
          updated_at = excluded.updated_at
        returning
          project_id, environment, capture_mode, sample_rate, version, updated_at`,
        [
          policy.projectId,
          policy.environment,
          policy.captureMode,
          policy.sampleRate,
          policy.version,
          principal.subject,
          principal.displayName,
          policy.updatedAt,
        ],
      );
      const row = result.rows[0];
      return row === undefined ? null : mapCapturePolicy(row);
    },
  };
}

interface ProjectRow {
  id: string;
  slug: string;
  name: string;
  created_at: Date;
}

interface TokenRow {
  id: string;
  project_id: string;
  name: string;
  scopes: string[];
  created_at: Date;
  last_used_at: Date | null;
  revoked_at: Date | null;
}

interface AuthenticationRow {
  id: string;
  project_id: string;
  scopes: string[];
}

interface CapturePolicyRow {
  project_id: string;
  environment: "prod" | "staging" | "dev" | "test";
  capture_mode: "full" | "metadata_only";
  sample_rate: number;
  version: number;
  updated_at: Date;
}

function mapProject(row: ProjectRow) {
  return {
    projectId: row.id,
    slug: row.slug,
    name: row.name,
    createdAt: row.created_at.toISOString(),
  };
}

function mapToken(row: TokenRow): ProjectTokenRecord {
  return {
    projectId: row.project_id,
    tokenId: row.id,
    name: row.name,
    scopes: row.scopes.filter(isProjectTokenScope),
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
    revokedAt: row.revoked_at?.toISOString() ?? null,
  };
}

function isProjectTokenScope(value: string): value is ProjectTokenScope {
  return (
    value === "ingest" ||
    value === "datasets:read" ||
    value === "datasets:content:read" ||
    value === "experiments:run"
  );
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "23505"
  );
}

function mapCapturePolicy(row: CapturePolicyRow) {
  return {
    projectId: row.project_id,
    environment: row.environment,
    captureMode: row.capture_mode,
    sampleRate: row.sample_rate,
    version: row.version,
    updatedAt: row.updated_at.toISOString(),
  };
}
