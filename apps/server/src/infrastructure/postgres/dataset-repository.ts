import {
  isRunStatus,
  type DatasetDetail,
  type DatasetItem,
  type DatasetRevisionDetail,
  type DatasetRevisionSummary,
  type DatasetSummary,
  type Environment,
  type RunStatus,
} from "@runprism/contracts";
import type { Pool, PoolClient } from "pg";

import type { HumanPrincipal } from "../../application/auth.js";
import {
  DatasetCaseConflictError,
  DatasetNameConflictError,
  DatasetNotFoundError,
  type DatasetRepository,
  type DatasetTraceSnapshot,
  type NormalizedDatasetCreate,
  type NormalizedDatasetRevision,
  type DatasetRevisionSnapshot,
} from "../../application/datasets.js";

export function createPostgresDatasetRepository(pool: Pool): DatasetRepository {
  return {
    async list(projectId) {
      const result = await pool.query<DatasetSummaryRow>(
        `select
          d.id as dataset_id, d.name, d.description, d.metadata,
          d.input_schema, d.expected_output_schema,
          latest.revision as latest_revision,
          coalesce(latest.item_count, 0)::integer as item_count,
          d.created_by_name, d.created_at, d.updated_at
        from datasets d
        left join lateral (
          select
            r.revision,
            (select count(*) from dataset_items i
             where i.dataset_revision_id = r.id) as item_count
          from dataset_revisions r
          where r.dataset_id = d.id
          order by r.revision desc
          limit 1
        ) latest on true
        where d.project_id = $1
        order by d.updated_at desc, d.id desc`,
        [projectId],
      );
      return result.rows.map(mapDatasetSummary);
    },

    async get(projectId, datasetId) {
      const datasetResult = await pool.query<DatasetSummaryRow>(
        `select
          d.id as dataset_id, d.name, d.description, d.metadata,
          d.input_schema, d.expected_output_schema,
          latest.revision as latest_revision,
          coalesce(latest.item_count, 0)::integer as item_count,
          d.created_by_name, d.created_at, d.updated_at
        from datasets d
        left join lateral (
          select
            r.revision,
            (select count(*) from dataset_items i
             where i.dataset_revision_id = r.id) as item_count
          from dataset_revisions r
          where r.dataset_id = d.id
          order by r.revision desc
          limit 1
        ) latest on true
        where d.id = $1 and d.project_id = $2`,
        [datasetId, projectId],
      );
      const dataset = datasetResult.rows[0];
      if (dataset === undefined) {
        return null;
      }
      const revisions = await pool.query<DatasetRevisionRow>(
        `select
          r.id as revision_id, r.dataset_id, r.revision, r.note,
          r.created_by_name, r.created_at,
          (select count(*) from dataset_items i
           where i.dataset_revision_id = r.id)::integer as item_count
        from dataset_revisions r
        where r.dataset_id = $1
        order by r.revision desc`,
        [datasetId],
      );
      return {
        ...mapDatasetSummary(dataset),
        revisions: revisions.rows.map(mapRevisionSummary),
      };
    },

    async getRevision(projectId, datasetId, revisionId) {
      return loadRevision(pool, datasetId, revisionId, projectId);
    },

    async getRevisionForProject(projectId, datasetId, revisionId) {
      return loadRevision(pool, datasetId, revisionId, projectId);
    },

    async hasRevisionForProject(projectId, revisionId) {
      const result = await pool.query(
        `select 1
         from dataset_revisions r
         join datasets d on d.id = r.dataset_id
         where r.id = $1 and d.project_id = $2`,
        [revisionId, projectId],
      );
      return (result.rowCount ?? 0) > 0;
    },

    async getRevisionSnapshot(projectId, datasetId, revisionId) {
      const revisionResult = await pool.query<DatasetRevisionRow>(
        `select
          r.id as revision_id, r.dataset_id, r.revision, r.note,
          r.created_by_name, r.created_at,
          (select count(*) from dataset_items i
           where i.dataset_revision_id = r.id)::integer as item_count
        from dataset_revisions r
        join datasets d on d.id = r.dataset_id
        where r.dataset_id = $1 and r.id = $2 and d.project_id = $3`,
        [datasetId, revisionId, projectId],
      );
      const revision = revisionResult.rows[0];
      if (revision === undefined) {
        return null;
      }
      const items = await pool.query<DatasetItemSnapshotRow>(
        `select
          i.id as item_id, i.case_id, i.source_trace_id, i.app_name,
          i.prompt_version, i.task_type, i.model, i.environment,
          i.run_status, i.source_started_at, i.input_content_ref,
          i.baseline_output_content_ref, i.expected_output_content_ref,
          i.expected_behavior, i.tags,
          input.sha256 as input_sha256,
          baseline.sha256 as baseline_output_sha256,
          expected.sha256 as expected_output_sha256
        from dataset_items i
        left join content_objects input
          on input.content_id::text = i.input_content_ref
        left join content_objects baseline
          on baseline.content_id::text = i.baseline_output_content_ref
        left join content_objects expected
          on expected.content_id::text = i.expected_output_content_ref
        where i.dataset_revision_id = $1
        order by i.case_id`,
        [revisionId],
      );
      return {
        summary: mapRevisionSummary(revision),
        items: items.rows.map(mapDatasetItemSnapshot),
      } satisfies DatasetRevisionSnapshot;
    },

    async create(projectId, principal, input) {
      try {
        const result = await pool.query<DatasetSummaryRow>(
          `with inserted as (
            insert into datasets (
              project_id, name, description, metadata, input_schema,
              expected_output_schema, created_by_subject, created_by_name
            ) values ($1, $2, $3, $4, $5, $6, $7, $8)
            returning *
          )
          select
            id as dataset_id, name, description, metadata,
            input_schema, expected_output_schema,
            null::integer as latest_revision,
            0::integer as item_count, created_by_name, created_at, updated_at
          from inserted`,
          [
            projectId,
            input.name,
            input.description,
            JSON.stringify(input.metadata),
            input.inputSchema === null
              ? null
              : JSON.stringify(input.inputSchema),
            input.expectedOutputSchema === null
              ? null
              : JSON.stringify(input.expectedOutputSchema),
            principal.subject,
            principal.displayName,
          ],
        );
        const row = result.rows[0];
        if (row === undefined) {
          throw new Error("Dataset insert did not return a row");
        }
        return mapDatasetSummary(row);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new DatasetNameConflictError();
        }
        throw error;
      }
    },

    async loadTraceSnapshots(projectId, traceIds) {
      if (traceIds.length === 0) {
        return [];
      }
      const result = await pool.query<TraceSnapshotRow>(
        `select
          t.trace_id, t.app_name, t.prompt_version, t.eval_case_id,
          t.task_type, t.model, t.environment, t.run_status, t.start_time,
          t.ingest_state, s.input_content_ref, s.output_content_ref
        from traces t
        left join spans s
          on s.trace_id = t.trace_id and s.span_id = t.root_span_id
        where t.project_id = $1 and t.trace_id = any($2::text[])`,
        [projectId, traceIds],
      );
      return result.rows.map(mapTraceSnapshot);
    },

    async createRevision(projectId, datasetId, principal, input) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const exists = await client.query(
          "select id from datasets where id = $1 and project_id = $2 for update",
          [datasetId, projectId],
        );
        if (exists.rowCount === 0) {
          throw new DatasetNotFoundError();
        }
        const revisionResult = await client.query<{ revision: number }>(
          `select coalesce(max(revision), 0) + 1 as revision
           from dataset_revisions
           where dataset_id = $1`,
          [datasetId],
        );
        const revision = revisionResult.rows[0]?.revision;
        if (revision === undefined) {
          throw new Error("Could not allocate dataset revision");
        }
        const created = await client.query<DatasetRevisionRow>(
          `insert into dataset_revisions (
            dataset_id, revision, note, created_by_subject, created_by_name
          ) values ($1, $2, $3, $4, $5)
          returning
            id as revision_id, dataset_id, revision, note, created_by_name,
            created_at, $6::integer as item_count`,
          [
            datasetId,
            revision,
            input.note,
            principal.subject,
            principal.displayName,
            input.items.length,
          ],
        );
        const revisionRow = created.rows[0];
        if (revisionRow === undefined) {
          throw new Error("Dataset revision insert did not return a row");
        }

        const items: DatasetItem[] = [];
        for (const item of input.items) {
          const inserted = await client.query<DatasetItemRow>(
            `insert into dataset_items (
              dataset_revision_id, case_id, source_trace_id, app_name,
              prompt_version, task_type, model, environment, run_status,
              source_started_at, input_content_ref, baseline_output_content_ref,
              expected_output_content_ref, expected_behavior, tags
            ) values (
              $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
              $15
            )
            returning
              id as item_id, case_id, source_trace_id, app_name,
              prompt_version, task_type, model, environment, run_status,
              source_started_at, input_content_ref, baseline_output_content_ref,
              expected_output_content_ref, expected_behavior, tags`,
            [
              revisionRow.revision_id,
              item.caseId,
              item.sourceTraceId,
              item.appName,
              item.promptVersion,
              item.taskType,
              item.model,
              item.environment,
              item.runStatus,
              item.sourceStartedAt === null
                ? null
                : new Date(item.sourceStartedAt),
              item.inputContentRef,
              item.baselineOutputContentRef,
              item.expectedOutputContentRef,
              item.expectedBehavior,
              JSON.stringify(item.tags),
            ],
          );
          const insertedItem = inserted.rows[0];
          if (insertedItem === undefined) {
            throw new Error("Dataset item insert did not return a row");
          }
          items.push(mapDatasetItem(insertedItem));
        }
        await client.query(
          "update datasets set updated_at = now() where id = $1",
          [datasetId],
        );
        await client.query("commit");
        return {
          ...mapRevisionSummary(revisionRow),
          items,
        };
      } catch (error) {
        await client.query("rollback");
        if (isUniqueViolation(error)) {
          throw new DatasetCaseConflictError(
            "A caseId already exists in this dataset revision",
          );
        }
        throw error;
      } finally {
        client.release();
      }
    },

    async createNewWithRevision(projectId, principal, dataset, input) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const createdDataset = await client.query<{ id: string }>(
          `insert into datasets (
            project_id, name, description, metadata, input_schema,
            expected_output_schema, created_by_subject, created_by_name
          ) values ($1, $2, $3, $4, $5, $6, $7, $8)
          returning id`,
          [
            projectId,
            dataset.name,
            dataset.description,
            JSON.stringify(dataset.metadata),
            dataset.inputSchema === null
              ? null
              : JSON.stringify(dataset.inputSchema),
            dataset.expectedOutputSchema === null
              ? null
              : JSON.stringify(dataset.expectedOutputSchema),
            principal.subject,
            principal.displayName,
          ],
        );
        const datasetId = createdDataset.rows[0]?.id;
        if (datasetId === undefined) {
          throw new Error("Dataset insert did not return an id");
        }
        const revision = await insertRevisionRow(
          client,
          datasetId,
          principal,
          input,
        );
        await client.query("commit");
        return revision;
      } catch (error) {
        await client.query("rollback");
        if (isUniqueViolation(error)) {
          throw uniqueViolationConstraint(error) === "datasets_name_unique_idx"
            ? new DatasetNameConflictError()
            : new DatasetCaseConflictError(
                "A caseId already exists in this dataset revision",
              );
        }
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

async function loadRevision(
  pool: Pool,
  datasetId: string,
  revisionId: string,
  projectId?: string,
): Promise<DatasetRevisionDetail | null> {
  const revisionResult = await pool.query<DatasetRevisionRow>(
    `select
      r.id as revision_id, r.dataset_id, r.revision, r.note,
      r.created_by_name, r.created_at,
      (select count(*) from dataset_items i
       where i.dataset_revision_id = r.id)::integer as item_count
    from dataset_revisions r
    join datasets d on d.id = r.dataset_id
    where r.dataset_id = $1 and r.id = $2
      and ($3::uuid is null or d.project_id = $3)`,
    [datasetId, revisionId, projectId ?? null],
  );
  const revision = revisionResult.rows[0];
  if (revision === undefined) {
    return null;
  }
  const items = await pool.query<DatasetItemRow>(
    `select
      id as item_id, case_id, source_trace_id, app_name,
      prompt_version, task_type, model, environment, run_status,
      source_started_at, input_content_ref, baseline_output_content_ref,
      expected_output_content_ref, expected_behavior, tags
    from dataset_items
    where dataset_revision_id = $1
    order by case_id`,
    [revisionId],
  );
  return {
    ...mapRevisionSummary(revision),
    items: items.rows.map(mapDatasetItem),
  };
}

async function insertRevisionRow(
  client: PoolClient,
  datasetId: string,
  principal: HumanPrincipal,
  input: NormalizedDatasetRevision,
): Promise<DatasetRevisionDetail> {
  const revisionResult = await client.query<{ revision: number }>(
    `select coalesce(max(revision), 0) + 1 as revision
     from dataset_revisions
     where dataset_id = $1`,
    [datasetId],
  );
  const revision = revisionResult.rows[0]?.revision;
  if (revision === undefined) {
    throw new Error("Could not allocate dataset revision");
  }
  const created = await client.query<DatasetRevisionRow>(
    `insert into dataset_revisions (
      dataset_id, revision, note, created_by_subject, created_by_name
    ) values ($1, $2, $3, $4, $5)
    returning
      id as revision_id, dataset_id, revision, note, created_by_name,
      created_at, $6::integer as item_count`,
    [
      datasetId,
      revision,
      input.note,
      principal.subject,
      principal.displayName,
      input.items.length,
    ],
  );
  const revisionRow = created.rows[0];
  if (revisionRow === undefined) {
    throw new Error("Dataset revision insert did not return a row");
  }

  const items: DatasetItem[] = [];
  for (const item of input.items) {
    const inserted = await client.query<DatasetItemRow>(
      `insert into dataset_items (
        dataset_revision_id, case_id, source_trace_id, app_name,
        prompt_version, task_type, model, environment, run_status,
        source_started_at, input_content_ref, baseline_output_content_ref,
        expected_output_content_ref, expected_behavior, tags
      ) values (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
        $15
      )
      returning
        id as item_id, case_id, source_trace_id, app_name,
        prompt_version, task_type, model, environment, run_status,
        source_started_at, input_content_ref, baseline_output_content_ref,
        expected_output_content_ref, expected_behavior, tags`,
      [
        revisionRow.revision_id,
        item.caseId,
        item.sourceTraceId,
        item.appName,
        item.promptVersion,
        item.taskType,
        item.model,
        item.environment,
        item.runStatus,
        item.sourceStartedAt === null
          ? null
          : new Date(item.sourceStartedAt),
        item.inputContentRef,
        item.baselineOutputContentRef,
        item.expectedOutputContentRef,
        item.expectedBehavior,
        JSON.stringify(item.tags),
      ],
    );
    const insertedItem = inserted.rows[0];
    if (insertedItem === undefined) {
      throw new Error("Dataset item insert did not return a row");
    }
    items.push(mapDatasetItem(insertedItem));
  }
  await client.query("update datasets set updated_at = now() where id = $1", [
    datasetId,
  ]);
  return {
    ...mapRevisionSummary(revisionRow),
    items,
  };
}

interface DatasetSummaryRow {
  dataset_id: string;
  name: string;
  description: string | null;
  metadata: unknown;
  input_schema: unknown;
  expected_output_schema: unknown;
  latest_revision: number | null;
  item_count: number;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
}

interface DatasetRevisionRow {
  revision_id: string;
  dataset_id: string;
  revision: number;
  item_count: number;
  note: string | null;
  created_by_name: string;
  created_at: Date;
}

interface DatasetItemRow {
  item_id: string;
  case_id: string;
  source_trace_id: string;
  app_name: string | null;
  prompt_version: string | null;
  task_type: string | null;
  model: string | null;
  environment: string | null;
  run_status: string | null;
  source_started_at: Date | null;
  input_content_ref: string;
  baseline_output_content_ref: string;
  expected_output_content_ref: string | null;
  expected_behavior: string | null;
  tags: unknown;
}

interface DatasetItemSnapshotRow extends DatasetItemRow {
  input_sha256: string | null;
  baseline_output_sha256: string | null;
  expected_output_sha256: string | null;
}

interface TraceSnapshotRow {
  trace_id: string;
  app_name: string | null;
  prompt_version: string | null;
  eval_case_id: string | null;
  task_type: string | null;
  model: string | null;
  environment: string | null;
  run_status: string | null;
  start_time: Date | null;
  ingest_state: string;
  input_content_ref: string | null;
  output_content_ref: string | null;
}

function mapDatasetSummary(row: DatasetSummaryRow): DatasetSummary {
  return {
    datasetId: row.dataset_id,
    name: row.name,
    description: row.description,
    metadata: normalizeMetadataRow(row.metadata),
    inputSchema: normalizeNullableObjectRow(row.input_schema),
    expectedOutputSchema: normalizeNullableObjectRow(
      row.expected_output_schema,
    ),
    latestRevision: row.latest_revision,
    itemCount: row.item_count,
    createdBy: row.created_by_name,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function normalizeMetadataRow(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function normalizeNullableObjectRow(
  value: unknown,
): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function mapRevisionSummary(
  row: DatasetRevisionRow,
): DatasetRevisionSummary {
  return {
    revisionId: row.revision_id,
    datasetId: row.dataset_id,
    revision: row.revision,
    itemCount: row.item_count,
    note: row.note,
    createdBy: row.created_by_name,
    createdAt: row.created_at.toISOString(),
  };
}

function mapDatasetItem(row: DatasetItemRow): DatasetItem {
  return {
    itemId: row.item_id,
    caseId: row.case_id,
    sourceTraceId: row.source_trace_id,
    appName: row.app_name,
    promptVersion: row.prompt_version,
    taskType: row.task_type,
    model: row.model,
    environment: normalizeEnvironment(row.environment),
    runStatus: normalizeRunStatus(row.run_status),
    sourceStartedAt: row.source_started_at?.toISOString() ?? null,
    inputContentRef: row.input_content_ref,
    baselineOutputContentRef: row.baseline_output_content_ref,
    expectedOutputContentRef: row.expected_output_content_ref,
    expectedBehavior: row.expected_behavior,
    tags: Array.isArray(row.tags)
      ? row.tags.filter((tag): tag is string => typeof tag === "string")
      : [],
  };
}

function mapDatasetItemSnapshot(row: DatasetItemSnapshotRow) {
  return {
    ...mapDatasetItem(row),
    inputSha256: row.input_sha256,
    baselineOutputSha256: row.baseline_output_sha256,
    expectedOutputSha256: row.expected_output_sha256,
  };
}

function mapTraceSnapshot(row: TraceSnapshotRow): DatasetTraceSnapshot {
  return {
    traceId: row.trace_id,
    appName: row.app_name,
    promptVersion: row.prompt_version,
    evalCaseId: row.eval_case_id,
    taskType: row.task_type,
    model: row.model,
    environment: normalizeEnvironment(row.environment),
    runStatus: normalizeRunStatus(row.run_status),
    sourceStartedAt: row.start_time?.toISOString() ?? null,
    ingestState: row.ingest_state,
    inputContentRef: row.input_content_ref,
    outputContentRef: row.output_content_ref,
  };
}

function normalizeEnvironment(value: string | null): Environment | null {
  return value === "prod" ||
    value === "staging" ||
    value === "dev" ||
    value === "test"
    ? value
    : null;
}

function normalizeRunStatus(value: string | null): RunStatus | null {
  return value !== null && isRunStatus(value) ? value : null;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

function uniqueViolationConstraint(error: unknown): string | null {
  return typeof error === "object" &&
    error !== null &&
    "constraint" in error &&
    typeof error.constraint === "string"
    ? error.constraint
    : null;
}
