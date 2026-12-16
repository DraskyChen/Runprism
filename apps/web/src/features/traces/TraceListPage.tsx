import {
  ChevronDown,
  CircleX,
  Columns3,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import {
  DEFAULT_FILTERS,
  type TraceFilters,
  type TraceView,
} from "./model.js";
import {
  TraceBatchDatasetDialog,
} from "./TraceBatchDatasetDialog.js";
import type { DatasetTraceTarget } from "./TraceDatasetDialog.js";
import {
  formatCost,
  formatDuration,
  StatusBadge,
} from "./TracePrimitives.js";
import { useI18n, type TranslationKey } from "../../i18n.js";
import { withProjectContext } from "../../shared/console-url.js";
import {
  SelectField,
  TextField,
} from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { ErrorAlert } from "@/components/ui/error-alert";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  TablePagination,
  useTablePagination,
} from "@/components/ui/table-pagination";
import { TooltipHint } from "@/components/ui/tooltip";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type TraceColumnId =
  | "started"
  | "run"
  | "userId"
  | "session"
  | "input"
  | "output"
  | "status"
  | "duration"
  | "cost"
  | "model"
  | "prompt"
  | "environment"
  | "tokens"
  | "steps";

interface TraceColumn {
  id: TraceColumnId;
  labelKey: TranslationKey;
  width: number;
  required?: boolean;
}

const TRACE_COLUMNS: readonly TraceColumn[] = [
  {
    id: "started",
    labelKey: "traces.started",
    width: 180,
    required: true,
  },
  { id: "run", labelKey: "traces.run", width: 220, required: true },
  { id: "userId", labelKey: "traces.user", width: 160 },
  { id: "session", labelKey: "traces.session", width: 190 },
  { id: "input", labelKey: "traces.input", width: 280 },
  { id: "output", labelKey: "traces.output", width: 280 },
  { id: "status", labelKey: "traces.status", width: 100 },
  { id: "duration", labelKey: "traces.duration", width: 90 },
  { id: "cost", labelKey: "traces.cost", width: 100 },
  { id: "model", labelKey: "common.model", width: 140 },
  { id: "prompt", labelKey: "common.prompt", width: 120 },
  { id: "environment", labelKey: "common.environment", width: 110 },
  { id: "tokens", labelKey: "traces.tokens", width: 90 },
  { id: "steps", labelKey: "traces.steps", width: 70 },
] as const;

const TRACE_COLUMNS_STORAGE_KEY = "runprism-trace-columns-v2";

export function TraceListPage({
  traces,
  filters,
  setFilter,
  activeTraceId = null,
  onOpenTrace,
  loading,
  loadingMore,
  hasMore,
  onLoadMore,
  error,
  onOpenDatasets,
  onOpenEvaluations,
}: {
  traces: TraceView[];
  filters: TraceFilters;
  setFilter: <Key extends keyof TraceFilters>(
    key: Key,
    value: TraceFilters[Key],
  ) => void;
  activeTraceId?: string | null;
  onOpenTrace: (trace: TraceView) => void;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
  error: string | null;
  onOpenDatasets: (selection: {
    datasetId: string;
    revisionId: string;
  }) => void;
  onOpenEvaluations?: (selection: {
    datasetId: string;
    revisionId: string;
  }) => void;
}) {
  const { locale, t } = useI18n();
  const [selectedTraceIds, setSelectedTraceIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [showBatchDialog, setShowBatchDialog] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [columnSearch, setColumnSearch] = useState("");
  const [visibleColumns, setVisibleColumns] = useState<Set<TraceColumnId>>(
    loadVisibleTraceColumns,
  );
  useEffect(() => {
    setSelectedTraceIds(new Set());
  }, [filters]);
  useEffect(() => {
    window.localStorage.setItem(
      TRACE_COLUMNS_STORAGE_KEY,
      JSON.stringify([...visibleColumns]),
    );
  }, [visibleColumns]);

  const filteredColumns = useMemo(() => {
    const query = columnSearch.trim().toLowerCase();
    return query === ""
      ? TRACE_COLUMNS
      : TRACE_COLUMNS.filter((column) =>
          t(column.labelKey).toLowerCase().includes(query),
        );
  }, [columnSearch, t]);
  const allColumnsSelected =
    visibleColumns.size === TRACE_COLUMNS.length;
  const pagination = useTablePagination(traces.length, {
    resetKey: JSON.stringify(filters),
  });
  const pageTraces = traces.slice(
    pagination.startIndex,
    pagination.endIndex,
  );
  const tableMinWidth =
    48 +
    TRACE_COLUMNS.filter((column) => visibleColumns.has(column.id)).reduce(
      (total, column) => total + column.width,
      0,
    );

  const eligibleTraces = pageTraces.filter(
    (trace) => trace.ingestState === "sealed_complete",
  );
  const selectedTraces = traces.filter((trace) =>
    selectedTraceIds.has(trace.id),
  );
  const allEligibleSelected =
    eligibleTraces.length > 0 &&
    eligibleTraces.every((trace) => selectedTraceIds.has(trace.id));
  const activeFilterCount = [
    filters.credentialKind !== undefined && filters.credentialKind !== "all",
    filters.timeRange !== DEFAULT_FILTERS.timeRange,
    filters.environment !== DEFAULT_FILTERS.environment,
    filters.status !== DEFAULT_FILTERS.status,
    filters.reviewStatus !== DEFAULT_FILTERS.reviewStatus,
    filters.appName.trim() !== "",
    filters.taskType.trim() !== "",
    filters.model.trim() !== "",
    filters.promptVersion.trim() !== "",
    filters.serviceVersion.trim() !== "",
    filters.hasErrors !== DEFAULT_FILTERS.hasErrors,
  ].filter(Boolean).length;

  const resetFilters = () => {
    setFilter("credentialKind", "all");
    setFilter("timeRange", DEFAULT_FILTERS.timeRange);
    setFilter("startedAfter", undefined);
    setFilter("startedBefore", undefined);
    setFilter("environment", DEFAULT_FILTERS.environment);
    setFilter("status", DEFAULT_FILTERS.status);
    setFilter("reviewStatus", DEFAULT_FILTERS.reviewStatus);
    setFilter("appName", DEFAULT_FILTERS.appName);
    setFilter("taskType", DEFAULT_FILTERS.taskType);
    setFilter("model", DEFAULT_FILTERS.model);
    setFilter("promptVersion", DEFAULT_FILTERS.promptVersion);
    setFilter("serviceVersion", DEFAULT_FILTERS.serviceVersion);
    setFilter("hasErrors", DEFAULT_FILTERS.hasErrors);
  };

  const toggleTrace = (traceId: string, selected: boolean) => {
    setSelectedTraceIds((current) => {
      const next = new Set(current);
      if (selected) {
        next.add(traceId);
      } else {
        next.delete(traceId);
      }
      return next;
    });
  };

  const toggleAll = (selected: boolean) => {
    setSelectedTraceIds((current) => {
      const next = new Set(current);
      for (const trace of eligibleTraces) {
        if (selected) {
          next.add(trace.id);
        } else {
          next.delete(trace.id);
        }
      }
      return next;
    });
  };

  const toggleColumn = (columnId: TraceColumnId, selected: boolean) => {
    setVisibleColumns((current) => {
      const next = new Set(current);
      const column = TRACE_COLUMNS.find(
        (candidate) => candidate.id === columnId,
      );
      if (selected) {
        next.add(columnId);
      } else if (column?.required !== true) {
        next.delete(columnId);
      }
      return next;
    });
  };

  const toggleAllColumns = (selected: boolean) => {
    setVisibleColumns(
      selected
        ? new Set(TRACE_COLUMNS.map((column) => column.id))
        : new Set(
            TRACE_COLUMNS.filter((column) => column.required).map(
              (column) => column.id,
            ),
          ),
    );
  };

  const resetColumns = () => {
    setVisibleColumns(
      new Set(TRACE_COLUMNS.map((column) => column.id)),
    );
    setColumnSearch("");
  };

  const batchTraces: DatasetTraceTarget[] = selectedTraces.map((trace) => ({
    id: trace.id,
    runName: trace.runName,
    appName: trace.appName,
    promptVersion: trace.promptVersion,
    evalCaseId: trace.evalCaseId,
    ingestState: trace.ingestState,
  }));

  return (
    <div className="page">
      <Card className="data-panel trace-data-panel">
        <div className="trace-directory-toolbar">
          <label className="search-field">
            <Search size={15} />
            <Input
              className="h-full border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
              type="search"
              value={filters.search}
              onChange={(event) => setFilter("search", event.target.value)}
              placeholder={t("traces.searchPlaceholder")}
              aria-label={t("traces.search")}
            />
          </label>
          <Button
            variant={showFilters ? "secondary" : "outline"}
            size="sm"
            type="button"
            className="trace-filter-trigger"
            aria-expanded={showFilters}
            aria-controls="trace-filters"
            onClick={() => setShowFilters((current) => !current)}
          >
            <SlidersHorizontal size={14} />
            {t("traces.filters")}
            {activeFilterCount > 0 ? (
              <span className="trace-filter-count">{activeFilterCount}</span>
            ) : null}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                type="button"
                className="trace-columns-trigger"
              >
                <Columns3 size={14} />
                {t("traces.columns")}
                <span className="trace-columns-count">
                  {visibleColumns.size}/{TRACE_COLUMNS.length}
                </span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="trace-columns-menu"
            >
              <div className="trace-columns-menu-header">
                <DropdownMenuLabel>
                  {t("traces.columns")}
                </DropdownMenuLabel>
                <span>
                  {visibleColumns.size}/{TRACE_COLUMNS.length}
                </span>
              </div>
              <label className="trace-columns-search">
                <Search size={13} />
                <Input
                  value={columnSearch}
                  onChange={(event) =>
                    setColumnSearch(event.target.value)
                  }
                  placeholder={t("traces.searchColumns")}
                  aria-label={t("traces.searchColumns")}
                />
              </label>
              <label className="trace-columns-select-all">
                <span>{t("traces.selectAllColumns")}</span>
                <Checkbox
                  checked={allColumnsSelected}
                  onCheckedChange={(checked) =>
                    toggleAllColumns(checked === true)
                  }
                />
              </label>
              <DropdownMenuSeparator />
              <div className="trace-columns-list">
                {filteredColumns.map((column) => (
                  <DropdownMenuCheckboxItem
                    key={column.id}
                    checked={visibleColumns.has(column.id)}
                    disabled={column.required === true}
                    onSelect={(event) => event.preventDefault()}
                    onCheckedChange={(checked) =>
                      toggleColumn(column.id, checked === true)
                    }
                  >
                    {t(column.labelKey)}
                  </DropdownMenuCheckboxItem>
                ))}
                {filteredColumns.length === 0 ? (
                  <p className="trace-columns-empty">
                    {t("traces.noColumns")}
                  </p>
                ) : null}
              </div>
              <DropdownMenuSeparator />
              <div className="trace-columns-footer">
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  onClick={resetColumns}
                >
                  <RotateCcw size={13} />
                  {t("traces.resetColumns")}
                </Button>
              </div>
            </DropdownMenuContent>
          </DropdownMenu>
          <span>
            {loading
              ? t("traces.loading")
              : t("traces.loaded", { count: traces.length })}
          </span>
        </div>

        <div
          className={`trace-directory-layout ${
            showFilters ? "filters-open" : ""
          }`}
        >
          {showFilters ? (
            <aside
              className="trace-directory-filters"
              id="trace-filters"
              aria-label={t("traces.filters")}
            >
              <div className="trace-directory-filter-heading">
                <strong>{t("traces.filters")}</strong>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  type="button"
                  aria-label={t("traces.hideFilters")}
                  onClick={() => setShowFilters(false)}
                >
                  <X size={14} />
                </Button>
              </div>
              <Select
                label={t("common.time")}
                value={filters.timeRange}
                onChange={(value) => {
                  if (value !== "custom") {
                    setFilter("startedAfter", undefined);
                    setFilter("startedBefore", undefined);
                  }
                  setFilter(
                    "timeRange",
                    value as TraceFilters["timeRange"],
                  );
                }}
                options={[
                  ["24h", t("dashboard.last24")],
                  ["7d", t("dashboard.last7")],
                  ["30d", t("dashboard.last30")],
                  ...(filters.timeRange === "custom"
                    ? [[
                        "custom",
                        t("traces.customBucket"),
                      ] as [string, string]]
                    : []),
                ]}
              />
              <Select label="采集来源" value={filters.credentialKind ?? "all"} onChange={(value) => setFilter("credentialKind", value as TraceFilters["credentialKind"])} options={[["all", "全部来源"], ["project_token", "服务端凭证"], ["browser", "浏览器公开 Key"]]} />
              <Select
                label={t("common.environment")}
                value={filters.environment}
                onChange={(value) => setFilter("environment", value)}
                options={[
                  ["all", t("common.allEnvironments")],
                  ["prod", t("common.production")],
                  ["staging", t("common.staging")],
                  ["dev", t("common.development")],
                  ["test", t("common.test")],
                ]}
              />
              <Select
                label={t("traces.status")}
                value={filters.status}
                onChange={(value) =>
                  setFilter("status", value as TraceFilters["status"])
                }
                options={[
                  ["all", t("traces.allStatuses")],
                  ["success", t("traceStatus.success")],
                  ["failed", t("traceStatus.failed")],
                  ["partial", t("traceStatus.partial")],
                  ["cancelled", t("traceStatus.cancelled")],
                  ["timeout", t("traceStatus.timeout")],
                ]}
              />
              <Select
                label={t("traces.review")}
                value={filters.reviewStatus}
                onChange={(value) =>
                  setFilter(
                    "reviewStatus",
                    value as TraceFilters["reviewStatus"],
                  )
                }
                options={[
                  ["all", t("traces.anyReview")],
                  ["unreviewed", t("traces.unreviewed")],
                  ["open", t("traces.open")],
                  ["resolved", t("traces.resolved")],
                  ["ignored", t("traces.ignored")],
                ]}
              />

              <Collapsible
                className="trace-advanced-filters"
                open={advancedOpen}
                onOpenChange={setAdvancedOpen}
              >
                <CollapsibleTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full justify-between"
                  >
                    {t("traces.advanced")}
                    <ChevronDown
                      className={
                        advancedOpen
                          ? "rotate-180 transition-transform"
                          : "transition-transform"
                      }
                    />
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent className="trace-advanced-filter-grid">
                  <TextFilter
                    label={t("common.application")}
                    value={filters.appName}
                    onChange={(value) => setFilter("appName", value)}
                  />
                  <TextFilter
                    label={t("traces.taskType")}
                    value={filters.taskType}
                    onChange={(value) => setFilter("taskType", value)}
                  />
                  <TextFilter
                    label={t("common.model")}
                    value={filters.model}
                    onChange={(value) => setFilter("model", value)}
                  />
                  <TextFilter
                    label={t("common.prompt")}
                    value={filters.promptVersion}
                    onChange={(value) => setFilter("promptVersion", value)}
                  />
                  <TextFilter
                    label={t("common.serviceVersion")}
                    value={filters.serviceVersion}
                    onChange={(value) => setFilter("serviceVersion", value)}
                  />
                  <Select
                    label={t("traces.errors")}
                    value={filters.hasErrors}
                    onChange={(value) =>
                      setFilter(
                        "hasErrors",
                        value as TraceFilters["hasErrors"],
                      )
                    }
                    options={[
                      ["all", t("traces.anyResult")],
                      ["true", t("traces.onlyErrors")],
                      ["false", t("traces.onlyClean")],
                    ]}
                  />
                </CollapsibleContent>
              </Collapsible>

              <Button
                variant="ghost"
                size="sm"
                type="button"
                className="trace-filter-reset"
                disabled={activeFilterCount === 0}
                onClick={resetFilters}
              >
                {t("traces.resetFilters")}
              </Button>
            </aside>
          ) : null}

          <section className="trace-directory">
            <div className="trace-table-summary">
              <ToggleGroup
                className="filter-tabs"
                type="single"
                size="sm"
                variant="outline"
                value={filters.status}
                aria-label={t("traces.quickFilters")}
                onValueChange={(value) => {
                  if (value !== "") {
                    setFilter("status", value as TraceFilters["status"]);
                  }
                }}
              >
                {(["all", "failed", "success", "partial"] as const).map(
                  (status) => (
                    <ToggleGroupItem key={status} value={status}>
                      {status === "all"
                        ? t("traces.all")
                        : traceStatusLabel(status, t)}
                    </ToggleGroupItem>
                  ),
                )}
              </ToggleGroup>
              <span>
                {loading
                  ? t("traces.loading")
                  : t("traces.loaded", { count: traces.length })}
              </span>
            </div>

            <div className="table-scroll">
              {error === null ? null : <ErrorAlert message={error} />}
              <Table
                className="console-table trace-table"
                style={{ minWidth: `${tableMinWidth}px` }}
              >
                <TableHeader>
                  <TableRow>
                    <TableHead className="trace-select-cell">
                      <Checkbox
                        checked={allEligibleSelected}
                        onCheckedChange={(checked) =>
                          toggleAll(checked === true)
                        }
                        aria-label={t("traces.selectAll")}
                        disabled={eligibleTraces.length === 0}
                      />
                    </TableHead>
                    {visibleColumns.has("started") ? (
                      <TableHead>{t("traces.started")}</TableHead>
                    ) : null}
                    {visibleColumns.has("run") ? (
                      <TableHead>{t("traces.run")}</TableHead>
                    ) : null}
                    {visibleColumns.has("userId") ? (
                      <TableHead>{t("traces.user")}</TableHead>
                    ) : null}
                    {visibleColumns.has("session") ? (
                      <TableHead>{t("traces.session")}</TableHead>
                    ) : null}
                    {visibleColumns.has("input") ? (
                      <TableHead>{t("traces.input")}</TableHead>
                    ) : null}
                    {visibleColumns.has("output") ? (
                      <TableHead>{t("traces.output")}</TableHead>
                    ) : null}
                    {visibleColumns.has("status") ? (
                      <TableHead>{t("traces.status")}</TableHead>
                    ) : null}
                    {visibleColumns.has("duration") ? (
                      <TableHead>{t("traces.duration")}</TableHead>
                    ) : null}
                    {visibleColumns.has("cost") ? (
                      <TableHead>{t("traces.cost")}</TableHead>
                    ) : null}
                    {visibleColumns.has("model") ? (
                      <TableHead>{t("common.model")}</TableHead>
                    ) : null}
                    {visibleColumns.has("prompt") ? (
                      <TableHead>{t("common.prompt")}</TableHead>
                    ) : null}
                    {visibleColumns.has("environment") ? (
                      <TableHead>{t("common.environment")}</TableHead>
                    ) : null}
                    {visibleColumns.has("tokens") ? (
                      <TableHead>{t("traces.tokens")}</TableHead>
                    ) : null}
                    {visibleColumns.has("steps") ? (
                      <TableHead>{t("traces.steps")}</TableHead>
                    ) : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageTraces.map((trace) => (
                    <TableRow
                      className={`trace-row ${
                        selectedTraceIds.has(trace.id) ||
                        activeTraceId === trace.id
                          ? "selected"
                          : ""
                      }`}
                      data-state={
                        selectedTraceIds.has(trace.id) ||
                        activeTraceId === trace.id
                          ? "selected"
                          : undefined
                      }
                      key={trace.id}
                      tabIndex={0}
                      onClick={(event) => {
                        const target = event.target;
                        if (
                          target instanceof Element &&
                          target.closest(
                            "a,button,input,select,textarea,[role='checkbox']",
                          ) !== null
                        ) {
                          return;
                        }
                        const href = withProjectContext(
                          `/console?view=traces&traceId=${encodeURIComponent(trace.id)}`,
                        );
                        if (
                          event.metaKey ||
                          event.ctrlKey ||
                          event.shiftKey
                        ) {
                          window.open(href, "_blank", "noopener,noreferrer");
                          return;
                        }
                        onOpenTrace(trace);
                      }}
                      onKeyDown={(event) => {
                        if (
                          event.target !== event.currentTarget ||
                          (event.key !== "Enter" && event.key !== " ")
                        ) {
                          return;
                        }
                        event.preventDefault();
                        onOpenTrace(trace);
                      }}
                    >
                      <TableCell className="trace-select-cell">
                        <TooltipHint
                          content={
                            trace.ingestState === "sealed_complete"
                              ? t("traces.selectForDataset")
                              : t("traces.sealedOnly")
                          }
                        >
                          <Checkbox
                            checked={selectedTraceIds.has(trace.id)}
                            onCheckedChange={(checked) =>
                              toggleTrace(trace.id, checked === true)
                            }
                            aria-label={t("traces.selectOne", {
                              name: trace.runName,
                            })}
                            disabled={trace.ingestState !== "sealed_complete"}
                          />
                        </TooltipHint>
                      </TableCell>
                      {visibleColumns.has("started") ? (
                        <TableCell className="trace-time-cell">
                          {formatTraceStartedAt(trace.startedAt, locale)}
                        </TableCell>
                      ) : null}
                      {visibleColumns.has("run") ? (
                        <TableCell>
                          <Button
                            asChild
                            variant="link"
                            size="sm"
                            className="trace-name"
                          >
                            <a
                              href={withProjectContext(
                                `/console?view=traces&traceId=${encodeURIComponent(trace.id)}`,
                              )}
                              onClick={(event) => {
                                if (
                                  event.button !== 0 ||
                                  event.metaKey ||
                                  event.ctrlKey ||
                                  event.shiftKey ||
                                  event.altKey
                                ) {
                                  return;
                                }
                                event.preventDefault();
                                onOpenTrace(trace);
                              }}
                            >
                              <strong>{trace.runName}</strong>
                            </a>
                          </Button>
                        </TableCell>
                      ) : null}
                      {visibleColumns.has("userId") ? (
                        <TableCell className="trace-user-cell">
                          <TooltipHint content={trace.userId}>
                            <span className="trace-summary-text">
                              {trace.userId || "—"}
                            </span>
                          </TooltipHint>
                        </TableCell>
                      ) : null}
                      {visibleColumns.has("session") ? (
                        <TableCell className="trace-session-cell">
                          <TooltipHint content={trace.sessionId}>
                            <a
                              className="trace-inline-link"
                              href={withProjectContext(
                                `/console?view=session&sessionId=${encodeURIComponent(trace.sessionId)}`,
                              )}
                            >
                              {trace.sessionId}
                            </a>
                          </TooltipHint>
                        </TableCell>
                      ) : null}
                      {visibleColumns.has("input") ? (
                        <TableCell className="trace-summary-cell">
                          <TooltipHint
                            content={traceSummaryTitle(trace.inputSummary)}
                          >
                            <span className="trace-summary-text">
                              {traceSummaryLabel(trace.inputSummary)}
                            </span>
                          </TooltipHint>
                        </TableCell>
                      ) : null}
                      {visibleColumns.has("output") ? (
                        <TableCell className="trace-summary-cell">
                          <TooltipHint
                            content={traceSummaryTitle(trace.outputSummary)}
                          >
                            <span className="trace-summary-text">
                              {traceSummaryLabel(trace.outputSummary)}
                            </span>
                          </TooltipHint>
                        </TableCell>
                      ) : null}
                      {visibleColumns.has("status") ? (
                        <TableCell>
                          <StatusBadge status={trace.status} />
                        </TableCell>
                      ) : null}
                      {visibleColumns.has("duration") ? (
                        <TableCell>
                          {formatDuration(trace.latencyMs)}
                        </TableCell>
                      ) : null}
                      {visibleColumns.has("cost") ? (
                        <TableCell>
                          {(trace.costKnown === false ? "—" : formatCost(trace.costMicros))}
                        </TableCell>
                      ) : null}
                      {visibleColumns.has("model") ? (
                        <TableCell>
                          <span className="model-name">{trace.model}</span>
                        </TableCell>
                      ) : null}
                      {visibleColumns.has("prompt") ? (
                        <TableCell>{trace.promptVersion}</TableCell>
                      ) : null}
                      {visibleColumns.has("environment") ? (
                        <TableCell>{trace.environment}</TableCell>
                      ) : null}
                      {visibleColumns.has("tokens") ? (
                        <TableCell>
                          {(trace.usageKnown === false ? "—" : (trace.inputTokens + trace.outputTokens).toLocaleString())}
                        </TableCell>
                      ) : null}
                      {visibleColumns.has("steps") ? (
                        <TableCell>{trace.stepCount}</TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {!loading && traces.length === 0 ? (
                <Empty className="rounded-none border-0">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Search />
                    </EmptyMedia>
                    <EmptyTitle>{t("traces.noneTitle")}</EmptyTitle>
                    <EmptyDescription>{t("traces.noneBody")}</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : null}
            </div>

            <TablePagination
              pageIndex={pagination.pageIndex}
              pageCount={pagination.pageCount}
              pageSize={pagination.pageSize}
              totalItems={traces.length}
              onPageChange={pagination.setPageIndex}
              onPageSizeChange={pagination.setPageSize}
              hasMore={hasMore}
              loadingMore={loadingMore}
              onLoadMore={onLoadMore}
            />
          </section>
        </div>
      </Card>

      {showBatchDialog ? (
        <TraceBatchDatasetDialog
          traces={batchTraces}
          onClose={() => setShowBatchDialog(false)}
          onOpenDatasets={onOpenDatasets}
          onOpenEvaluations={onOpenEvaluations}
        />
      ) : null}
    </div>
  );
}

function Select({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<[string, string]>;
}) {
  const { t } = useI18n();
  return (
    <SelectField
      label={label}
      ariaLabel={t("traces.filterAria", { label })}
      value={value}
      onValueChange={onChange}
      options={options.map(([optionValue, optionLabel]) => ({
        value: optionValue,
        label: optionLabel,
      }))}
    />
  );
}

function TextFilter({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  return (
    <TextField
      label={label}
      value={value}
      onChange={onChange}
      placeholder={t("traces.filterPlaceholder", {
        label: label.toLowerCase(),
      })}
    />
  );
}

function traceStatusLabel(
  status: Exclude<TraceFilters["status"], "all">,
  t: ReturnType<typeof useI18n>["t"],
): string {
  return t(`traceStatus.${status}` as TranslationKey);
}

function traceSummaryLabel(value: string): string {
  const normalized = traceSummaryTitle(value);
  return normalized === "" ? "—" : normalized;
}

function traceSummaryTitle(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function formatTraceStartedAt(
  value: string,
  locale: "en" | "zh-CN",
): string {
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Shanghai",
  }).format(new Date(value));
}

function loadVisibleTraceColumns(): Set<TraceColumnId> {
  const allColumns = new Set<TraceColumnId>(
    TRACE_COLUMNS.map((column) => column.id),
  );
  try {
    const stored = window.localStorage.getItem(TRACE_COLUMNS_STORAGE_KEY);
    if (stored === null) {
      return allColumns;
    }
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) {
      return allColumns;
    }
    const validIds = new Set<TraceColumnId>(
      TRACE_COLUMNS.map((column) => column.id),
    );
    const visible = new Set(
      parsed.filter(
        (value): value is TraceColumnId =>
          typeof value === "string" && validIds.has(value as TraceColumnId),
      ),
    );
    for (const column of TRACE_COLUMNS) {
      if (column.required) {
        visible.add(column.id);
      }
    }
    return visible;
  } catch {
    return allColumns;
  }
}
