import type {
  MetricsBreakdownQuery,
  MetricsBreakdownResponse,
  MetricsBreakdownRow,
  MetricsDimension,
  MetricsEvaluatorQuality,
  MetricsGranularity,
  MetricsOverviewResponse,
  MetricsPoint,
  MetricsQuery,
  MetricsSummary,
} from "@runprism/contracts";
import {
  aggregateRollupRows,
  aggregateQualityRows,
  bucketDurationMs,
  granularityForRange,
  groupQualityRowsByMetricBucket,
  groupRowsByMetricBucket,
  metricBucketStart,
  type MetricQualityRow,
  type MetricQualityTotals,
  type MetricRollupRow,
} from "@runprism/metrics";

import { DEFAULT_PROJECT_ID } from "./projects.js";

export interface NormalizedMetricsQuery {
  projectId: string;
  startedAfter: Date;
  startedBefore: Date;
  environment?: string;
  appName?: string;
  taskType?: string;
  model?: string;
  promptVersion?: string;
  serviceVersion?: string;
}

export interface MetricEvaluatorQualityRow {
  evaluatorVersionId: string;
  evaluatorName: string;
  evaluatorVersion: number;
  evaluatedTraceCount: number;
  scoredCount: number;
  passedCount: number;
  failedCount: number;
  unscorableCount: number;
  scoreCount: number;
  scoreSum: number;
}

export interface MetricsRollupRead {
  rows: MetricRollupRow[];
  qualityRows: MetricQualityRow[];
  dataThrough: Date | null;
  unpricedLlmCallCount?: number;
  usageMissingCallCount?: number;
  evaluatorQualityRows?: MetricEvaluatorQualityRow[];
}

export interface MetricsRepository {
  load(query: NormalizedMetricsQuery): Promise<MetricsRollupRead>;
}

export interface MetricsService {
  overview(
    query: MetricsQuery,
    projectId?: string,
  ): Promise<MetricsOverviewResponse>;
  breakdown(
    query: MetricsBreakdownQuery,
    projectId?: string,
  ): Promise<MetricsBreakdownResponse>;
}

export interface MetricsServiceOptions {
  now?: () => Date;
}

export class InvalidMetricsQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidMetricsQueryError";
  }
}

const MAX_RANGE_MS = 31 * 24 * 60 * 60 * 1000;
const DEFAULT_RANGE_MS = 24 * 60 * 60 * 1000;
const DIMENSIONS = new Set<MetricsDimension>([
  "app",
  "model",
  "taskType",
  "promptVersion",
  "serviceVersion",
]);

export function createMetricsService(
  repository: MetricsRepository,
  options: MetricsServiceOptions = {},
): MetricsService {
  const now = options.now ?? (() => new Date());

  return {
    async overview(query, projectId = DEFAULT_PROJECT_ID) {
      const normalized = normalizeMetricsQuery(query, now(), projectId);
      const data = await repository.load(normalized);
      const granularity = granularityForRange(
        normalized.startedAfter,
        normalized.startedBefore,
      );
      const series = buildSeries(data.rows, data.qualityRows, granularity);
      const qualityTotals = aggregateQualityRows(data.qualityRows);
      const summary = summaryFromRows(data.rows, qualityTotals);
      const coverageDenominator = Math.max(
        summary.traceCount,
        qualityTotals.traceCount,
      );
      const evaluatorQuality: MetricsEvaluatorQuality[] = [
        ...(data.evaluatorQualityRows ?? []),
      ]
        .map((row) => ({
          evaluatorVersionId: row.evaluatorVersionId,
          evaluatorName: row.evaluatorName,
          evaluatorVersion: row.evaluatorVersion,
          evaluatedTraceCount: row.evaluatedTraceCount,
          scoredCount: row.scoredCount,
          passedCount: row.passedCount,
          failedCount: row.failedCount,
          unscorableCount: row.unscorableCount,
          passRate: ratio(row.passedCount, row.scoredCount),
          averageScore:
            row.scoreCount === 0 ? null : row.scoreSum / row.scoreCount,
          sampleCoverage:
            coverageDenominator === 0
              ? null
              : Math.min(1, row.evaluatedTraceCount / coverageDenominator),
        }))
        .sort(
          (left, right) =>
            right.failedCount - left.failedCount ||
            right.unscorableCount - left.unscorableCount ||
            right.evaluatedTraceCount - left.evaluatedTraceCount ||
            left.evaluatorName.localeCompare(right.evaluatorName) ||
            right.evaluatorVersion - left.evaluatorVersion,
        );
      return {
        scope: {
          startedAfter: normalized.startedAfter.toISOString(),
          startedBefore: normalized.startedBefore.toISOString(),
          granularity,
          generatedAt: now().toISOString(),
          dataThrough: data.dataThrough?.toISOString() ?? null,
        },
        summary,
        series,
        unpricedLlmCallCount: data.unpricedLlmCallCount ?? 0,
        usageMissingCallCount: data.usageMissingCallCount ?? 0,
        evaluatorQuality,
      };
    },

    async breakdown(query, projectId = DEFAULT_PROJECT_ID) {
      const normalized = normalizeMetricsQuery(query, now(), projectId);
      const dimension = normalizeDimension(query.dimension);
      const limit = normalizeLimit(query.limit);
      const data = await repository.load(normalized);
      const granularity = granularityForRange(
        normalized.startedAfter,
        normalized.startedBefore,
      );
      const total = aggregateRollupRows(data.rows);
      const groups = new Map<string, MetricRollupRow[]>();
      for (const row of data.rows) {
        const value = dimensionValue(row, dimension);
        const group = groups.get(value) ?? [];
        group.push(row);
        groups.set(value, group);
      }
      const qualityGroups = new Map<string, MetricQualityRow[]>();
      for (const row of data.qualityRows) {
        const value = qualityDimensionValue(row, dimension);
        const group = qualityGroups.get(value) ?? [];
        group.push(row);
        qualityGroups.set(value, group);
      }
      const items: MetricsBreakdownRow[] = [...groups.entries()]
        .map(([value, rows]) => {
          const totals = aggregateRollupRows(rows);
          const quality = aggregateQualityRows(qualityGroups.get(value) ?? []);
          return {
            value,
            traceCount: totals.traceCount,
            costMicros: totals.costMicros,
            p50LatencyMs: totals.p50LatencyMs,
            p95LatencyMs: totals.p95LatencyMs,
            toolErrorRate: ratio(
              totals.toolErrorTraceCount,
              totals.toolTraceCount,
            ),
            successRate: ratio(
              totals.statusCounts.success,
              totals.finalizedTraceCount,
            ),
            negativeFeedbackRate: ratio(
              quality.negativeFeedbackTraceCount,
              quality.traceCount,
            ),
            onlineEvaluationPassRate: ratio(
              quality.passedEvaluationCount,
              quality.onlineEvaluationCount,
            ),
            averageScore:
              quality.scoreCount === 0
                ? null
                : quality.scoreSum / quality.scoreCount,
            traceShare:
              total.traceCount === 0
                ? 0
                : totals.traceCount / total.traceCount,
          };
        })
        .sort(
          (left, right) =>
            right.traceCount - left.traceCount ||
            right.costMicros - left.costMicros ||
            left.value.localeCompare(right.value),
        )
        .slice(0, limit);

      return {
        scope: {
          startedAfter: normalized.startedAfter.toISOString(),
          startedBefore: normalized.startedBefore.toISOString(),
          granularity,
          generatedAt: now().toISOString(),
          dataThrough: data.dataThrough?.toISOString() ?? null,
        },
        dimension,
        items,
      };
    },
  };
}

export function normalizeMetricsQuery(
  query: MetricsQuery,
  now: Date,
  projectId = DEFAULT_PROJECT_ID,
): NormalizedMetricsQuery {
  const startedBefore =
    parseDate(query.startedBefore, "startedBefore") ?? now;
  const startedAfter =
    parseDate(query.startedAfter, "startedAfter") ??
    new Date(startedBefore.getTime() - DEFAULT_RANGE_MS);
  if (startedBefore <= startedAfter) {
    throw new InvalidMetricsQueryError(
      "startedBefore must be later than startedAfter",
    );
  }
  if (startedBefore.getTime() - startedAfter.getTime() > MAX_RANGE_MS) {
    throw new InvalidMetricsQueryError("Metrics range cannot exceed 31 days");
  }

  return {
    projectId,
    startedAfter: floorHour(startedAfter),
    startedBefore: ceilHour(startedBefore),
    ...optionalEntry("environment", optionalFilter(query.environment)),
    ...optionalEntry("appName", optionalText(query.appName)),
    ...optionalEntry("taskType", optionalFilter(query.taskType)),
    ...optionalEntry("model", optionalText(query.model)),
    ...optionalEntry("promptVersion", optionalText(query.promptVersion)),
    ...optionalEntry("serviceVersion", optionalText(query.serviceVersion)),
  };
}

function buildSeries(
  rows: MetricRollupRow[],
  qualityRows: MetricQualityRow[],
  granularity: MetricsGranularity,
): MetricsPoint[] {
  const grouped = groupRowsByMetricBucket(rows, granularity);
  const qualityGrouped = groupQualityRowsByMetricBucket(
    qualityRows,
    granularity,
  );
  const bucketStarts = new Set([
    ...grouped.keys(),
    ...qualityGrouped.keys(),
  ]);
  return [...bucketStarts]
    .sort((left, right) => left - right)
    .map((bucketStartMs) => {
      const bucketRows = grouped.get(bucketStartMs) ?? [];
      const bucketStart = new Date(bucketStartMs);
      return {
        ...summaryFromRows(
          bucketRows,
          aggregateQualityRows(qualityGrouped.get(bucketStartMs) ?? []),
        ),
        bucketStart: bucketStart.toISOString(),
        bucketEnd: new Date(
          bucketStartMs + bucketDurationMs(granularity),
        ).toISOString(),
      };
    });
}

function summaryFromRows(
  rows: MetricRollupRow[],
  quality: MetricQualityTotals = aggregateQualityRows([]),
): MetricsSummary {
  const totals = aggregateRollupRows(rows);
  return {
    traceCount: totals.traceCount,
    finalizedTraceCount: totals.finalizedTraceCount,
    statusCounts: totals.statusCounts,
    successRate: ratio(
      totals.statusCounts.success,
      totals.finalizedTraceCount,
    ),
    failureRate: ratio(
      totals.statusCounts.failed,
      totals.finalizedTraceCount,
    ),
    costMicros: totals.costMicros,
    inputTokens: totals.inputTokens,
    outputTokens: totals.outputTokens,
    toolErrorRate: ratio(
      totals.toolErrorTraceCount,
      totals.toolTraceCount,
    ),
    p50LatencyMs: totals.p50LatencyMs,
    p95LatencyMs: totals.p95LatencyMs,
    negativeFeedbackTraceCount: quality.negativeFeedbackTraceCount,
    negativeFeedbackRate: ratio(
      quality.negativeFeedbackTraceCount,
      quality.traceCount,
    ),
    onlineEvaluationCount: quality.onlineEvaluationCount,
    passedEvaluationCount: quality.passedEvaluationCount,
    onlineEvaluationPassRate: ratio(
      quality.passedEvaluationCount,
      quality.onlineEvaluationCount,
    ),
    averageScore:
      quality.scoreCount === 0 ? null : quality.scoreSum / quality.scoreCount,
    estimatedPercentiles: true,
  };
}

function dimensionValue(
  row: MetricRollupRow,
  dimension: MetricsDimension,
): string {
  const value =
    dimension === "app"
      ? row.appName
      : dimension === "model"
        ? row.model
        : dimension === "taskType"
          ? row.taskType
          : dimension === "promptVersion"
            ? row.promptVersion
            : row.serviceVersion;
  return value === "" ? "unknown" : value;
}

function qualityDimensionValue(
  row: MetricQualityRow,
  dimension: MetricsDimension,
): string {
  const value =
    dimension === "app"
      ? row.appName
      : dimension === "model"
        ? row.model
        : dimension === "taskType"
          ? row.taskType
          : dimension === "promptVersion"
            ? row.promptVersion
            : row.serviceVersion;
  return value === "" ? "unknown" : value;
}

function normalizeDimension(value: string | undefined): MetricsDimension {
  const dimension = optionalText(value) ?? "app";
  if (!DIMENSIONS.has(dimension as MetricsDimension)) {
    throw new InvalidMetricsQueryError("Invalid metrics dimension");
  }
  return dimension as MetricsDimension;
}

function normalizeLimit(value: number | undefined): number {
  const parsed = Number(value ?? 10);
  if (!Number.isFinite(parsed)) {
    return 10;
  }
  return Math.min(Math.max(Math.trunc(parsed), 1), 50);
}

function parseDate(value: string | undefined, name: string): Date | undefined {
  const normalized = optionalText(value);
  if (normalized === undefined) {
    return undefined;
  }
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) {
    throw new InvalidMetricsQueryError(`${name} must be an ISO timestamp`);
  }
  return date;
}

function floorHour(value: Date): Date {
  return metricBucketStart(value, "hour");
}

function ceilHour(value: Date): Date {
  const floor = floorHour(value);
  return floor.getTime() === value.getTime()
    ? value
    : new Date(floor.getTime() + 60 * 60 * 1000);
}

function optionalText(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized === undefined || normalized === "" ? undefined : normalized;
}

function optionalFilter(value: string | undefined): string | undefined {
  return value === undefined || value === "" || value === "all"
    ? undefined
    : value;
}

function optionalEntry<Key extends string, Value>(
  key: Key,
  value: Value | undefined,
): Partial<Record<Key, Value>> {
  return value === undefined ? {} : ({ [key]: value } as Record<Key, Value>);
}

function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}
