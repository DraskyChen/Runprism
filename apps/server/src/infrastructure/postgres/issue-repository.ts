import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";

import {
  ISSUE_RULE_VERSION,
  classifyRuntimeIssueOutcome,
  type ExtractedRuntimeIssueSignal,
  type IssueDatasetCase,
  type IssueDatasetCaseLinkRequest,
  type IssueDatasetCaseLinkResponse,
  type IssueDetail,
  type IssueEvent,
  type IssueEventType,
  type IssueListResponse,
  type IssueSignalSource,
  type IssueStatus,
  type IssueStatusCounts,
  type IssueSummary,
  type IssueTraceSample,
  type IssueTrendPoint,
  type IssueVersionBucket,
  type RunStatus,
  type RuntimeIssueSpanInput,
  type RuntimeIssueTraceInput,
  type TraceIngestState,
} from "@runprism/contracts";

import {
  IssueNotFoundError,
  IssueValidationError,
  type IssueActor,
  type IssueRepository,
  type IssueSyncTraceRow,
  type IssueUpdatePatch,
  type NormalizedIssueListQuery,
} from "../../application/issues.js";

interface IssueListRow {
  id: string;
  fingerprint: string;
  rule_version: string;
  signal_source: IssueSignalSource;
  environment: string;
  app_name: string;
  operation_name: string;
  error_type: string;
  error_template: string;
  title: string;
  status: IssueStatus;
  is_critical: boolean;
  suspected_recurrence: boolean;
  fixed_service_version: string | null;
  verified_at: Date | null;
  verified_report_url: string | null;
  ignored_reason: string | null;
  first_seen_at: Date;
  last_seen_at: Date;
  updated_at: Date;
  affected_run_count: string;
  failed_run_count: string;
  recovered_run_count: string;
  affected_session_count: string;
  service_versions: string[] | null;
  linked_case_count: string;
  sample_trace_id: string | null;
}

interface StatusCountRow {
  status: IssueStatus;
  total: string;
}

interface VersionBucketRow {
  service_version: string;
  affected_run_count: string;
  failed_run_count: string;
  recovered_run_count: string;
  last_seen_at: Date;
}

interface TrendRow {
  bucket_start: Date;
  failed_run_count: string;
  recovered_run_count: string;
}

interface SampleTraceRow {
  trace_id: string;
  run_name: string;
  app_name: string | null;
  environment: string | null;
  service_version: string | null;
  prompt_version: string | null;
  eval_case_id: string | null;
  session_id: string | null;
  failing_span_id: string | null;
  outcome: "failed" | "recovered";
  run_status: RunStatus | null;
  ingest_state: TraceIngestState;
  duration_ms: number | null;
  tool_error_count: number;
  start_time: Date;
  linked_case_count: string;
}

interface LinkedCaseRow {
  id: string;
  dataset_id: string;
  dataset_name: string;
  dataset_revision_id: string;
  dataset_revision: number;
  case_id: string;
  source_trace_id: string | null;
  created_by_name: string;
  created_at: Date;
}

interface EventRow {
  id: string;
  event_type: IssueEventType;
  from_status: IssueStatus | null;
  to_status: IssueStatus | null;
  actor_name: string;
  note: string | null;
  metadata: Record<string, unknown> | null;
  created_at: Date;
}

interface SyncTraceQueryRow {
  trace_id: string;
  project_id: string;
  environment: string | null;
  app_name: string | null;
  run_name: string;
  service_version: string | null;
  session_id: string | null;
  run_status: string | null;
  tool_error_count: number;
  start_time: Date;
}

interface SyncSpanQueryRow {
  trace_id: string;
  span_id: string;
  span_type: string;
  name: string;
  status: string;
  attributes: Record<string, unknown> | null;
}

export function createPostgresIssueRepository(pool: Pool): IssueRepository {
  return {
    async list(
      query: NormalizedIssueListQuery,
      projectId: string,
    ): Promise<IssueListResponse> {
      const { cte, params, whereClause } = buildScopedIssuesQuery(
        query,
        projectId,
      );

      const countsSql = `
        ${cte}
        select status, count(*)::text as total
        from scoped_issues
        where ${whereClause.withoutStatus}
        group by status
      `;
      const countsResult = await pool.query<StatusCountRow>(
        countsSql,
        params.withoutStatus,
      );
      const counts = buildStatusCounts(countsResult.rows);

      const itemsSql = `
        ${cte}
        select *
        from scoped_issues
        where ${whereClause.withStatus}
        order by
          is_critical desc,
          suspected_recurrence desc,
          affected_run_count desc,
          last_seen_at desc
        limit $${params.withStatus.length + 1}
      `;
      const itemsResult = await pool.query<IssueListRow>(itemsSql, [
        ...params.withStatus,
        query.limit,
      ]);

      const total = countForStatusFilter(counts, query.status);

      return {
        items: itemsResult.rows.map(mapIssueSummary),
        counts,
        total,
        startedAfter: query.startedAfter ?? null,
        startedBefore: query.startedBefore ?? null,
      };
    },

    async getById(
      issueId: string,
      projectId: string,
    ): Promise<IssueDetail | null> {
      return loadIssueDetail(pool, issueId, projectId);
    },

    async createManual(input, actor, projectId) {
      const client = await pool.connect();
      try {
        await client.query("begin");

        let traceRow: {
          trace_id: string;
          environment: string | null;
          app_name: string | null;
          service_version: string | null;
          session_id: string | null;
          run_status: string | null;
          tool_error_count: number;
          start_time: Date;
        } | null = null;

        if (input.traceId !== undefined) {
          const traceResult = await client.query<{
            trace_id: string;
            environment: string | null;
            app_name: string | null;
            service_version: string | null;
            session_id: string | null;
            run_status: string | null;
            tool_error_count: number;
            start_time: Date;
          }>(
            `select trace_id, environment, app_name, service_version, session_id,
                    run_status, tool_error_count, start_time
             from traces
             where project_id = $1 and trace_id = $2`,
            [projectId, input.traceId],
          );
          traceRow = traceResult.rows[0] ?? null;
          if (traceRow === null) {
            throw new IssueNotFoundError(
              `Trace ${input.traceId} was not found in this project`,
            );
          }
        }

        const environment =
          input.environment !== ""
            ? input.environment
            : (traceRow?.environment ?? "");
        const appName =
          input.appName !== "" ? input.appName : (traceRow?.app_name ?? "");
        const now = traceRow?.start_time ?? new Date();
        const fingerprint = `manual:${randomUUID()}`;

        const inserted = await client.query<{ id: string }>(
          `insert into issues (
            project_id, fingerprint, rule_version, signal_source,
            environment, app_name, operation_name, error_type, error_template,
            title, status, is_critical, first_seen_at, last_seen_at,
            created_by_subject, created_by_name
          ) values (
            $1, $2, $3, $4,
            $5, $6, $7, $8, $9,
            $10, 'new', $11, $12, $12,
            $13, $14
          )
          returning id`,
          [
            projectId,
            fingerprint,
            ISSUE_RULE_VERSION,
            input.signalSource,
            environment,
            appName,
            input.operationName,
            input.errorType,
            input.errorTemplate,
            input.title,
            input.isCritical,
            now,
            actor.subject,
            actor.displayName,
          ],
        );
        const issueId = inserted.rows[0]!.id;

        if (traceRow !== null) {
          const outcome =
            classifyRuntimeIssueOutcome(
              traceRow.run_status,
              traceRow.tool_error_count,
            ) ?? "failed";
          await client.query(
            `insert into issue_traces (
              issue_id, project_id, trace_id, outcome,
              service_version, session_id, trace_started_at
            ) values ($1, $2, $3, $4, $5, $6, $7)
            on conflict (issue_id, trace_id) do nothing`,
            [
              issueId,
              projectId,
              traceRow.trace_id,
              outcome,
              traceRow.service_version,
              traceRow.session_id,
              traceRow.start_time,
            ],
          );
        }

        await client.query(
          `insert into issue_events (
            issue_id, project_id, event_type, to_status,
            actor_subject, actor_name, note, metadata
          ) values ($1, $2, 'created', 'new', $3, $4, $5, $6::jsonb)`,
          [
            issueId,
            projectId,
            actor.subject,
            actor.displayName,
            input.note ?? null,
            JSON.stringify({
              signalSource: input.signalSource,
              ...(traceRow !== null ? { traceId: traceRow.trace_id } : {}),
            }),
          ],
        );

        await client.query("commit");
        const detail = await loadIssueDetail(pool, issueId, projectId);
        if (detail === null) {
          throw new IssueNotFoundError(`Issue ${issueId} was not found`);
        }
        return detail;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },

    async update(issueId, patch, previous, actor, projectId) {
      const client = await pool.connect();
      try {
        await client.query("begin");

        const sets: string[] = ["updated_at = now()"];
        const params: unknown[] = [projectId, issueId];
        const addSet = (column: string, value: unknown) => {
          params.push(value);
          sets.push(`${column} = $${params.length}`);
        };

        if (patch.status !== undefined) {
          addSet("status", patch.status);
        }
        if (patch.isCritical !== undefined) {
          addSet("is_critical", patch.isCritical);
        }
        if (patch.title !== undefined) {
          addSet("title", patch.title);
        }
        if (patch.fixedServiceVersion !== undefined) {
          addSet("fixed_service_version", patch.fixedServiceVersion);
        }
        if (patch.verifiedAt !== undefined) {
          addSet(
            "verified_at",
            patch.verifiedAt !== null ? new Date(patch.verifiedAt) : null,
          );
        }
        if (patch.verifiedReportUrl !== undefined) {
          addSet("verified_report_url", patch.verifiedReportUrl);
        }
        if (patch.ignoredReason !== undefined) {
          addSet("ignored_reason", patch.ignoredReason);
        }
        if (patch.suspectedRecurrence !== undefined) {
          addSet("suspected_recurrence", patch.suspectedRecurrence);
        }

        const updated = await client.query<{ id: string }>(
          `update issues
           set ${sets.join(", ")}
           where project_id = $1 and id = $2
           returning id`,
          params,
        );
        if (updated.rows.length === 0) {
          throw new IssueNotFoundError(`Issue ${issueId} was not found`);
        }

        if (patch.status !== undefined && patch.status !== previous.status) {
          await client.query(
            `insert into issue_events (
              issue_id, project_id, event_type, from_status, to_status,
              actor_subject, actor_name, note, metadata
            ) values ($1, $2, 'status_changed', $3, $4, $5, $6, $7, $8::jsonb)`,
            [
              issueId,
              projectId,
              previous.status,
              patch.status,
              actor.subject,
              actor.displayName,
              patch.note ??
                (patch.status === "ignored"
                  ? (patch.ignoredReason ?? previous.ignoredReason)
                  : null),
              JSON.stringify({
                ...(patch.fixedServiceVersion !== undefined
                  ? { fixedServiceVersion: patch.fixedServiceVersion }
                  : {}),
                ...(patch.verifiedReportUrl !== undefined
                  ? { verifiedReportUrl: patch.verifiedReportUrl }
                  : {}),
              }),
            ],
          );
        }

        if (
          patch.isCritical !== undefined &&
          patch.isCritical !== previous.isCritical
        ) {
          await client.query(
            `insert into issue_events (
              issue_id, project_id, event_type, actor_subject, actor_name, note, metadata
            ) values ($1, $2, 'critical_toggled', $3, $4, $5, $6::jsonb)`,
            [
              issueId,
              projectId,
              actor.subject,
              actor.displayName,
              patch.note ?? null,
              JSON.stringify({ isCritical: patch.isCritical }),
            ],
          );
        } else if (
          patch.note !== undefined &&
          (patch.status === undefined || patch.status === previous.status)
        ) {
          await client.query(
            `insert into issue_events (
              issue_id, project_id, event_type, actor_subject, actor_name, note
            ) values ($1, $2, 'note', $3, $4, $5)`,
            [issueId, projectId, actor.subject, actor.displayName, patch.note],
          );
        }

        await client.query("commit");
        const detail = await loadIssueDetail(pool, issueId, projectId);
        if (detail === null) {
          throw new IssueNotFoundError(`Issue ${issueId} was not found`);
        }
        return detail;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },

    async linkTrace(issueId, input, actor, projectId) {
      const client = await pool.connect();
      try {
        await client.query("begin");

        const issueCheck = await client.query<{ id: string }>(
          `select id from issues where project_id = $1 and id = $2`,
          [projectId, issueId],
        );
        if (issueCheck.rows.length === 0) {
          throw new IssueNotFoundError(`Issue ${issueId} was not found`);
        }

        const traceResult = await client.query<{
          trace_id: string;
          service_version: string | null;
          session_id: string | null;
          run_status: string | null;
          tool_error_count: number;
          start_time: Date;
        }>(
          `select trace_id, service_version, session_id, run_status,
                  tool_error_count, start_time
           from traces
           where project_id = $1 and trace_id = $2`,
          [projectId, input.traceId],
        );
        const trace = traceResult.rows[0];
        if (trace === undefined) {
          throw new IssueNotFoundError(
            `Trace ${input.traceId} was not found in this project`,
          );
        }

        const outcome =
          input.outcome ??
          classifyRuntimeIssueOutcome(trace.run_status, trace.tool_error_count) ??
          "failed";

        await client.query(
          `insert into issue_traces (
            issue_id, project_id, trace_id, outcome,
            service_version, session_id, trace_started_at,
            removed_at, removed_by_subject, removed_by_name, removed_reason
          ) values ($1, $2, $3, $4, $5, $6, $7, null, null, null, null)
          on conflict (issue_id, trace_id) do update set
            outcome = excluded.outcome,
            service_version = excluded.service_version,
            session_id = excluded.session_id,
            trace_started_at = excluded.trace_started_at,
            removed_at = null,
            removed_by_subject = null,
            removed_by_name = null,
            removed_reason = null`,
          [
            issueId,
            projectId,
            trace.trace_id,
            outcome,
            trace.service_version,
            trace.session_id,
            trace.start_time,
          ],
        );

        await client.query(
          `update issues
           set first_seen_at = least(first_seen_at, $3),
               last_seen_at = greatest(last_seen_at, $3),
               updated_at = now()
           where project_id = $1 and id = $2`,
          [projectId, issueId, trace.start_time],
        );

        await client.query(
          `insert into issue_events (
            issue_id, project_id, event_type, actor_subject, actor_name, note, metadata
          ) values ($1, $2, 'trace_linked', $3, $4, $5, $6::jsonb)`,
          [
            issueId,
            projectId,
            actor.subject,
            actor.displayName,
            input.note ?? null,
            JSON.stringify({ traceId: trace.trace_id, outcome }),
          ],
        );

        await client.query("commit");
        const detail = await loadIssueDetail(pool, issueId, projectId);
        if (detail === null) {
          throw new IssueNotFoundError(`Issue ${issueId} was not found`);
        }
        return detail;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },

    async removeTrace(issueId, traceId, reason, actor, projectId) {
      const client = await pool.connect();
      try {
        await client.query("begin");

        const result = await client.query<{ trace_id: string }>(
          `update issue_traces
           set removed_at = now(),
               removed_by_subject = $4,
               removed_by_name = $5,
               removed_reason = $6
           where project_id = $1
             and issue_id = $2
             and trace_id = $3
             and removed_at is null
           returning trace_id`,
          [projectId, issueId, traceId, actor.subject, actor.displayName, reason],
        );
        if (result.rows.length === 0) {
          throw new IssueNotFoundError(
            `Active trace ${traceId} was not found on issue ${issueId}`,
          );
        }

        await client.query(
          `update issues set updated_at = now() where project_id = $1 and id = $2`,
          [projectId, issueId],
        );

        await client.query(
          `insert into issue_events (
            issue_id, project_id, event_type, actor_subject, actor_name, note, metadata
          ) values ($1, $2, 'trace_removed', $3, $4, $5, $6::jsonb)`,
          [
            issueId,
            projectId,
            actor.subject,
            actor.displayName,
            reason,
            JSON.stringify({ traceId }),
          ],
        );

        await client.query("commit");
        const detail = await loadIssueDetail(pool, issueId, projectId);
        if (detail === null) {
          throw new IssueNotFoundError(`Issue ${issueId} was not found`);
        }
        return detail;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },

    async linkDatasetCase(
      issueId,
      input: IssueDatasetCaseLinkRequest,
      actor,
      projectId,
    ): Promise<IssueDatasetCaseLinkResponse> {
      const client = await pool.connect();
      try {
        await client.query("begin");

        const issueCheck = await client.query<{ id: string }>(
          `select id from issues where project_id = $1 and id = $2`,
          [projectId, issueId],
        );
        if (issueCheck.rows.length === 0) {
          throw new IssueNotFoundError(`Issue ${issueId} was not found`);
        }

        const revisionCheck = await client.query<{
          dataset_name: string;
          revision: number;
        }>(
          `select d.name as dataset_name, r.revision
           from datasets d
           join dataset_revisions r on r.dataset_id = d.id
           where d.project_id = $1
             and d.id = $2
             and r.id = $3`,
          [projectId, input.datasetId, input.datasetRevisionId],
        );
        const revRow = revisionCheck.rows[0];
        if (revRow === undefined) {
          throw new IssueValidationError(
            "Dataset or dataset revision was not found in this project",
          );
        }

        let existingCaseCountForTrace = 0;
        if (
          input.sourceTraceId !== null &&
          input.sourceTraceId !== undefined &&
          input.sourceTraceId !== ""
        ) {
          const dupCheck = await client.query<{ total: string }>(
            `select count(*)::text as total
             from issue_dataset_items
             where project_id = $1
               and issue_id = $2
               and source_trace_id = $3`,
            [projectId, issueId, input.sourceTraceId],
          );
          existingCaseCountForTrace = Number(dupCheck.rows[0]?.total ?? 0);
        }

        const inserted = await client.query<{
          id: string;
          created_at: Date;
        }>(
          `insert into issue_dataset_items (
            issue_id, project_id, dataset_id, dataset_revision_id,
            case_id, source_trace_id, created_by_subject, created_by_name
          ) values ($1, $2, $3, $4, $5, $6, $7, $8)
          on conflict (issue_id, dataset_id, case_id) do update set
            dataset_revision_id = excluded.dataset_revision_id,
            source_trace_id = coalesce(excluded.source_trace_id, issue_dataset_items.source_trace_id)
          returning id, created_at`,
          [
            issueId,
            projectId,
            input.datasetId,
            input.datasetRevisionId,
            input.caseId,
            input.sourceTraceId ?? null,
            actor.subject,
            actor.displayName,
          ],
        );

        await client.query(
          `update issues set updated_at = now() where project_id = $1 and id = $2`,
          [projectId, issueId],
        );

        await client.query(
          `insert into issue_events (
            issue_id, project_id, event_type, actor_subject, actor_name, note, metadata
          ) values ($1, $2, 'case_linked', $3, $4, $5, $6::jsonb)`,
          [
            issueId,
            projectId,
            actor.subject,
            actor.displayName,
            `${revRow.dataset_name} · ${input.caseId} (rev ${revRow.revision})`,
            JSON.stringify({
              datasetId: input.datasetId,
              datasetRevisionId: input.datasetRevisionId,
              caseId: input.caseId,
              sourceTraceId: input.sourceTraceId ?? null,
            }),
          ],
        );

        await client.query("commit");

        return {
          linkedCase: {
            id: inserted.rows[0]!.id,
            datasetId: input.datasetId,
            datasetName: revRow.dataset_name,
            datasetRevisionId: input.datasetRevisionId,
            datasetRevision: revRow.revision,
            caseId: input.caseId,
            sourceTraceId: input.sourceTraceId ?? null,
            createdBy: actor.displayName,
            createdAt: inserted.rows[0]!.created_at.toISOString(),
          },
          duplicateForTrace: existingCaseCountForTrace > 0,
          existingCaseCountForTrace,
        };
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },

    async listProjectRuntimeTraceInputs(
      projectId: string,
      limit: number,
    ): Promise<IssueSyncTraceRow[]> {
      const traceResult = await pool.query<SyncTraceQueryRow>(
        `select
          trace_id, project_id, environment, app_name, run_name,
          service_version, session_id, run_status, tool_error_count, start_time
         from traces
         where project_id = $1
           and (
             run_status in ('failed', 'timeout', 'partial')
             or tool_error_count > 0
             or exists (
               select 1 from spans s
               where s.trace_id = traces.trace_id
                 and s.status = 'ERROR'
             )
           )
         order by start_time desc
         limit $2`,
        [projectId, limit],
      );
      if (traceResult.rows.length === 0) {
        return [];
      }

      const traceIds = traceResult.rows.map((row) => row.trace_id);
      const spanResult = await pool.query<SyncSpanQueryRow>(
        `select trace_id, span_id, span_type, name, status, attributes
         from spans
         where trace_id = any($1::text[])
           and status = 'ERROR'
         order by start_time asc, span_id asc`,
        [traceIds],
      );

      const spansByTrace = new Map<string, RuntimeIssueSpanInput[]>();
      for (const row of spanResult.rows) {
        const list = spansByTrace.get(row.trace_id) ?? [];
        list.push({
          spanId: row.span_id,
          spanType: row.span_type,
          name: row.name,
          status: row.status,
          attributes: row.attributes ?? {},
        });
        spansByTrace.set(row.trace_id, list);
      }

      return traceResult.rows.map((row) => ({
        projectId: row.project_id,
        traceId: row.trace_id,
        environment: row.environment,
        appName: row.app_name,
        runName: row.run_name,
        serviceVersion: row.service_version,
        sessionId: row.session_id,
        runStatus: row.run_status,
        toolErrorCount: row.tool_error_count,
        startTime: row.start_time,
        spans: spansByTrace.get(row.trace_id) ?? [],
      }));
    },

    async upsertRuntimeSignals(trace, signals) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const result = await upsertRuntimeIssuesInTransaction(
          client,
          trace,
          signals,
        );
        await client.query("commit");
        return result;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

export async function upsertRuntimeIssuesInTransaction(
  client: PoolClient,
  trace: RuntimeIssueTraceInput,
  signals: ExtractedRuntimeIssueSignal[],
): Promise<{ issuesTouched: number; linksRecorded: number }> {
  let issuesTouched = 0;
  let linksRecorded = 0;

  for (const signal of signals) {
    const issueResult = await client.query<{
      id: string;
      status: IssueStatus;
      fixed_service_version: string | null;
      verified_at: Date | null;
      suspected_recurrence: boolean;
      inserted: boolean;
    }>(
      `insert into issues (
        project_id, fingerprint, rule_version, signal_source,
        environment, app_name, operation_name, error_type, error_template,
        title, status, first_seen_at, last_seen_at
      ) values (
        $1, $2, $3, 'runtime_failure',
        $4, $5, $6, $7, $8,
        $9, 'new', $10, $10
      )
      on conflict (project_id, environment, fingerprint) do update set
        first_seen_at = least(issues.first_seen_at, excluded.first_seen_at),
        last_seen_at = greatest(issues.last_seen_at, excluded.last_seen_at),
        updated_at = now()
      returning
        id, status, fixed_service_version, verified_at, suspected_recurrence,
        (xmax = 0) as inserted`,
      [
        trace.projectId,
        signal.fingerprint,
        signal.ruleVersion,
        signal.environment,
        signal.appName,
        signal.operationName,
        signal.errorType,
        signal.errorTemplate,
        signal.title,
        trace.startTime,
      ],
    );

    const issue = issueResult.rows[0]!;
    issuesTouched += 1;

    if (issue.inserted) {
      await client.query(
        `insert into issue_events (
          issue_id, project_id, event_type, to_status,
          actor_subject, actor_name, note, metadata
        ) values ($1, $2, 'created', 'new', 'system', 'System', $3, $4::jsonb)`,
        [
          issue.id,
          trace.projectId,
          `Auto-grouped (${signal.ruleVersion})`,
          JSON.stringify({
            traceId: trace.traceId,
            fingerprint: signal.fingerprint,
            ruleVersion: signal.ruleVersion,
          }),
        ],
      );
    }

    const linkResult = await client.query<{ trace_id: string }>(
      `insert into issue_traces (
        issue_id, project_id, trace_id, failing_span_id, outcome,
        service_version, session_id, trace_started_at
      ) values ($1, $2, $3, $4, $5, $6, $7, $8)
      on conflict (issue_id, trace_id) do update set
        failing_span_id = coalesce(excluded.failing_span_id, issue_traces.failing_span_id),
        outcome = excluded.outcome,
        service_version = excluded.service_version,
        session_id = excluded.session_id,
        trace_started_at = excluded.trace_started_at
      returning trace_id`,
      [
        issue.id,
        trace.projectId,
        trace.traceId,
        signal.failingSpanId,
        signal.outcome,
        trace.serviceVersion,
        trace.sessionId,
        trace.startTime,
      ],
    );
    if (linkResult.rows.length > 0) {
      linksRecorded += 1;
    }

    // Verified auto-reopen / suspected-recurrence rule:
    // Only evaluate NEW failures strictly after verified_at (never backfill old data!)
    if (
      signal.outcome === "failed" &&
      issue.status === "verified" &&
      issue.verified_at !== null &&
      trace.startTime.getTime() > issue.verified_at.getTime()
    ) {
      const sameFixedVersion =
        issue.fixed_service_version !== null &&
        issue.fixed_service_version !== "" &&
        trace.serviceVersion === issue.fixed_service_version;

      if (sameFixedVersion) {
        await client.query(
          `update issues
           set status = 'reopened',
               suspected_recurrence = false,
               updated_at = now()
           where id = $1 and project_id = $2`,
          [issue.id, trace.projectId],
        );
        await client.query(
          `insert into issue_events (
            issue_id, project_id, event_type, from_status, to_status,
            actor_subject, actor_name, note, metadata
          ) values ($1, $2, 'reopened', 'verified', 'reopened', 'system', 'System', $3, $4::jsonb)`,
          [
            issue.id,
            trace.projectId,
            `Recurred on fixed version ${trace.serviceVersion}`,
            JSON.stringify({
              traceId: trace.traceId,
              serviceVersion: trace.serviceVersion,
            }),
          ],
        );
      } else {
        const alreadyLogged = await client.query<{ id: string }>(
          `select id from issue_events
           where issue_id = $1
             and event_type = 'suspected_recurrence'
             and metadata->>'traceId' = $2
           limit 1`,
          [issue.id, trace.traceId],
        );
        if (!issue.suspected_recurrence) {
          await client.query(
            `update issues
             set suspected_recurrence = true,
                 updated_at = now()
             where id = $1 and project_id = $2`,
            [issue.id, trace.projectId],
          );
        }
        if (alreadyLogged.rows.length === 0) {
          await client.query(
            `insert into issue_events (
              issue_id, project_id, event_type, actor_subject, actor_name, note, metadata
            ) values ($1, $2, 'suspected_recurrence', 'system', 'System', $3, $4::jsonb)`,
            [
              issue.id,
              trace.projectId,
              `Matching failure observed on version ${trace.serviceVersion ?? "unknown"} after verification`,
              JSON.stringify({
                traceId: trace.traceId,
                serviceVersion: trace.serviceVersion,
              }),
            ],
          );
        }
      }
    }
  }

  return { issuesTouched, linksRecorded };
}

async function loadIssueDetail(
  pool: Pool,
  issueId: string,
  projectId: string,
): Promise<IssueDetail | null> {
  const summaryResult = await pool.query<IssueListRow>(
    `select
      i.id,
      i.fingerprint,
      i.rule_version,
      i.signal_source,
      i.environment,
      i.app_name,
      i.operation_name,
      i.error_type,
      i.error_template,
      i.title,
      i.status,
      i.is_critical,
      i.suspected_recurrence,
      i.fixed_service_version,
      i.verified_at,
      i.verified_report_url,
      i.ignored_reason,
      i.first_seen_at,
      i.last_seen_at,
      i.updated_at,
      coalesce(stats.affected_run_count, 0)::text as affected_run_count,
      coalesce(stats.failed_run_count, 0)::text as failed_run_count,
      coalesce(stats.recovered_run_count, 0)::text as recovered_run_count,
      coalesce(stats.affected_session_count, 0)::text as affected_session_count,
      stats.service_versions,
      coalesce(cases.linked_case_count, 0)::text as linked_case_count,
      stats.sample_trace_id
    from issues i
    left join lateral (
      select
        count(distinct it.trace_id) as affected_run_count,
        count(distinct it.trace_id) filter (where it.outcome = 'failed') as failed_run_count,
        count(distinct it.trace_id) filter (where it.outcome = 'recovered') as recovered_run_count,
        count(distinct it.session_id) filter (where it.session_id is not null and it.session_id <> '') as affected_session_count,
        array_remove(array_agg(distinct it.service_version), null) as service_versions,
        (
          select it2.trace_id
          from issue_traces it2
          join traces t2 on t2.trace_id = it2.trace_id and t2.project_id = it2.project_id
          where it2.issue_id = i.id and it2.removed_at is null
          order by
            (it2.outcome = 'failed') desc,
            (t2.ingest_state = 'sealed_complete') desc,
            it2.trace_started_at desc
          limit 1
        ) as sample_trace_id
      from issue_traces it
      where it.issue_id = i.id and it.removed_at is null
    ) stats on true
    left join lateral (
      select count(*)::int as linked_case_count
      from issue_dataset_items idi
      where idi.issue_id = i.id and idi.project_id = i.project_id
    ) cases on true
    where i.project_id = $1 and i.id = $2`,
    [projectId, issueId],
  );

  const row = summaryResult.rows[0];
  if (row === undefined) {
    return null;
  }

  const [versionResult, trendResult, samplesResult, casesResult, eventsResult] =
    await Promise.all([
      pool.query<VersionBucketRow>(
        `select
          coalesce(nullif(it.service_version, ''), 'unknown') as service_version,
          count(distinct it.trace_id)::text as affected_run_count,
          count(distinct it.trace_id) filter (where it.outcome = 'failed')::text as failed_run_count,
          count(distinct it.trace_id) filter (where it.outcome = 'recovered')::text as recovered_run_count,
          max(it.trace_started_at) as last_seen_at
        from issue_traces it
        where it.project_id = $1
          and it.issue_id = $2
          and it.removed_at is null
        group by coalesce(nullif(it.service_version, ''), 'unknown')
        order by count(distinct it.trace_id) desc, max(it.trace_started_at) desc`,
        [projectId, issueId],
      ),
      pool.query<TrendRow>(
        `select
          date_trunc('hour', it.trace_started_at) as bucket_start,
          count(distinct it.trace_id) filter (where it.outcome = 'failed')::text as failed_run_count,
          count(distinct it.trace_id) filter (where it.outcome = 'recovered')::text as recovered_run_count
        from issue_traces it
        where it.project_id = $1
          and it.issue_id = $2
          and it.removed_at is null
        group by date_trunc('hour', it.trace_started_at)
        order by bucket_start asc
        limit 168`,
        [projectId, issueId],
      ),
      pool.query<SampleTraceRow>(
        `select
          it.trace_id,
          t.run_name,
          t.app_name,
          t.environment,
          t.service_version,
          t.prompt_version,
          t.eval_case_id,
          t.session_id,
          it.failing_span_id,
          it.outcome,
          t.run_status,
          t.ingest_state,
          t.duration_ms,
          t.tool_error_count,
          t.start_time,
          coalesce(lc.cnt, 0)::text as linked_case_count
        from issue_traces it
        join traces t
          on t.trace_id = it.trace_id and t.project_id = it.project_id
        left join lateral (
          select count(*)::int as cnt
          from issue_dataset_items idi
          where idi.issue_id = it.issue_id
            and idi.project_id = it.project_id
            and idi.source_trace_id = it.trace_id
        ) lc on true
        where it.project_id = $1
          and it.issue_id = $2
          and it.removed_at is null
        order by
          (it.outcome = 'failed') desc,
          (t.ingest_state = 'sealed_complete') desc,
          it.trace_started_at desc
        limit 25`,
        [projectId, issueId],
      ),
      pool.query<LinkedCaseRow>(
        `select
          idi.id,
          idi.dataset_id,
          d.name as dataset_name,
          idi.dataset_revision_id,
          dr.revision as dataset_revision,
          idi.case_id,
          idi.source_trace_id,
          idi.created_by_name,
          idi.created_at
        from issue_dataset_items idi
        join datasets d on d.id = idi.dataset_id
        join dataset_revisions dr on dr.id = idi.dataset_revision_id
        where idi.project_id = $1 and idi.issue_id = $2
        order by idi.created_at desc`,
        [projectId, issueId],
      ),
      pool.query<EventRow>(
        `select
          id, event_type, from_status, to_status,
          actor_name, note, metadata, created_at
        from issue_events
        where project_id = $1 and issue_id = $2
        order by created_at desc, id desc
        limit 100`,
        [projectId, issueId],
      ),
    ]);

  return {
    ...mapIssueSummary(row),
    versionDistribution: versionResult.rows.map(
      (bucket): IssueVersionBucket => ({
        serviceVersion: bucket.service_version,
        affectedRunCount: Number(bucket.affected_run_count),
        failedRunCount: Number(bucket.failed_run_count),
        recoveredRunCount: Number(bucket.recovered_run_count),
        lastSeenAt: bucket.last_seen_at.toISOString(),
      }),
    ),
    trend: trendResult.rows.map(
      (point): IssueTrendPoint => ({
        bucketStart: point.bucket_start.toISOString(),
        failedRunCount: Number(point.failed_run_count),
        recoveredRunCount: Number(point.recovered_run_count),
      }),
    ),
    samples: samplesResult.rows.map(
      (sample): IssueTraceSample => ({
        traceId: sample.trace_id,
        runName: sample.run_name,
        appName: sample.app_name,
        environment: sample.environment,
        serviceVersion: sample.service_version,
        promptVersion: sample.prompt_version,
        evalCaseId: sample.eval_case_id,
        sessionId: sample.session_id,
        failingSpanId: sample.failing_span_id,
        outcome: sample.outcome,
        runStatus: sample.run_status,
        ingestState: sample.ingest_state,
        latencyMs: sample.duration_ms,
        toolErrorCount: sample.tool_error_count,
        startedAt: sample.start_time.toISOString(),
        datasetEligible: sample.ingest_state === "sealed_complete",
        linkedCaseCount: Number(sample.linked_case_count),
      }),
    ),
    linkedCases: casesResult.rows.map(
      (linked): IssueDatasetCase => ({
        id: linked.id,
        datasetId: linked.dataset_id,
        datasetName: linked.dataset_name,
        datasetRevisionId: linked.dataset_revision_id,
        datasetRevision: linked.dataset_revision,
        caseId: linked.case_id,
        sourceTraceId: linked.source_trace_id,
        createdBy: linked.created_by_name,
        createdAt: linked.created_at.toISOString(),
      }),
    ),
    events: eventsResult.rows.map(
      (event): IssueEvent => ({
        id: event.id,
        eventType: event.event_type,
        fromStatus: event.from_status,
        toStatus: event.to_status,
        actorName: event.actor_name,
        note: event.note,
        metadata: event.metadata ?? {},
        createdAt: event.created_at.toISOString(),
      }),
    ),
  };
}

function buildScopedIssuesQuery(
  query: NormalizedIssueListQuery,
  projectId: string,
) {
  const baseParams: unknown[] = [projectId];
  const traceConditions: string[] = [
    "it.issue_id = i.id",
    "it.removed_at is null",
  ];
  const issueConditions: string[] = ["i.project_id = $1"];

  if (query.environment !== undefined) {
    baseParams.push(query.environment);
    issueConditions.push(`i.environment = $${baseParams.length}`);
  }
  if (query.appName !== undefined) {
    baseParams.push(query.appName);
    issueConditions.push(`i.app_name = $${baseParams.length}`);
  }
  if (query.signalSource !== undefined) {
    baseParams.push(query.signalSource);
    issueConditions.push(`i.signal_source = $${baseParams.length}`);
  }
  if (query.search !== undefined) {
    baseParams.push(`%${query.search}%`);
    const ref = `$${baseParams.length}`;
    issueConditions.push(
      `(i.title ilike ${ref} or i.operation_name ilike ${ref} or i.error_type ilike ${ref} or i.error_template ilike ${ref})`,
    );
  }
  if (query.serviceVersion !== undefined) {
    baseParams.push(query.serviceVersion);
    traceConditions.push(`it.service_version = $${baseParams.length}`);
  }
  if (query.startedAfter !== undefined) {
    baseParams.push(new Date(query.startedAfter));
    traceConditions.push(`it.trace_started_at >= $${baseParams.length}`);
  }
  if (query.startedBefore !== undefined) {
    baseParams.push(new Date(query.startedBefore));
    traceConditions.push(`it.trace_started_at < $${baseParams.length}`);
  }

  const hasTraceFilter =
    query.serviceVersion !== undefined ||
    query.startedAfter !== undefined ||
    query.startedBefore !== undefined;

  const cte = `
    with scoped_issues as (
      select
        i.id,
        i.fingerprint,
        i.rule_version,
        i.signal_source,
        i.environment,
        i.app_name,
        i.operation_name,
        i.error_type,
        i.error_template,
        i.title,
        i.status,
        i.is_critical,
        i.suspected_recurrence,
        i.fixed_service_version,
        i.verified_at,
        i.verified_report_url,
        i.ignored_reason,
        coalesce(stats.first_seen_at, i.first_seen_at) as first_seen_at,
        coalesce(stats.last_seen_at, i.last_seen_at) as last_seen_at,
        i.updated_at,
        coalesce(stats.affected_run_count, 0) as affected_run_count,
        coalesce(stats.failed_run_count, 0) as failed_run_count,
        coalesce(stats.recovered_run_count, 0) as recovered_run_count,
        coalesce(stats.affected_session_count, 0) as affected_session_count,
        stats.service_versions,
        coalesce(cases.linked_case_count, 0) as linked_case_count,
        stats.sample_trace_id
      from issues i
      left join lateral (
        select
          count(distinct it.trace_id)::int as affected_run_count,
          count(distinct it.trace_id) filter (where it.outcome = 'failed')::int as failed_run_count,
          count(distinct it.trace_id) filter (where it.outcome = 'recovered')::int as recovered_run_count,
          count(distinct it.session_id) filter (where it.session_id is not null and it.session_id <> '')::int as affected_session_count,
          array_remove(array_agg(distinct it.service_version), null) as service_versions,
          min(it.trace_started_at) as first_seen_at,
          max(it.trace_started_at) as last_seen_at,
          (
            select it2.trace_id
            from issue_traces it2
            join traces t2 on t2.trace_id = it2.trace_id and t2.project_id = it2.project_id
            where ${traceConditions.join(" and ").replaceAll("it.", "it2.")}
            order by
              (it2.outcome = 'failed') desc,
              (t2.ingest_state = 'sealed_complete') desc,
              it2.trace_started_at desc
            limit 1
          ) as sample_trace_id
        from issue_traces it
        where ${traceConditions.join(" and ")}
      ) stats on true
      left join lateral (
        select count(*)::int as linked_case_count
        from issue_dataset_items idi
        where idi.issue_id = i.id and idi.project_id = i.project_id
      ) cases on true
      where ${issueConditions.join(" and ")}
    )
  `;

  const withoutStatusParts = ["true"];
  if (hasTraceFilter) {
    withoutStatusParts.push("affected_run_count > 0");
  }

  const withStatusParts = [...withoutStatusParts];
  const withStatusParams = [...baseParams];
  if (query.status === "open") {
    withStatusParts.push(
      "status in ('new', 'investigating', 'awaiting_verification', 'reopened')",
    );
  } else if (query.status !== "all") {
    withStatusParams.push(query.status);
    withStatusParts.push(`status = $${withStatusParams.length}`);
  }

  return {
    cte,
    params: {
      withoutStatus: baseParams,
      withStatus: withStatusParams,
    },
    whereClause: {
      withoutStatus: withoutStatusParts.join(" and "),
      withStatus: withStatusParts.join(" and "),
    },
  };
}

function mapIssueSummary(row: IssueListRow): IssueSummary {
  return {
    issueId: row.id,
    fingerprint: row.fingerprint,
    ruleVersion: row.rule_version,
    signalSource: row.signal_source,
    environment: row.environment !== "" ? row.environment : null,
    appName: row.app_name !== "" ? row.app_name : null,
    operationName: row.operation_name,
    errorType: row.error_type,
    errorTemplate: row.error_template,
    title: row.title,
    status: row.status,
    isCritical: row.is_critical,
    suspectedRecurrence: row.suspected_recurrence,
    fixedServiceVersion: row.fixed_service_version,
    verifiedAt: row.verified_at ? row.verified_at.toISOString() : null,
    verifiedReportUrl: row.verified_report_url,
    ignoredReason: row.ignored_reason,
    affectedRunCount: Number(row.affected_run_count),
    failedRunCount: Number(row.failed_run_count),
    recoveredRunCount: Number(row.recovered_run_count),
    affectedSessionCount: Number(row.affected_session_count),
    serviceVersions: (row.service_versions ?? []).filter((v) => v !== "").sort(),
    linkedCaseCount: Number(row.linked_case_count),
    firstSeenAt: row.first_seen_at.toISOString(),
    lastSeenAt: row.last_seen_at.toISOString(),
    sampleTraceId: row.sample_trace_id,
    updatedAt: row.updated_at.toISOString(),
  };
}

function buildStatusCounts(rows: StatusCountRow[]): IssueStatusCounts {
  const counts: IssueStatusCounts = {
    open: 0,
    new: 0,
    investigating: 0,
    awaitingVerification: 0,
    verified: 0,
    reopened: 0,
    ignored: 0,
    all: 0,
  };
  for (const row of rows) {
    const value = Number(row.total);
    counts.all += value;
    switch (row.status) {
      case "new":
        counts.new = value;
        counts.open += value;
        break;
      case "investigating":
        counts.investigating = value;
        counts.open += value;
        break;
      case "awaiting_verification":
        counts.awaitingVerification = value;
        counts.open += value;
        break;
      case "reopened":
        counts.reopened = value;
        counts.open += value;
        break;
      case "verified":
        counts.verified = value;
        break;
      case "ignored":
        counts.ignored = value;
        break;
    }
  }
  return counts;
}

function countForStatusFilter(
  counts: IssueStatusCounts,
  status: NormalizedIssueListQuery["status"],
): number {
  switch (status) {
    case "open":
      return counts.open;
    case "all":
      return counts.all;
    case "new":
      return counts.new;
    case "investigating":
      return counts.investigating;
    case "awaiting_verification":
      return counts.awaitingVerification;
    case "verified":
      return counts.verified;
    case "reopened":
      return counts.reopened;
    case "ignored":
      return counts.ignored;
  }
}
