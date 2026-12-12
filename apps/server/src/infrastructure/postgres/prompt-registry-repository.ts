import { createHash } from "node:crypto";

import type {
  PromptRegistryResponse,
  PromptRegistryGroup,
  PromptRegistryEvent,
  PromptRegistryStatus,
  PromptVersionDetail,
  PromptVersionSummary,
} from "@runprism/contracts";
import type { Pool } from "pg";

import type { HumanPrincipal } from "../../application/auth.js";
import {
  PromptVersionConflictError,
  PromptVersionNotFoundError,
  type NormalizedPromptVersion,
  type NormalizedPromptVersionUpdate,
  type PromptRegistryRepository,
} from "../../application/prompt-registry.js";

export function createPostgresPromptRegistryRepository(
  pool: Pool,
): PromptRegistryRepository {
  return {
    async list(projectId) {
      const [entries, observed] = await Promise.all([
        pool.query<PromptVersionRow>(
          `${promptVersionQuery()}
           where p.project_id = $1
           order by
             case when p.status = 'active' then 0 else 1 end,
             p.prompt_version`,
          [projectId],
        ),
        pool.query<ObservedPromptRow>(
          `select
             prompt_version,
             count(*)::integer as trace_count,
             max(start_time) as last_seen_at
           from traces t
           where prompt_version is not null
             and prompt_version <> ''
             and t.project_id = $1
             and not exists (
               select 1 from prompt_registry p
               where p.project_id = $1
                 and p.prompt_version = t.prompt_version
             )
           group by prompt_version
           order by trace_count desc, prompt_version
           limit 100`,
          [projectId],
        ),
      ]);
      return {
        entries: entries.rows.map(mapPromptVersion),
        groups: groupPromptVersions(entries.rows.map(mapPromptVersion)),
        observedUnregistered: observed.rows.map((row) => ({
          promptVersion: row.prompt_version,
          traceCount: row.trace_count,
          lastSeenAt: row.last_seen_at?.toISOString() ?? null,
        })),
      };
    },

    async get(projectId, promptVersion) {
      const [promptResult, historyResult] = await Promise.all([
        pool.query<PromptVersionRow>(
          `${promptVersionQuery()}
           where p.project_id = $1 and p.prompt_version = $2`,
          [projectId, promptVersion],
        ),
        pool.query<PromptRegistryEventRow>(
          `select
             id, prompt_version, event_type, actor_name,
             before_state, after_state, created_at
           from prompt_registry_events
           where project_id = $1 and prompt_version = $2
           order by created_at desc, id desc`,
          [projectId, promptVersion],
        ),
      ]);
      const row = promptResult.rows[0];
      if (row === undefined) {
        return null;
      }
      return {
        prompt: mapPromptVersion(row),
        content: row.content,
        history: historyResult.rows.map(mapPromptEvent),
      };
    },

    async create(projectId, principal, input) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        let promptSnapshotId: string | null = null;
        if (input.content !== null) {
          const contentHash = createHash("sha256")
            .update(input.content, "utf8")
            .digest("hex");
          const snapshot = await client.query<{ id: string }>(
            `insert into prompt_snapshots (
              project_id, name, content_hash, content,
              created_by_subject, created_by_name
            ) values ($1, $2, $3, $4, $5, $6)
            on conflict (project_id, name, content_hash) do update set
              name = excluded.name
            returning id`,
            [
              projectId,
              input.name,
              contentHash,
              input.content,
              principal.subject,
              principal.displayName,
            ],
          );
          promptSnapshotId = snapshot.rows[0]?.id ?? null;
          if (promptSnapshotId === null) {
            throw new Error("Prompt snapshot insert did not return an id");
          }
        }
        await client.query(
          `insert into prompt_registry (
             project_id, prompt_version, name, owner, description, status,
             prompt_snapshot_id, created_by_subject, created_by_name
           ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            projectId,
            input.promptVersion,
            input.name,
            input.owner,
            input.description,
            input.status,
            promptSnapshotId,
            principal.subject,
            principal.displayName,
          ],
        );
        await client.query(
          `insert into prompt_registry_events (
             project_id, prompt_version, event_type, actor_subject, actor_name,
             before_state, after_state
           ) values ($1, $2, 'created', $3, $4, '{}'::jsonb, $5::jsonb)`,
          [
            projectId,
            input.promptVersion,
            principal.subject,
            principal.displayName,
            JSON.stringify({
              name: input.name,
              owner: input.owner,
              description: input.description,
              status: input.status,
              ...(promptSnapshotId === null
                ? {}
                : { promptSnapshotId }),
            }),
          ],
        );
        const result = await client.query<PromptVersionRow>(
          `${promptVersionQuery()}
           where p.project_id = $1 and p.prompt_version = $2`,
          [projectId, input.promptVersion],
        );
        await client.query("commit");
        const row = result.rows[0];
        if (row === undefined) {
          throw new Error("Registered prompt version could not be loaded");
        }
        return mapPromptVersion(row);
      } catch (error) {
        await client.query("rollback");
        if (isUniqueViolation(error)) {
          throw new PromptVersionConflictError();
        }
        throw error;
      } finally {
        client.release();
      }
    },

    async update(projectId, principal, promptVersion, input) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const existing = await client.query<PromptRegistryStateRow>(
          `select
             prompt_version, name, owner, description, status
           from prompt_registry
           where project_id = $1 and prompt_version = $2
           for update`,
          [projectId, promptVersion],
        );
        const before = existing.rows[0];
        if (before === undefined) {
          throw new PromptVersionNotFoundError();
        }
        const after = {
          name: input.name ?? before.name,
          owner: input.owner === undefined ? before.owner : input.owner,
          description:
            input.description === undefined
              ? before.description
              : input.description,
          status: input.status ?? before.status,
        };
        await client.query(
          `update prompt_registry set
             name = $2,
             owner = $3,
             description = $4,
             status = $5,
             updated_at = now()
           where project_id = $1 and prompt_version = $2`,
          [
            projectId,
            promptVersion,
            after.name,
            after.owner,
            after.description,
            after.status,
          ],
        );
        await client.query(
          `insert into prompt_registry_events (
             project_id, prompt_version, event_type, actor_subject, actor_name,
             before_state, after_state
           ) values ($1, $2, 'updated', $3, $4, $5::jsonb, $6::jsonb)`,
          [
            projectId,
            promptVersion,
            principal.subject,
            principal.displayName,
            JSON.stringify(promptState(before)),
            JSON.stringify(after),
          ],
        );
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
      const detail = await this.get(projectId, promptVersion);
      if (detail === null) {
        throw new PromptVersionNotFoundError();
      }
      return detail;
    },
  };
}

function promptVersionQuery(): string {
  return `select
    p.prompt_version, p.name, p.owner, p.description, p.status,
    p.prompt_snapshot_id, p.created_at, p.updated_at,
    s.content_hash, s.content,
    (select count(*) from traces t
     where t.project_id = p.project_id
       and t.prompt_version = p.prompt_version)::integer as trace_count,
    (select count(distinct r.dataset_id)
     from dataset_items i
     join dataset_revisions r on r.id = i.dataset_revision_id
     join datasets d on d.id = r.dataset_id
     where d.project_id = p.project_id
       and i.prompt_version = p.prompt_version)::integer as dataset_count,
    (select count(*) from evaluation_runs e
     where e.project_id = p.project_id
       and e.trace_selector->>'promptVersion' = p.prompt_version)
      ::integer as evaluation_count,
    (select max(t.start_time) from traces t
     where t.project_id = p.project_id
       and t.prompt_version = p.prompt_version) as last_seen_at
  from prompt_registry p
  left join prompt_snapshots s
    on s.id = p.prompt_snapshot_id
    or (
      p.prompt_snapshot_id is null
      and s.project_id = p.project_id
      and s.name = p.name
      and s.content_hash = p.prompt_version
    )`;
}

interface PromptVersionRow {
  prompt_version: string;
  name: string;
  owner: string | null;
  description: string | null;
  status: PromptRegistryStatus;
  prompt_snapshot_id: string | null;
  content_hash: string | null;
  content: string | null;
  created_at: Date;
  updated_at: Date;
  trace_count: number;
  dataset_count: number;
  evaluation_count: number;
  last_seen_at: Date | null;
}

interface ObservedPromptRow {
  prompt_version: string;
  trace_count: number;
  last_seen_at: Date | null;
}

interface PromptRegistryStateRow {
  prompt_version: string;
  name: string;
  owner: string | null;
  description: string | null;
  status: PromptRegistryStatus;
}

interface PromptRegistryEventRow {
  id: string;
  prompt_version: string;
  event_type: "created" | "updated";
  actor_name: string;
  before_state: Record<string, unknown>;
  after_state: Record<string, unknown>;
  created_at: Date;
}

function mapPromptVersion(row: PromptVersionRow): PromptVersionSummary {
  return {
    promptVersion: row.prompt_version,
    name: row.name,
    owner: row.owner,
    description: row.description,
    status: row.status,
    traceCount: row.trace_count,
    datasetCount: row.dataset_count,
    evaluationCount: row.evaluation_count,
    promptSnapshotId: row.prompt_snapshot_id,
    contentHash: row.content_hash,
    contentAvailable: row.content !== null,
    lastSeenAt: row.last_seen_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function groupPromptVersions(
  versions: PromptVersionSummary[],
): PromptRegistryGroup[] {
  const groups = new Map<string, PromptVersionSummary[]>();
  for (const version of versions) {
    const group = groups.get(version.name) ?? [];
    group.push(version);
    groups.set(version.name, group);
  }
  return [...groups.entries()]
    .map(([name, group]) => {
      const ordered = [...group].sort(
        (left, right) =>
          right.createdAt.localeCompare(left.createdAt) ||
          right.promptVersion.localeCompare(left.promptVersion),
      );
      const active = ordered.find((version) => version.status === "active");
      return {
        name,
        owner: ordered[0]?.owner ?? null,
        activeVersion: active?.promptVersion ?? null,
        versions: ordered,
        updatedAt:
          ordered
            .map((version) => version.updatedAt)
            .sort()
            .at(-1) ?? new Date(0).toISOString(),
      };
    })
    .sort(
      (left, right) =>
        right.updatedAt.localeCompare(left.updatedAt) ||
        left.name.localeCompare(right.name),
    );
}

function mapPromptEvent(row: PromptRegistryEventRow): PromptRegistryEvent {
  return {
    eventId: row.id,
    promptVersion: row.prompt_version,
    eventType: row.event_type,
    actor: row.actor_name,
    before: row.before_state,
    after: row.after_state,
    createdAt: row.created_at.toISOString(),
  };
}

function promptState(row: PromptRegistryStateRow): Record<string, unknown> {
  return {
    name: row.name,
    owner: row.owner,
    description: row.description,
    status: row.status,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}
