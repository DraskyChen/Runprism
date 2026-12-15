import {
  Activity,
  CircleCheck,
  CircleX,
  Clock3,
  Gauge,
  SlidersHorizontal,
  Star,
  ThumbsDown,
  Wrench,
} from "lucide-react";
import { useState } from "react";

import type {
  MetricsDimension,
  MetricsOverviewResponse,
  MetricsPoint,
  MetricsSummary,
} from "@runprism/contracts";

import {
  formatCost,
  formatDuration,
  Metric,
} from "../traces/TracePrimitives.js";
import {
  DASHBOARD_DIMENSIONS,
  type DashboardDrilldown,
  type DashboardFilters,
} from "./model.js";
import { useDashboard } from "./useDashboard.js";
import {
  useI18n,
  type Locale,
  type TranslationKey,
} from "../../i18n.js";
import {
  SelectControl,
  TextField,
} from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ErrorAlert } from "@/components/ui/error-alert";
import { Badge } from "@/components/ui/badge";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  XAxis,
  YAxis,
} from "recharts";

export function DashboardPage({
  onDrilldown,
  initialPromptVersion = "",
  initialFilters,
  fixedWindow,
}: {
  onDrilldown: (drilldown: DashboardDrilldown) => void;
  initialPromptVersion?: string;
  initialFilters?: Partial<DashboardFilters>;
  fixedWindow?: { startedAfter?: string; startedBefore?: string };
}) {
  const { locale, t } = useI18n();
  const dashboard = useDashboard(
    {
      ...initialFilters,
      ...(initialPromptVersion === ""
        ? {}
        : { promptVersion: initialPromptVersion }),
    },
    fixedWindow,
  );
  const overview = dashboard.overview;
  const summary = overview?.summary;

  return (
    <div className="page dashboard-page">
      <DashboardFiltersBar
        filters={dashboard.filters}
        setFilter={dashboard.setFilter}
      />

      {dashboard.error === null ? null : (
        <ErrorAlert message={dashboard.error} />
      )}

      {summary === undefined ? (
        <div className="detail-loading">{t("dashboard.loading")}</div>
      ) : (
        <>
          <section className="metrics-strip dashboard-kpis">
            <Metric
              icon={<Activity size={16} />}
              label={t("dashboard.traceVolume")}
              value={summary.traceCount.toLocaleString()}
              detail={t("dashboard.finalized", {
                count: summary.finalizedTraceCount.toLocaleString(),
              })}
            />
            <Metric
              icon={<CircleCheck size={16} />}
              label={t("dashboard.successRate")}
              value={formatPercent(summary.successRate)}
              detail={t("dashboard.failedTimeout", {
                failed: summary.statusCounts.failed,
                timeout: summary.statusCounts.timeout,
              })}
            />
            <Metric
              icon={<Gauge size={16} />}
              label={t("dashboard.traceCost")}
              value={formatCost(summary.costMicros)}
              detail={t("dashboard.tokens", {
                input: summary.inputTokens.toLocaleString(),
                output: summary.outputTokens.toLocaleString(),
              })}
            />
            <Metric
              icon={<Clock3 size={16} />}
              label={t("dashboard.p95")}
              value={
                summary.p95LatencyMs === null
                  ? "—"
                  : `~${formatDuration(summary.p95LatencyMs)}`
              }
              detail={t("dashboard.estimatedSealed")}
            />
            <Metric
              icon={<Wrench size={16} />}
              label={t("dashboard.toolErrorRate")}
              value={formatPercent(summary.toolErrorRate)}
              detail={t("dashboard.toolCallRuns")}
            />
            <Metric
              icon={<ThumbsDown size={16} />}
              label={t("dashboard.negativeFeedbackRate")}
              value={formatPercent(summary.negativeFeedbackRate)}
              detail={t("dashboard.negativeFeedbackRuns", {
                count: summary.negativeFeedbackTraceCount,
              })}
            />
            <Metric
              icon={<CircleCheck size={16} />}
              label={t("dashboard.onlineEvaluationPassRate")}
              value={formatPercent(summary.onlineEvaluationPassRate)}
              detail={t("dashboard.evaluationsPassed", {
                passed: summary.passedEvaluationCount,
                total: summary.onlineEvaluationCount,
              })}
            />
            <Metric
              icon={<Star size={16} />}
              label={t("dashboard.averageScore")}
              value={formatScore(summary.averageScore)}
              detail={t("dashboard.onlineJudgeScores")}
            />
          </section>

          <div className="dashboard-panel-grid">
            {overview === null ? null : (
              <DashboardCharts
                overview={overview}
                filters={dashboard.filters}
                onDrilldown={onDrilldown}
              />
            )}

            <BreakdownPanel
              dimension={dashboard.dimension}
              setDimension={dashboard.setDimension}
              filters={dashboard.filters}
              overview={overview}
              items={dashboard.breakdown?.items ?? []}
              onDrilldown={onDrilldown}
            />
          </div>

          <div className="metrics-freshness">
            <span>
              {t("dashboard.dataThrough", {
                time:
                  overview?.scope.dataThrough === null ||
                  overview?.scope.dataThrough === undefined
                    ? t("dashboard.noRollups")
                    : formatTimestamp(overview.scope.dataThrough, locale),
              })}
            </span>
            <span>
              {t("dashboard.generated", {
                time: formatTimestamp(overview?.scope.generatedAt, locale),
              })}
            </span>
            <span>{t("dashboard.percentiles")}</span>
          </div>
        </>
      )}
    </div>
  );
}

function DashboardFiltersBar({
  filters,
  setFilter,
}: {
  filters: DashboardFilters;
  setFilter: <Key extends keyof DashboardFilters>(
    key: Key,
    value: DashboardFilters[Key],
  ) => void;
}) {
  const { t } = useI18n();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const activeFilterCount = [
    filters.appName,
    filters.model,
    filters.taskType,
    filters.promptVersion,
    filters.serviceVersion,
  ].filter((value) => value.trim() !== "").length;

  return (
    <Collapsible
      className="dashboard-filter-shell"
      open={filtersOpen}
      onOpenChange={setFiltersOpen}
    >
      <section className="dashboard-filter-bar">
        <label className="dashboard-filter-field">
          <span>{t("common.time")}</span>
          <SelectControl
            className="dashboard-filter-select"
            value={filters.timeRange}
            onValueChange={(value) =>
              setFilter(
                "timeRange",
                value as DashboardFilters["timeRange"],
              )
            }
            options={[
              { value: "24h", label: t("dashboard.last24") },
              { value: "7d", label: t("dashboard.last7") },
              { value: "30d", label: t("dashboard.last30") },
            ]}
          />
        </label>
        <label className="dashboard-filter-field">
          <span>{t("common.environment")}</span>
          <SelectControl
            className="dashboard-filter-select"
            value={filters.environment}
            onValueChange={(value) => setFilter("environment", value)}
            options={[
              { value: "all", label: t("common.allEnvironments") },
              { value: "prod", label: t("common.production") },
              { value: "staging", label: t("common.staging") },
              { value: "dev", label: t("common.development") },
              { value: "test", label: t("common.test") },
            ]}
          />
        </label>
        <CollapsibleTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className="dashboard-filter-more"
            type="button"
          >
            <SlidersHorizontal size={14} />
            {t("dashboard.filters")}
            {activeFilterCount === 0 ? null : (
              <Badge variant="secondary">{activeFilterCount}</Badge>
            )}
          </Button>
        </CollapsibleTrigger>
      </section>
      <CollapsibleContent className="dashboard-filter-panel">
        <TextField
          label={t("common.application")}
          value={filters.appName}
          onChange={(value) => setFilter("appName", value)}
        />
        <TextField
          label={t("common.model")}
          value={filters.model}
          onChange={(value) => setFilter("model", value)}
        />
        <TextField
          label={t("common.task")}
          value={filters.taskType}
          onChange={(value) => setFilter("taskType", value)}
        />
        <TextField
          label={t("common.prompt")}
          value={filters.promptVersion}
          onChange={(value) => setFilter("promptVersion", value)}
        />
        <TextField
          label={t("common.serviceVersion")}
          value={filters.serviceVersion}
          onChange={(value) => setFilter("serviceVersion", value)}
        />
      </CollapsibleContent>
    </Collapsible>
  );
}

function DashboardCharts({
  overview,
  filters,
  onDrilldown,
}: {
  overview: MetricsOverviewResponse;
  filters: DashboardFilters;
  onDrilldown: (drilldown: DashboardDrilldown) => void;
}) {
  const { locale, t } = useI18n();
  const series = overview.series;
  return (
    <section className="dashboard-chart-grid">
      <Card className="dashboard-chart status-volume">
        <ChartHeading
          title={t("dashboard.traceVolume")}
          detail={t("dashboard.buckets", {
            granularity: granularityLabel(overview.scope.granularity, t),
          })}
        />
        <StatusVolumeChart
          series={series}
          granularity={overview.scope.granularity}
          locale={locale}
          onSelect={(point, status) =>
            onDrilldown(
              drilldownForRange(filters, point.bucketStart, point.bucketEnd, {
                status,
              }),
            )
          }
        />
      </Card>

      <Card className="dashboard-chart">
        <ChartHeading
          title={t("dashboard.cost")}
          detail={t("dashboard.traceProjection")}
        />
        <MetricLineChart
          series={[
            {
              key: "cost",
              label: t("dashboard.cost"),
              color: "var(--dashboard-chart-cost)",
              values: series.map((point) => point.costMicros),
              format: formatCost,
            },
          ]}
          labels={series.map((point) => point.bucketStart)}
          granularity={overview.scope.granularity}
          locale={locale}
          yAxisLabel="USD"
          onSelect={(index) => {
            const point = series[index];
            if (point !== undefined) {
              onDrilldown(
                drilldownForRange(filters, point.bucketStart, point.bucketEnd),
              );
            }
          }}
        />
      </Card>

      <Card className="dashboard-chart">
        <ChartHeading
          title={t("dashboard.latency")}
          detail={t("dashboard.estimatedP50P95")}
        />
        <MetricLineChart
          series={[
            {
              key: "p50",
              label: "P50",
              color: "var(--dashboard-chart-p50)",
              values: series.map((point) => point.p50LatencyMs),
              format: formatDuration,
            },
            {
              key: "p95",
              label: "P95",
              color: "var(--dashboard-chart-p95)",
              values: series.map((point) => point.p95LatencyMs),
              format: formatDuration,
            },
          ]}
          labels={series.map((point) => point.bucketStart)}
          granularity={overview.scope.granularity}
          locale={locale}
          yAxisLabel={t("dashboard.latency")}
          onSelect={(index) => {
            const point = series[index];
            if (point !== undefined) {
              onDrilldown(
                drilldownForRange(filters, point.bucketStart, point.bucketEnd),
              );
            }
          }}
        />
      </Card>

      <Card className="dashboard-chart">
        <ChartHeading
          title={t("dashboard.toolErrorRate")}
          detail={t("dashboard.toolCallRuns")}
        />
        <MetricLineChart
          series={[
            {
              key: "toolErrorRate",
              label: t("dashboard.toolErrors"),
              color: "var(--dashboard-chart-failed)",
              values: series.map((point) => point.toolErrorRate),
              format: formatPercent,
            },
          ]}
          labels={series.map((point) => point.bucketStart)}
          granularity={overview.scope.granularity}
          locale={locale}
          yAxisLabel={t("dashboard.errorRate")}
          maxValue={1}
          onSelect={(index) => {
            const point = series[index];
            if (point !== undefined) {
              onDrilldown(
                drilldownForRange(filters, point.bucketStart, point.bucketEnd, {
                  hasErrors: "true",
                }),
              );
            }
          }}
        />
      </Card>

      <Card className="dashboard-chart">
        <ChartHeading
          title={t("dashboard.negativeFeedbackRate")}
          detail={t("dashboard.negativeFeedbackTrend")}
        />
        <MetricLineChart
          series={[
            {
              key: "negativeFeedback",
              label: t("dashboard.negativeFeedback"),
              color: "var(--dashboard-chart-failed)",
              values: series.map((point) => point.negativeFeedbackRate),
              format: formatPercent,
            },
          ]}
          labels={series.map((point) => point.bucketStart)}
          granularity={overview.scope.granularity}
          locale={locale}
          yAxisLabel={t("dashboard.negativeFeedbackRate")}
          maxValue={1}
          onSelect={(index) => {
            const point = series[index];
            if (point !== undefined) {
              onDrilldown(
                drilldownForRange(filters, point.bucketStart, point.bucketEnd),
              );
            }
          }}
        />
      </Card>

      <Card className="dashboard-chart">
        <ChartHeading
          title={t("dashboard.evaluationQuality")}
          detail={t("dashboard.evaluationQualityHelp")}
        />
        <MetricLineChart
          series={[
            {
              key: "evaluationPassRate",
              label: t("dashboard.onlineEvaluationPassRate"),
              color: "var(--dashboard-chart-success)",
              values: series.map((point) => point.onlineEvaluationPassRate),
              format: formatPercent,
            },
            {
              key: "averageScore",
              label: t("dashboard.averageScore"),
              color: "var(--dashboard-chart-p50)",
              values: series.map((point) => point.averageScore),
              format: formatScore,
            },
          ]}
          labels={series.map((point) => point.bucketStart)}
          granularity={overview.scope.granularity}
          locale={locale}
          yAxisLabel={t("dashboard.evaluationQuality")}
          maxValue={1}
          onSelect={(index) => {
            const point = series[index];
            if (point !== undefined) {
              onDrilldown(
                drilldownForRange(filters, point.bucketStart, point.bucketEnd),
              );
            }
          }}
        />
      </Card>
    </section>
  );
}

function BreakdownPanel({
  dimension,
  setDimension,
  filters,
  overview,
  items,
  onDrilldown,
}: {
  dimension: MetricsDimension;
  setDimension: (dimension: MetricsDimension) => void;
  filters: DashboardFilters;
  overview: MetricsOverviewResponse | null;
  items: Array<{
    value: string;
    traceCount: number;
    costMicros: number;
    p95LatencyMs: number | null;
    toolErrorRate: number | null;
    successRate: number | null;
    negativeFeedbackRate: number | null;
    onlineEvaluationPassRate: number | null;
    averageScore: number | null;
    traceShare: number;
  }>;
  onDrilldown: (drilldown: DashboardDrilldown) => void;
}) {
  const { t } = useI18n();
  return (
    <Card className="dashboard-breakdown">
      <div className="panel-heading">
        <div>
          <strong>{t("dashboard.distribution")}</strong>
          <small>{t("dashboard.topValues")}</small>
        </div>
        <ToggleGroup
          className="breakdown-tabs"
          type="single"
          size="sm"
          variant="outline"
          value={dimension}
          onValueChange={(value) => {
            if (
              value === "app" ||
              value === "model" ||
              value === "taskType" ||
              value === "promptVersion" ||
              value === "serviceVersion"
            ) {
              setDimension(value);
            }
          }}
        >
          {DASHBOARD_DIMENSIONS.map((item) => (
            <ToggleGroupItem
              key={item.dimension}
              value={item.dimension}
            >
              {dimensionLabel(item.dimension, t)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {items.length === 0 ? (
        <p className="empty-copy">{t("dashboard.noRollupData")}</p>
      ) : (
        <div className="breakdown-list">
          {items.map((item) => (
            <Button
              variant="ghost"
              key={item.value}
              type="button"
              onClick={() => {
                if (overview === null) {
                  return;
                }
                onDrilldown(
                  drilldownForRange(
                    filters,
                    overview.scope.startedAfter,
                    overview.scope.startedBefore,
                    dimensionFilter(dimension, item.value),
                  ),
                );
              }}
            >
              <span className="breakdown-label">
                <strong>{item.value}</strong>
                <small>
                  {t("dashboard.qualityDetail", {
                    success: formatPercent(item.successRate),
                    feedback: formatPercent(item.negativeFeedbackRate),
                    evaluation: formatPercent(
                      item.onlineEvaluationPassRate,
                    ),
                    score: formatScore(item.averageScore),
                  })}
                </small>
              </span>
              <span className="breakdown-value">
                <strong>{item.traceCount.toLocaleString()}</strong>
                <small>{formatCost(item.costMicros)}</small>
              </span>
              <span className="breakdown-track">
                <span style={{ width: `${item.traceShare * 100}%` }} />
              </span>
            </Button>
          ))}
        </div>
      )}
    </Card>
  );
}

function StatusVolumeChart({
  series,
  granularity,
  locale,
  onSelect,
}: {
  series: MetricsPoint[];
  granularity: MetricsOverviewResponse["scope"]["granularity"];
  locale: Locale;
  onSelect: (point: MetricsPoint, status?: string) => void;
}) {
  const { t } = useI18n();
  const chartConfig = {
    success: {
      label: t("common.success"),
      color: "var(--dashboard-chart-success)",
    },
    failed: {
      label: t("common.failed"),
      color: "var(--dashboard-chart-failed)",
    },
    other: {
      label: t("common.other"),
      color: "var(--dashboard-chart-other)",
    },
  } satisfies ChartConfig;
  const chartData = series.map((point) => {
    const failed =
      point.statusCounts.failed + point.statusCounts.timeout;
    const success = point.statusCounts.success;
    return {
      bucketStart: point.bucketStart,
      success,
      failed,
      other: Math.max(0, point.traceCount - failed - success),
    };
  });
  const xTicks = sampleIndexes(series.length);
  const selectPoint = (index: number, status?: string) => {
    const point = series[index];
    if (point !== undefined) {
      onSelect(point, status);
    }
  };

  if (series.length === 0) {
    return <div className="chart-empty">{t("dashboard.noData")}</div>;
  }

  return (
    <ChartContainer
      config={chartConfig}
      className="aspect-auto h-[216px] w-full"
    >
      <BarChart
        accessibilityLayer
        data={chartData}
        margin={{ top: 8, right: 4, left: 0, bottom: 0 }}
      >
        <CartesianGrid vertical={false} strokeDasharray="3 5" />
        <XAxis
          dataKey="bucketStart"
          ticks={xTicks
            .map((index) => series[index]?.bucketStart)
            .filter((value): value is string => value !== undefined)}
          tickFormatter={(value) =>
            formatBucketLabel(String(value), granularity, locale)
          }
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          interval={0}
          padding={{ left: 10, right: 10 }}
        />
        <YAxis
          width={42}
          allowDecimals={false}
          tickCount={5}
          tickLine={false}
          axisLine={false}
          tickMargin={4}
        />
        <ChartTooltip
          cursor={{ fill: "var(--surface-hover)" }}
          content={
            <ChartTooltipContent
              indicator="dot"
              labelFormatter={(value) =>
                formatTimestamp(String(value), locale)
              }
            />
          }
        />
        <ChartLegend
          content={
            <ChartLegendContent className="pt-1 text-caption" />
          }
        />
        <Bar
          dataKey="success"
          stackId="status"
          fill="var(--color-success)"
          maxBarSize={24}
          radius={[2, 2, 0, 0]}
          onClick={(_entry, index) => selectPoint(index, "success")}
        />
        <Bar
          dataKey="failed"
          stackId="status"
          fill="var(--color-failed)"
          maxBarSize={24}
          radius={[2, 2, 0, 0]}
          onClick={(_entry, index) => selectPoint(index, "failed")}
        />
        <Bar
          dataKey="other"
          stackId="status"
          fill="var(--color-other)"
          maxBarSize={24}
          radius={[2, 2, 0, 0]}
          onClick={(_entry, index) => selectPoint(index)}
        />
      </BarChart>
    </ChartContainer>
  );
}

function MetricLineChart({
  series,
  labels,
  granularity,
  locale,
  yAxisLabel,
  maxValue,
  onSelect,
}: {
  series: Array<{
    key: string;
    label: string;
    color: string;
    values: Array<number | null>;
    format: (value: number) => string;
  }>;
  labels: string[];
  granularity: MetricsOverviewResponse["scope"]["granularity"];
  locale: Locale;
  yAxisLabel: string;
  maxValue?: number;
  onSelect: (index: number) => void;
}) {
  const { t } = useI18n();
  const values = series.flatMap((item) =>
    item.values.filter((value): value is number => value !== null),
  );
  const count = Math.max(1, labels.length || series[0]?.values.length || 1);
  const xTicks = sampleIndexes(count);
  const formatter = series[0]?.format ?? ((value) => String(value));
  const active = values.length > 0;
  const chartConfig: ChartConfig = Object.fromEntries(
    series.map((item) => [
      item.key,
      { label: item.label, color: item.color },
    ]),
  );
  const chartData = labels.map((bucketStart, index) => ({
    bucketStart,
    ...Object.fromEntries(
      series.map((item) => [item.key, item.values[index] ?? null]),
    ),
  }));

  if (!active) {
    return <div className="chart-empty">{t("dashboard.noData")}</div>;
  }

  return (
    <ChartContainer
      config={chartConfig}
      className="aspect-auto h-[220px] w-full"
      aria-label={`${yAxisLabel} · ${t("common.time")}`}
    >
      <LineChart
        accessibilityLayer
        data={chartData}
        margin={{ top: 10, right: 6, left: 0, bottom: 0 }}
        onClick={(state) => {
          const activeIndex =
            state.activeTooltipIndex ?? state.activeIndex;
          const index =
            activeIndex === null || activeIndex === undefined
              ? Number.NaN
              : typeof activeIndex === "number"
              ? activeIndex
              : Number(activeIndex);
          if (
            Number.isInteger(index) &&
            chartData[index] !== undefined
          ) {
            onSelect(index);
          }
        }}
      >
        <CartesianGrid vertical={false} strokeDasharray="3 5" />
        <XAxis
          dataKey="bucketStart"
          ticks={xTicks
            .map((index) => labels[index])
            .filter((value): value is string => value !== undefined)}
          tickFormatter={(value) =>
            formatBucketLabel(String(value), granularity, locale)
          }
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          interval={0}
          padding={{ left: 10, right: 10 }}
        />
        <YAxis
          width={64}
          domain={
            maxValue === undefined ? [0, "auto"] : [0, maxValue]
          }
          tickFormatter={(value) => formatter(Number(value))}
          tickLine={false}
          axisLine={false}
          tickMargin={4}
        />
        <ChartTooltip
          cursor={{
            stroke: "var(--border-strong)",
            strokeDasharray: "3 3",
          }}
          content={
            <ChartTooltipContent
              indicator="line"
              labelFormatter={(value) =>
                formatTimestamp(String(value), locale)
              }
              formatter={(value, name) => {
                const item = series.find(
                  (candidate) => candidate.key === String(name),
                );
                const numericValue =
                  typeof value === "number" ? value : Number(value);
                return (
                  <TooltipValue
                    color={item?.color ?? "var(--text-muted)"}
                    label={item?.label ?? String(name)}
                    value={
                      item === undefined || !Number.isFinite(numericValue)
                        ? "—"
                        : item.format(numericValue)
                    }
                  />
                );
              }}
            />
          }
        />
        {series.map((item) => (
          <Line
            key={item.key}
            dataKey={item.key}
            type="monotone"
            stroke={`var(--color-${item.key})`}
            strokeWidth={2.5}
            dot={false}
            activeDot={{
              r: 4,
              stroke: "var(--surface)",
              strokeWidth: 1.5,
            }}
            connectNulls
          />
        ))}
        {series.length === 1 ? null : (
          <ChartLegend
            content={
              <ChartLegendContent className="pt-1 text-caption" />
            }
          />
        )}
      </LineChart>
    </ChartContainer>
  );
}

function TooltipValue({
  color,
  label,
  value,
}: {
  color: string;
  label: string;
  value: string;
}) {
  return (
    <span className="chart-tooltip-value">
      <i style={{ background: color }} />
      <em>{label}</em>
      <b>{value}</b>
    </span>
  );
}

function ChartHeading({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="chart-heading">
      <strong>{title}</strong>
      <small>{detail}</small>
    </div>
  );
}

function drilldownForRange(
  filters: DashboardFilters,
  startedAfter: string,
  startedBefore: string,
  overrides: Partial<DashboardDrilldown> = {},
): DashboardDrilldown {
  return {
    startedAfter,
    startedBefore,
    ...(filters.environment === "all"
      ? {}
      : { environment: filters.environment }),
    ...optionalText("appName", filters.appName),
    ...optionalText("taskType", filters.taskType),
    ...optionalText("model", filters.model),
    ...optionalText("promptVersion", filters.promptVersion),
    ...optionalText("serviceVersion", filters.serviceVersion),
    ...overrides,
  };
}

function dimensionFilter(
  dimension: MetricsDimension,
  value: string,
): Partial<DashboardDrilldown> {
  switch (dimension) {
    case "app":
      return { appName: value };
    case "model":
      return { model: value };
    case "taskType":
      return { taskType: value };
    case "promptVersion":
      return { promptVersion: value };
    case "serviceVersion":
      return { serviceVersion: value };
  }
}

function optionalText<Key extends string>(
  key: Key,
  value: string,
): Partial<Record<Key, string>> {
  const normalized = value.trim();
  return normalized === "" ? {} : ({ [key]: normalized } as Record<Key, string>);
}

function formatPercent(value: number | null): string {
  return value === null ? "—" : `${Math.round(value * 1000) / 10}%`;
}

function formatScore(value: number | null): string {
  return value === null ? "—" : value.toFixed(2);
}

function formatTimestamp(
  value: string | undefined,
  locale: Locale,
): string {
  if (value === undefined) {
    return "—";
  }
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Shanghai",
  }).format(new Date(value));
}

function formatBucketLabel(
  value: string,
  granularity: MetricsOverviewResponse["scope"]["granularity"],
  locale: Locale,
): string {
  return new Intl.DateTimeFormat(locale, {
    ...(granularity === "day"
      ? { month: "short", day: "2-digit" }
      : { hour: "2-digit", minute: "2-digit", hour12: false }),
    timeZone: "Asia/Shanghai",
  }).format(new Date(value));
}

function granularityLabel(
  granularity: MetricsOverviewResponse["scope"]["granularity"],
  t: ReturnType<typeof useI18n>["t"],
): string {
  switch (granularity) {
    case "day":
      return t("dashboard.daily");
    case "hour":
      return t("dashboard.hourly");
    default:
      return t("dashboard.minutely");
  }
}

function dimensionLabel(
  dimension: MetricsDimension,
  t: ReturnType<typeof useI18n>["t"],
): string {
  const key: TranslationKey =
    dimension === "app"
      ? "dimension.application"
      : dimension === "model"
        ? "dimension.model"
        : dimension === "taskType"
          ? "dimension.task"
          : dimension === "promptVersion"
            ? "dimension.prompt"
            : "dimension.service";
  return t(key);
}

function sampleIndexes(length: number): number[] {
  if (length <= 1) {
    return [0];
  }
  if (length === 2) {
    return [0, 1];
  }
  if (length === 3) {
    return [0, 1, 2];
  }
  return [
    0,
    Math.round((length - 1) / 3),
    Math.round(((length - 1) * 2) / 3),
    length - 1,
  ].filter((value, index, values) => values.indexOf(value) === index);
}
