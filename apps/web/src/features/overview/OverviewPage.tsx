import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BellRing,
  CheckCircle2,
  CircleAlert,
  CircleX,
  Clock3,
  Coins,
  FlaskConical,
  Gauge,
  Inbox,
  LockKeyhole,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  ThumbsDown,
} from "lucide-react";
import { useState } from "react";

import type {
  AlertEvent,
  AlertRule,
  CandidateReason,
  ExperimentSummary,
  IssueListResponse,
  MetricsEvaluatorQuality,
  TraceCandidate,
  TraceCandidateListResponse,
} from "@runprism/contracts";

import { useI18n, type TranslationKey } from "../../i18n.js";
import {
  DEFAULT_RUN_SCOPE,
  type FrozenTimeWindow,
  type RunScope,
} from "../../shared/console-url.js";
import type { CandidateFilter, CandidateScope } from "../candidates/CandidatesPage.js";
import type { DashboardDrilldown } from "../metrics/model.js";
import {
  formatCost,
  formatDuration,
  formatTime,
} from "../traces/TracePrimitives.js";
import { useOverview } from "./useOverview.js";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ErrorAlert } from "@/components/ui/error-alert";
import { SelectControl, TextField } from "@/components/ui/field";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export interface OverviewPageProps {
  projectId: string;
  canViewContent: boolean;
  scope: RunScope;
  onScopeChange: (nextScope: RunScope) => void;
  onOpenTrace: (traceId: string) => void;
  onOpenTraces: (drilldown: DashboardDrilldown) => void;
  onOpenDashboard: (scope: RunScope, window: FrozenTimeWindow) => void;
  onOpenIssue: (issueId: string) => void;
  onOpenIssues: () => void;
  onOpenCandidates: (filter: CandidateFilter, scope: CandidateScope) => void;
  onOpenOperations: () => void;
  onOpenEvaluators: () => void;
  onOpenExperiments: () => void;
  onOpenReport: (reportId: string) => void;
  onOpenReports: () => void;
  onOpenDatasets: () => void;
  onOpenSettings: () => void;
}

interface AttentionItem {
  id: string;
  kind: "alert" | "issue" | CandidateReason;
  severity: "critical" | "warning" | "info";
  badgeLabel: string;
  title: string;
  detail: string;
  countLabel: string;
  sampleTraceId: string | null;
  onOpenList: () => void;
  listActionLabel: string;
}

export function OverviewPage({
  projectId,
  canViewContent,
  scope,
  onScopeChange,
  onOpenTrace,
  onOpenTraces,
  onOpenDashboard,
  onOpenIssue,
  onOpenIssues,
  onOpenCandidates,
  onOpenOperations,
  onOpenEvaluators,
  onOpenExperiments,
  onOpenReport,
  onOpenReports,
  onOpenDatasets,
  onOpenSettings,
}: OverviewPageProps) {
  const { t } = useI18n();
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(
    scope.appName.trim() !== "" || scope.serviceVersion.trim() !== "",
  );
  const overview = useOverview(projectId, scope);
  const frozen = overview.window;

  const hasFilters =
    scope.environment !== "all" ||
    scope.appName.trim() !== "" ||
    scope.serviceVersion.trim() !== "";

  const currentSummary = overview.metrics.data?.summary ?? null;
  const previousSummary = overview.previousMetrics.data?.summary ?? null;
  const usageMissingCalls = overview.metrics.data?.usageMissingCallCount ?? 0;
  const unpricedCalls = overview.metrics.data?.unpricedLlmCallCount ?? 0;
  const evaluatorQuality: MetricsEvaluatorQuality[] =
    overview.metrics.data?.evaluatorQuality ?? [];
  const dataThrough = overview.metrics.data?.scope.dataThrough ?? null;

  const latestExperiment: ExperimentSummary | null =
    overview.experiments.data?.[0] ?? null;
  const latestReport = overview.reports.data?.items[0] ?? null;

  const candidateScope: CandidateScope = {
    startedAfter: frozen.startedAfter,
    startedBefore: frozen.startedBefore,
    ...(scope.environment !== "all" ? { environment: scope.environment } : {}),
    ...(scope.appName.trim() !== "" ? { appName: scope.appName.trim() } : {}),
    ...(scope.serviceVersion.trim() !== ""
      ? { serviceVersion: scope.serviceVersion.trim() }
      : {}),
  };

  const baseDrilldown: DashboardDrilldown = {
    startedAfter: frozen.startedAfter,
    startedBefore: frozen.startedBefore,
    ...(scope.environment !== "all" ? { environment: scope.environment } : {}),
    ...(scope.appName.trim() !== "" ? { appName: scope.appName.trim() } : {}),
    ...(scope.serviceVersion.trim() !== ""
      ? { serviceVersion: scope.serviceVersion.trim() }
      : {}),
  };

  const dataLagging = isDataLagging(dataThrough, frozen.startedBefore);

  const firingAlerts = filterFiringAlerts(
    overview.alerts.data?.events ?? [],
    overview.alerts.data?.rules ?? [],
    scope,
  );
  const attentionItems = buildAttentionItems({
    firingAlerts,
    issues: overview.issues.data,
    candidates: overview.candidates.data,
    t,
    onOpenOperations,
    onOpenIssue,
    onOpenIssues,
    onOpenCandidates: (filter) => onOpenCandidates(filter, candidateScope),
    onOpenTraces: (extra) => onOpenTraces({ ...baseDrilldown, ...extra }),
  });

  const metricsLoaded = !overview.metrics.loading && overview.metrics.error === null;
  const currentEmpty = metricsLoaded && (currentSummary?.traceCount ?? 0) === 0;
  const previousEmpty =
    !overview.previousMetrics.loading &&
    (previousSummary?.traceCount ?? 0) === 0;
  const noProjectDataYet =
    currentEmpty &&
    !hasFilters &&
    previousEmpty &&
    !overview.experiments.loading &&
    (overview.experiments.data?.length ?? 0) === 0 &&
    firingAlerts.length === 0;

  const updateScope = (patch: Partial<RunScope>) => {
    onScopeChange({
      ...scope,
      ...patch,
      ...(patch.timeRange !== undefined && patch.timeRange !== "custom"
        ? { startedAfter: undefined, startedBefore: undefined }
        : {}),
    });
  };

  const rangeLabel =
    scope.timeRange === "7d"
      ? t("dashboard.last7")
      : scope.timeRange === "30d"
        ? t("dashboard.last30")
        : scope.timeRange === "custom"
          ? t("overview.customWindow")
          : t("dashboard.last24");

  return (
    <div className="page overview-page">
      <div className="overview-toolbar-shell">
        <Collapsible open={moreFiltersOpen} onOpenChange={setMoreFiltersOpen}>
          <div className="overview-filter-bar">
            <ToggleGroup
              type="single"
              size="sm"
              variant="outline"
              value={scope.timeRange === "custom" ? "" : scope.timeRange}
              onValueChange={(value) => {
                if (value === "24h" || value === "7d" || value === "30d") {
                  updateScope({ timeRange: value });
                }
              }}
            >
              <ToggleGroupItem value="24h">24h</ToggleGroupItem>
              <ToggleGroupItem value="7d">7d</ToggleGroupItem>
              <ToggleGroupItem value="30d">30d</ToggleGroupItem>
            </ToggleGroup>

            <SelectControl
              className="dashboard-filter-select"
              value={scope.environment}
              onValueChange={(value) => updateScope({ environment: value })}
              ariaLabel={t("common.environment")}
              options={[
                { value: "all", label: t("common.allEnvironments") },
                { value: "prod", label: t("common.production") },
                { value: "staging", label: t("common.staging") },
                { value: "dev", label: t("common.development") },
                { value: "test", label: t("common.test") },
              ]}
            />

            <CollapsibleTrigger asChild>
              <Button variant="outline" size="sm" type="button">
                <SlidersHorizontal size={14} />
                <span>{t("overview.moreFilters")}</span>
                {scope.appName.trim() !== "" ||
                scope.serviceVersion.trim() !== "" ? (
                  <Badge variant="secondary" className="ml-1 px-1.5 py-0 text-xs">
                    {[scope.appName, scope.serviceVersion].filter(
                      (v) => v.trim() !== "",
                    ).length}
                  </Badge>
                ) : null}
              </Button>
            </CollapsibleTrigger>

            {hasFilters || scope.timeRange === "custom" ? (
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onClick={() => onScopeChange({ ...DEFAULT_RUN_SCOPE })}
              >
                <RotateCcw size={14} />
                <span>{t("overview.resetFilters")}</span>
              </Button>
            ) : null}

            <Button
              variant="outline"
              size="sm"
              type="button"
              className="ml-auto"
              onClick={overview.refresh}
              disabled={overview.anyLoading}
            >
              <RefreshCw size={14} />
              <span>{t("common.refresh")}</span>
            </Button>
          </div>

          <CollapsibleContent className="overview-more-filters">
            <TextField
              label={t("common.application")}
              value={scope.appName}
              onChange={(value) => updateScope({ appName: value })}
              placeholder="customer-support"
            />
            <TextField
              label={t("common.serviceVersion")}
              value={scope.serviceVersion}
              onChange={(value) => updateScope({ serviceVersion: value })}
              placeholder="1.4.0"
            />
          </CollapsibleContent>
        </Collapsible>

        <div className="overview-context-strip">
          <Badge variant="outline" className="gap-1 font-normal">
            <Activity size={12} />
            <span>{environmentLabel(scope.environment, t)}</span>
          </Badge>
          <span className="font-mono text-xs text-muted-foreground">
            {t("overview.windowLabel", {
              start: formatWindowTimestamp(frozen.startedAfter),
              end: formatWindowTimestamp(frozen.startedBefore),
            })}
          </span>
          <span className="text-xs text-muted-foreground">
            · {t("overview.compareWindow", { range: rangeLabel })}
          </span>
          <span className="text-xs text-muted-foreground">
            ·{" "}
            {dataThrough === null
              ? t("overview.noRollups")
              : t("overview.dataThrough", {
                  time: formatWindowTimestamp(dataThrough),
                })}
          </span>
          {dataLagging ? (
            <Badge variant="secondary" className="gap-1 text-xs">
              <Clock3 size={12} />
              <span>{t("overview.dataLagWarning")}</span>
            </Badge>
          ) : null}
          {!canViewContent ? (
            <Badge variant="outline" className="gap-1 text-xs">
              <LockKeyhole size={12} />
              <span>{t("overview.contentRestricted")}</span>
            </Badge>
          ) : null}
        </div>
      </div>

      {noProjectDataYet ? (
        <Card className="overview-onboarding-card">
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Sparkles size={20} />
              </EmptyMedia>
              <EmptyTitle>{t("overview.emptyNoDataTitle")}</EmptyTitle>
              <EmptyDescription>{t("overview.emptyNoDataBody")}</EmptyDescription>
            </EmptyHeader>
            <ol className="overview-onboarding-steps">
              <li>{t("overview.emptyStep1")}</li>
              <li>{t("overview.emptyStep2")}</li>
              <li>{t("overview.emptyStep3")}</li>
            </ol>
            <div className="overview-onboarding-actions">
              <Button type="button" size="sm" onClick={onOpenSettings}>
                <Settings2 size={14} />
                <span>{t("overview.emptyOpenSettings")}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onOpenEvaluators}
              >
                <span>{t("overview.qualityCreateAction")}</span>
              </Button>
            </div>
          </Empty>
        </Card>
      ) : (
        <>
          {currentEmpty && hasFilters ? (
            <Card className="p-0">
              <div className="overview-empty-banner">
                <div>
                  <strong>{t("overview.emptyFilteredTitle")}</strong>
                  <p>{t("overview.emptyFilteredBody")}</p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onScopeChange({ ...DEFAULT_RUN_SCOPE })}
                >
                  <RotateCcw size={14} />
                  <span>{t("overview.resetFilters")}</span>
                </Button>
              </div>
            </Card>
          ) : currentEmpty && !hasFilters ? (
            <Card className="p-0">
              <div className="overview-empty-banner">
                <div>
                  <strong>
                    {t("overview.emptyWindowTitle", { range: rangeLabel })}
                  </strong>
                  <p>{t("overview.emptyWindowBody")}</p>
                </div>
                <div className="flex shrink-0 gap-2">
                  {scope.timeRange !== "7d" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => updateScope({ timeRange: "7d" })}
                    >
                      {t("overview.switchTo7d")}
                    </Button>
                  ) : null}
                  {scope.timeRange !== "30d" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => updateScope({ timeRange: "30d" })}
                    >
                      {t("overview.switchTo30d")}
                    </Button>
                  ) : null}
                </div>
              </div>
            </Card>
          ) : null}

          {/* Section 1: Needs attention */}
          <section className="overview-section" aria-labelledby="overview-attention">
            <div className="overview-section-header">
              <div>
                <h2 id="overview-attention">{t("overview.attentionTitle")}</h2>
                <p>{t("overview.attentionDesc")}</p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onOpenCandidates("active", candidateScope)}
              >
                <span>{t("overview.attentionViewAll")}</span>
                <ArrowRight size={14} />
              </Button>
            </div>

            {overview.alerts.error !== null ? (
              <ErrorAlert message={overview.alerts.error} />
            ) : null}
            {overview.candidates.error !== null ? (
              <ErrorAlert message={overview.candidates.error} />
            ) : null}

            {overview.candidates.loading && overview.alerts.loading ? (
              <Card className="overview-loading-card">
                {t("overview.attentionLoading")}
              </Card>
            ) : attentionItems.length === 0 ? (
              <Card className="p-0">
                <div className="overview-healthy-card">
                  <CheckCircle2 size={18} className="overview-icon-ok" />
                  <div>
                    <strong>{t("overview.attentionHealthyTitle")}</strong>
                    <p>
                      {t("overview.attentionHealthyBody", {
                        count: (currentSummary?.traceCount ?? 0).toLocaleString(),
                      })}
                    </p>
                  </div>
                </div>
              </Card>
            ) : (
              <div className="overview-attention-grid">
                {attentionItems.map((item) => (
                  <Card
                    key={item.id}
                    className={`overview-attention-card is-${item.severity}`}
                  >
                    <div className="overview-attention-top">
                      <Badge
                        variant={
                          item.severity === "critical"
                            ? "destructive"
                            : "secondary"
                        }
                        className="gap-1"
                      >
                        <AttentionIcon kind={item.kind} />
                        <span>{item.badgeLabel}</span>
                      </Badge>
                      <span className="font-mono text-xs font-medium">
                        {item.countLabel}
                      </span>
                    </div>
                    <strong className="overview-attention-title">
                      {item.title}
                    </strong>
                    <p className="overview-attention-detail">{item.detail}</p>
                    <div className="overview-attention-actions">
                      {item.sampleTraceId !== null ? (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => onOpenTrace(item.sampleTraceId!)}
                        >
                          <span>{t("overview.inspectTrace")}</span>
                          <ArrowRight size={13} />
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={item.onOpenList}
                      >
                        <span>{item.listActionLabel}</span>
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </section>

          {/* Section 2: Runtime performance */}
          <section className="overview-section" aria-labelledby="overview-runtime">
            <div className="overview-section-header">
              <div>
                <h2 id="overview-runtime">{t("overview.runtimeTitle")}</h2>
                <p>{t("overview.runtimeDesc")}</p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onOpenDashboard(scope, frozen)}
              >
                <span>{t("nav.dashboards")}</span>
                <ArrowRight size={14} />
              </Button>
            </div>

            {overview.metrics.error !== null ? (
              <ErrorAlert message={overview.metrics.error} />
            ) : overview.metrics.loading && currentSummary === null ? (
              <Card className="overview-loading-card">
                {t("overview.runtimeLoading")}
              </Card>
            ) : currentSummary === null ? null : (
              <div className="overview-kpi-grid">
                <button
                  type="button"
                  className="overview-kpi-card"
                  onClick={() => onOpenTraces(baseDrilldown)}
                >
                  <div className="overview-kpi-head">
                    <span>{t("dashboard.traceVolume")}</span>
                    <Activity size={15} />
                  </div>
                  <strong className="font-mono">
                    {currentSummary.traceCount.toLocaleString()}
                  </strong>
                  <small>
                    {formatCountDelta(
                      currentSummary.traceCount,
                      previousSummary?.traceCount ?? null,
                      t,
                    )}
                  </small>
                  <span className="overview-kpi-sub">
                    {t("dashboard.finalized", {
                      count: currentSummary.finalizedTraceCount.toLocaleString(),
                    })}
                  </span>
                </button>

                <button
                  type="button"
                  className="overview-kpi-card"
                  onClick={() =>
                    onOpenTraces({ ...baseDrilldown, status: "failed" })
                  }
                >
                  <div className="overview-kpi-head">
                    <span>{t("overview.failureRate")}</span>
                    <CircleX size={15} />
                  </div>
                  <strong className="font-mono">
                    {formatPercent(currentSummary.failureRate)}
                  </strong>
                  <small>
                    {formatRateDelta(
                      currentSummary.failureRate,
                      previousSummary?.failureRate ?? null,
                      t,
                    )}
                  </small>
                  <span className="overview-kpi-sub">
                    {t("dashboard.failedTimeout", {
                      failed: currentSummary.statusCounts.failed,
                      timeout: currentSummary.statusCounts.timeout,
                    })}
                  </span>
                </button>

                <button
                  type="button"
                  className="overview-kpi-card"
                  onClick={() => onOpenDashboard(scope, frozen)}
                >
                  <div className="overview-kpi-head">
                    <span>{t("dashboard.p95")}</span>
                    <Clock3 size={15} />
                  </div>
                  <strong className="font-mono">
                    {currentSummary.p95LatencyMs === null
                      ? "—"
                      : `~${formatDuration(currentSummary.p95LatencyMs)}`}
                  </strong>
                  <small>
                    {formatLatencyDelta(
                      currentSummary.p95LatencyMs,
                      previousSummary?.p95LatencyMs ?? null,
                      t,
                    )}
                  </small>
                  <span className="overview-kpi-sub">
                    {t("dashboard.estimatedSealed")}
                  </span>
                </button>

                <button
                  type="button"
                  className="overview-kpi-card"
                  onClick={() => onOpenDashboard(scope, frozen)}
                >
                  <div className="overview-kpi-head">
                    <span>{t("overview.knownCost")}</span>
                    <Coins size={15} />
                  </div>
                  <strong className="font-mono">
                    {unpricedCalls > 0 && currentSummary.costMicros === 0
                      ? t("overview.costUnknown")
                      : formatCost(currentSummary.costMicros)}
                  </strong>
                  <small>
                    {unpricedCalls > 0
                      ? `${t("overview.unpricedCalls", { count: unpricedCalls })}${usageMissingCalls > 0 ? ` · ${usageMissingCalls} 次调用缺失 usage，汇总仅含已知用量` : ""}`
                      : formatCountDelta(
                          currentSummary.costMicros,
                          previousSummary?.costMicros ?? null,
                          t,
                        )}
                  </small>
                  <span className="overview-kpi-sub">
                    {t("dashboard.tokens", {
                      input: currentSummary.inputTokens.toLocaleString(),
                      output: currentSummary.outputTokens.toLocaleString(),
                    })}
                  </span>
                </button>
              </div>
            )}
          </section>

          {/* Bottom 2-column grid: Online quality + Latest verification */}
          <div className="overview-lower-grid">
            {/* Section 3: Online quality */}
            <section
              className="overview-section"
              aria-labelledby="overview-quality"
            >
              <div className="overview-section-header">
                <div>
                  <h2 id="overview-quality">{t("overview.qualityTitle")}</h2>
                  <p>{t("overview.qualityDesc")}</p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onOpenEvaluators}
                >
                  <span>{t("nav.evaluators")}</span>
                  <ArrowRight size={14} />
                </Button>
              </div>

              <Card className="overview-panel-card">
                {overview.metrics.error !== null ? (
                  <ErrorAlert message={overview.metrics.error} />
                ) : evaluatorQuality.length === 0 ? (
                  <div className="overview-panel-empty">
                    <Gauge size={18} />
                    <div>
                      <strong>{t("overview.qualityEmptyTitle")}</strong>
                      <p>{t("overview.qualityEmptyBody")}</p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={onOpenEvaluators}
                    >
                      {t("overview.qualityCreateAction")}
                    </Button>
                  </div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("overview.qualityEvaluator")}</TableHead>
                        <TableHead>{t("overview.qualityPass")}</TableHead>
                        <TableHead>{t("overview.qualityCoverage")}</TableHead>
                        <TableHead>{t("overview.qualityUnscorable")}</TableHead>
                        <TableHead />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {evaluatorQuality.map((item) => (
                        <TableRow key={item.evaluatorVersionId}>
                          <TableCell>
                            <div className="flex items-center gap-1.5">
                              <span className="font-medium">
                                {item.evaluatorName}
                              </span>
                              <Badge
                                variant="outline"
                                className="font-mono text-xs"
                              >
                                v{item.evaluatorVersion}
                              </Badge>
                            </div>
                          </TableCell>
                          <TableCell className="font-mono text-xs">
                            {item.passedCount} / {item.scoredCount} (
                            {formatPercent(item.passRate)})
                          </TableCell>
                          <TableCell className="font-mono text-xs">
                            {formatPercent(item.sampleCoverage)} (
                            {item.evaluatedTraceCount})
                          </TableCell>
                          <TableCell>
                            {item.unscorableCount > 0 ? (
                              <Badge variant="secondary" className="gap-1 font-mono text-xs">
                                <AlertTriangle size={11} />
                                <span>{item.unscorableCount}</span>
                              </Badge>
                            ) : (
                              <span className="font-mono text-xs text-muted-foreground">
                                0
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-1">
                              {item.failedCount > 0 ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() =>
                                    onOpenCandidates(
                                      "evaluation_failed",
                                      candidateScope,
                                    )
                                  }
                                >
                                  {t("overview.qualityInspectFailed")}
                                </Button>
                              ) : null}
                              {item.unscorableCount > 0 ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() =>
                                    onOpenCandidates(
                                      "evaluation_blocked",
                                      candidateScope,
                                    )
                                  }
                                >
                                  {t("overview.qualityInspectBlocked")}
                                </Button>
                              ) : null}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </Card>
            </section>

            {/* Section 4: Latest verification */}
            <section
              className="overview-section"
              aria-labelledby="overview-verification"
            >
              <div className="overview-section-header">
                <div>
                  <h2 id="overview-verification">
                    {t("overview.verificationTitle")}
                  </h2>
                  <p>{t("overview.verificationDesc")}</p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={latestReport !== null ? onOpenReports : onOpenExperiments}
                >
                  <span>
                    {latestReport !== null
                      ? t("reports.viewAllReports")
                      : t("overview.verificationOpenAction")}
                  </span>
                  <ArrowRight size={14} />
                </Button>
              </div>

              <Card className="overview-panel-card">
                {latestReport !== null ? (
                  <div className="overview-verification-card">
                    <div className="overview-verification-top">
                      <strong>{latestReport.title}</strong>
                      <Badge
                        variant={
                          latestReport.verdict === "blocked"
                            ? "destructive"
                            : "secondary"
                        }
                      >
                        {latestReport.verdict === "passed"
                          ? "Passed"
                          : latestReport.verdict === "blocked"
                            ? "Blocked"
                            : "Needs review"}
                      </Badge>
                    </div>
                    <div className="overview-verification-meta">
                      <div>
                        <span>{t("overview.verificationDataset")}</span>
                        <strong>
                          {latestReport.datasetName ?? "—"}
                          {latestReport.datasetRevision !== null
                            ? ` · r${latestReport.datasetRevision}`
                            : ""}
                        </strong>
                      </div>
                      <div>
                        <span>{t("reports.coverageShort")}</span>
                        <strong>
                          {latestReport.effectiveCoverage === null
                            ? "—"
                            : `${(latestReport.effectiveCoverage * 100).toFixed(1)}%`}
                        </strong>
                      </div>
                      <div>
                        <span>{t("overview.verificationTime")}</span>
                        <strong>{formatWindowTimestamp(latestReport.createdAt)}</strong>
                      </div>
                    </div>
                    <div className="overview-verification-footer">
                      <span className="overview-verification-counts">
                        {t("reports.summaryCounts", {
                          regressedCases: latestReport.regressedCaseCount,
                          regressedPairs: latestReport.regressedPairCount,
                          missingPairs: latestReport.missingPairCount,
                        })}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => onOpenReport(latestReport.reportId)}
                      >
                        <span>{t("reports.openReport")}</span>
                        <ArrowRight size={14} />
                      </Button>
                    </div>
                  </div>
                ) : overview.experiments.error !== null ? (
                  <ErrorAlert message={overview.experiments.error} />
                ) : overview.experiments.loading && latestExperiment === null ? (
                  <div className="overview-loading-inline">
                    {t("overview.verificationLoading")}
                  </div>
                ) : latestExperiment === null ? (
                  <div className="overview-panel-empty">
                    <FlaskConical size={18} />
                    <div>
                      <strong>{t("overview.verificationEmptyTitle")}</strong>
                      <p>{t("overview.verificationEmptyBody")}</p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={onOpenDatasets}
                    >
                      {t("overview.verificationOpenDatasets")}
                    </Button>
                  </div>
                ) : (
                  <div className="overview-verification-card">
                    <div className="overview-verification-top">
                      <strong>{latestExperiment.name}</strong>
                      <ExperimentStatusBadge status={latestExperiment.status} />
                    </div>
                    <dl className="overview-verification-meta">
                      <div>
                        <dt>{t("overview.verificationDataset")}</dt>
                        <dd
                          className="font-mono"
                          title={`${latestExperiment.datasetName} · r${latestExperiment.datasetRevision}`}
                        >
                          {latestExperiment.datasetName} · r
                          {latestExperiment.datasetRevision}
                        </dd>
                      </div>
                      <div>
                        <dt>{t("overview.verificationVersion")}</dt>
                        <dd
                          className="font-mono"
                          title={
                            latestExperiment.serviceVersion ??
                            latestExperiment.promptVersion ??
                            undefined
                          }
                        >
                          {formatVersionLabel(
                            latestExperiment.serviceVersion ??
                              latestExperiment.promptVersion,
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt>{t("common.time")}</dt>
                        <dd className="font-mono">
                          {formatWindowTimestamp(
                            latestExperiment.completedAt ??
                              latestExperiment.createdAt,
                          )}
                        </dd>
                      </div>
                    </dl>
                    <div className="overview-verification-footer">
                      <span className="font-mono text-xs text-muted-foreground">
                        {t("overview.verificationCases", {
                          passed: latestExperiment.passedCases,
                          failed: latestExperiment.failedCases,
                          total: latestExperiment.totalCases,
                        })}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={onOpenExperiments}
                      >
                        <span>{t("overview.verificationOpenAction")}</span>
                        <ArrowRight size={13} />
                      </Button>
                    </div>
                  </div>
                )}
              </Card>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

function AttentionIcon({ kind }: { kind: AttentionItem["kind"] }) {
  switch (kind) {
    case "alert":
      return <BellRing size={12} />;
    case "issue":
      return <CircleAlert size={12} />;
    case "runtime_failure":
      return <CircleX size={12} />;
    case "negative_feedback":
      return <ThumbsDown size={12} />;
    case "evaluation_failed":
      return <ShieldAlert size={12} />;
    case "evaluation_blocked":
      return <AlertTriangle size={12} />;
    case "review_open":
      return <Inbox size={12} />;
  }
}

function ExperimentStatusBadge({
  status,
}: {
  status: ExperimentSummary["status"];
}) {
  if (status === "completed") {
    return (
      <Badge variant="secondary" className="gap-1">
        <CheckCircle2 size={12} />
        <span>completed</span>
      </Badge>
    );
  }
  if (status === "failed") {
    return (
      <Badge variant="destructive" className="gap-1">
        <CircleX size={12} />
        <span>failed</span>
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="gap-1">
      <CircleAlert size={12} />
      <span>{status}</span>
    </Badge>
  );
}

function filterFiringAlerts(
  events: AlertEvent[],
  rules: AlertRule[],
  scope: RunScope,
): AlertEvent[] {
  const ruleById = new Map(rules.map((rule) => [rule.ruleId, rule]));
  return events
    .filter((event) => event.state === "firing")
    .filter((event) => {
      const rule = ruleById.get(event.ruleId);
      if (rule === undefined) {
        return true;
      }
      if (
        scope.environment !== "all" &&
        rule.environment !== null &&
        rule.environment !== scope.environment
      ) {
        return false;
      }
      if (
        scope.appName.trim() !== "" &&
        rule.appName !== null &&
        rule.appName !== scope.appName.trim()
      ) {
        return false;
      }
      return true;
    });
}

function buildAttentionItems({
  firingAlerts,
  issues,
  candidates,
  t,
  onOpenOperations,
  onOpenIssue,
  onOpenIssues,
  onOpenCandidates,
  onOpenTraces,
}: {
  firingAlerts: AlertEvent[];
  issues: IssueListResponse | null;
  candidates: TraceCandidateListResponse | null;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
  onOpenOperations: () => void;
  onOpenIssue: (issueId: string) => void;
  onOpenIssues: () => void;
  onOpenCandidates: (filter: CandidateFilter) => void;
  onOpenTraces: (extra: Partial<DashboardDrilldown>) => void;
}): AttentionItem[] {
  const items: AttentionItem[] = [];

  for (const alert of firingAlerts.slice(0, 2)) {
    items.push({
      id: `alert:${alert.eventId}`,
      kind: "alert",
      severity: "critical",
      badgeLabel: t("overview.signalAlert"),
      title: alert.ruleName,
      detail: t("overview.alertDetail", {
        observed: formatAlertNumber(alert.observedValue),
        threshold: formatAlertNumber(alert.threshold),
      }),
      countLabel: formatTime(alert.createdAt),
      sampleTraceId: alert.sampleTraceIds[0] ?? null,
      onOpenList: onOpenOperations,
      listActionLabel: t("overview.inspectAlerts"),
    });
  }

  let hasRuntimeIssues = false;
  if (issues !== null && issues.items.length > 0) {
    for (const issue of issues.items) {
      if (items.length >= 3) {
        break;
      }
      if (issue.signalSource === "runtime_failure") {
        hasRuntimeIssues = true;
      }
      items.push({
        id: `issue:${issue.issueId}`,
        kind: "issue",
        severity:
          issue.isCritical ||
          issue.status === "reopened" ||
          issue.failedRunCount > 0
            ? "critical"
            : "warning",
        badgeLabel: issue.isCritical
          ? t("issues.criticalBadge")
          : issue.status === "reopened"
            ? t("issues.reopenedBadge")
            : t("issues.issueBadge"),
        title: issue.title,
        detail: [
          issue.appName,
          issue.environment,
          issue.serviceVersions[0] ?? null,
          formatTime(issue.lastSeenAt),
        ]
          .filter(Boolean)
          .join(" · "),
        countLabel: t("overview.affectedRuns", {
          count: issue.affectedRunCount,
        }),
        sampleTraceId: issue.sampleTraceId,
        onOpenList: () => onOpenIssue(issue.issueId),
        listActionLabel: t("issues.openIssue"),
      });
    }
  }
  void onOpenIssues;

  if (candidates !== null) {
    const signals: Array<{
      reason: CandidateReason;
      count: number;
      severity: "critical" | "warning" | "info";
      label: string;
      openList: () => void;
    }> = [
      ...(hasRuntimeIssues
        ? []
        : [
            {
              reason: "runtime_failure" as const,
              count: candidates.counts.runtimeFailure,
              severity: "critical" as const,
              label: t("overview.signalRuntimeFailure"),
              openList: () => onOpenTraces({ hasErrors: "true" }),
            },
          ]),
      {
        reason: "evaluation_failed",
        count: candidates.counts.evaluationFailed,
        severity: "critical",
        label: t("overview.signalEvaluationFailed"),
        openList: () => onOpenCandidates("evaluation_failed"),
      },
      {
        reason: "negative_feedback",
        count: candidates.counts.negativeFeedback,
        severity: "warning",
        label: t("overview.signalNegativeFeedback"),
        openList: () => onOpenCandidates("negative_feedback"),
      },
      {
        reason: "review_open",
        count: candidates.counts.reviewOpen,
        severity: "warning",
        label: t("overview.signalReviewOpen"),
        openList: () => onOpenCandidates("review_open"),
      },
      {
        reason: "evaluation_blocked",
        count: candidates.counts.evaluationBlocked,
        severity: "info",
        label: t("overview.signalEvaluationBlocked"),
        openList: () => onOpenCandidates("evaluation_blocked"),
      },
    ];

    signals
      .filter((signal) => signal.count > 0)
      .sort((a, b) => b.count - a.count)
      .forEach((signal) => {
        if (items.length >= 3) {
          return;
        }
        const sample = findSampleCandidate(candidates.items, signal.reason);
        items.push({
          id: `signal:${signal.reason}`,
          kind: signal.reason,
          severity: signal.severity,
          badgeLabel: signal.label,
          title:
            sample !== null
              ? sample.runName
              : signal.label,
          detail:
            sample !== null
              ? [
                  sample.appName,
                  sample.serviceVersion,
                  sample.environment,
                  sample.startedAt ? formatTime(sample.startedAt) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")
              : t("overview.affectedRuns", { count: signal.count }),
          countLabel: t("overview.affectedRuns", { count: signal.count }),
          sampleTraceId: sample?.traceId ?? null,
          onOpenList: signal.openList,
          listActionLabel: t("overview.inspectList"),
        });
      });
  }

  return items.slice(0, 3);
}

function findSampleCandidate(
  items: TraceCandidate[],
  reason: CandidateReason,
): TraceCandidate | null {
  return items.find((item) => item.reasons.includes(reason)) ?? null;
}

function environmentLabel(
  env: string,
  t: (key: TranslationKey) => string,
): string {
  switch (env) {
    case "prod":
      return t("common.production");
    case "staging":
      return t("common.staging");
    case "dev":
      return t("common.development");
    case "test":
      return t("common.test");
    default:
      return t("common.allEnvironments");
  }
}

function isDataLagging(
  dataThrough: string | null,
  startedBefore: string,
): boolean {
  if (dataThrough === null) {
    return false;
  }
  const throughMs = Date.parse(dataThrough);
  const referenceMs = Math.min(Date.now(), Date.parse(startedBefore));
  return Number.isFinite(throughMs) && referenceMs - throughMs > 2 * 60 * 60 * 1000;
}

function formatPercent(value: number | null): string {
  return value === null ? "—" : `${(value * 100).toFixed(1)}%`;
}

function formatWindowTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${month}-${day} ${hours}:${minutes}`;
}

function formatVersionLabel(value: string | null): string {
  if (value === null || value.trim() === "") {
    return "—";
  }
  if (value.length > 20) {
    return `${value.slice(0, 10)}…${value.slice(-4)}`;
  }
  return value;
}

function formatAlertNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(3);
}

function formatCountDelta(
  current: number,
  previous: number | null,
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string,
): string {
  if (previous === null || previous === 0) {
    return t("overview.deltaNone");
  }
  const ratio = ((current - previous) / previous) * 100;
  if (Math.abs(ratio) < 0.05) {
    return t("overview.deltaFlat");
  }
  const sign = ratio > 0 ? "+" : "";
  return t("overview.deltaVsPrior", { delta: `${sign}${ratio.toFixed(1)}%` });
}

function formatRateDelta(
  current: number | null,
  previous: number | null,
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string,
): string {
  if (current === null || previous === null) {
    return t("overview.deltaNone");
  }
  const pts = (current - previous) * 100;
  if (Math.abs(pts) < 0.05) {
    return t("overview.deltaFlat");
  }
  const sign = pts > 0 ? "+" : "";
  return t("overview.deltaVsPrior", { delta: `${sign}${pts.toFixed(1)} pts` });
}

function formatLatencyDelta(
  current: number | null,
  previous: number | null,
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string,
): string {
  if (current === null || previous === null || previous === 0) {
    return t("overview.deltaNone");
  }
  const ratio = ((current - previous) / previous) * 100;
  if (Math.abs(ratio) < 0.05) {
    return t("overview.deltaFlat");
  }
  const sign = ratio > 0 ? "+" : "";
  return t("overview.deltaVsPrior", { delta: `${sign}${ratio.toFixed(1)}%` });
}
