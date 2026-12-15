import {
  Database,
  Eye,
  Inbox,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import type {
  CandidateReason,
  TraceCandidate,
  TraceCandidateListResponse,
} from "@runprism/contracts";

import {
  dismissCandidate,
  fetchCandidates,
  restoreCandidate,
} from "./api.js";
import { TraceDatasetDialog } from "../traces/TraceDatasetDialog.js";
import {
  formatCost,
  formatDuration,
  formatTime,
} from "../traces/TracePrimitives.js";
import { useI18n, type TranslationKey } from "../../i18n.js";
import { withProjectContext } from "../../shared/console-url.js";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { TooltipHint } from "@/components/ui/tooltip";
import { ErrorAlert } from "@/components/ui/error-alert";
import { Input } from "@/components/ui/input";
import { SelectField } from "@/components/ui/field";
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

export type CandidateFilter =
  | "active"
  | CandidateReason
  | "dismissed";

export interface CandidateScope {
  startedAfter?: string;
  startedBefore?: string;
  environment?: string;
  appName?: string;
  serviceVersion?: string;
}

export function CandidatesPage({
  canManage,
  initialFilter = "active",
  initialScope,
  onOpenTrace,
  onOpenDatasets,
  onOpenEvaluations,
}: {
  canManage: boolean;
  initialFilter?: CandidateFilter;
  initialScope?: CandidateScope;
  onOpenTrace: (traceId: string) => void;
  onOpenDatasets: () => void;
  onOpenEvaluations: (selection: {
    datasetId: string;
    revisionId: string;
  }) => void;
}) {
  const { t } = useI18n();
  const [data, setData] = useState<TraceCandidateListResponse | null>(null);
  const [filter, setFilter] = useState<CandidateFilter>(initialFilter);
  const [scope, setScope] = useState<CandidateScope>(initialScope ?? {});
  const [search, setSearch] = useState("");
  const [selectedCandidateIds, setSelectedCandidateIds] = useState<
    Set<string>
  >(() => new Set());
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [actionTraceId, setActionTraceId] = useState<string | null>(null);
  const [datasetTrace, setDatasetTrace] =
    useState<TraceCandidate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const requestGeneration = useRef(0);

  const load = useCallback(async () => {
    const generation = ++requestGeneration.current;
    setLoading(true);
    try {
      const page = await fetchCandidates({
        filter,
        search,
        startedAfter: scope.startedAfter,
        startedBefore: scope.startedBefore,
        environment: scope.environment,
        appName: scope.appName,
        serviceVersion: scope.serviceVersion,
        limit: 50,
      });
      if (generation === requestGeneration.current) {
        setData(page);
        setError(null);
      }
    } catch (loadError) {
      if (generation === requestGeneration.current) {
        setError(message(loadError, "Unable to load candidate traces"));
      }
    } finally {
      if (generation === requestGeneration.current) {
        setLoading(false);
      }
    }
  }, [filter, scope, search]);

  useEffect(() => {
    const timeout = window.setTimeout(
      () => void load(),
      search.trim() === "" ? 0 : 250,
    );
    return () => window.clearTimeout(timeout);
  }, [load, search]);

  useEffect(() => {
    setSelectedCandidateIds(new Set());
  }, [filter, search]);

  const changeDecision = async (candidate: TraceCandidate) => {
    setActionTraceId(candidate.traceId);
    try {
      if (candidate.dismissedAt === null) {
        await dismissCandidate(candidate.traceId);
      } else {
        await restoreCandidate(candidate.traceId);
      }
      await load();
    } catch (actionError) {
      setError(
        message(actionError, "Unable to update candidate decision"),
      );
    } finally {
      setActionTraceId(null);
    }
  };

  const loadMore = async () => {
    if (data?.nextCursor === null || data === null || loadingMore) {
      return;
    }
    const generation = requestGeneration.current;
    setLoadingMore(true);
    try {
      const page = await fetchCandidates({
        filter,
        search,
        startedAfter: scope.startedAfter,
        startedBefore: scope.startedBefore,
        environment: scope.environment,
        appName: scope.appName,
        serviceVersion: scope.serviceVersion,
        cursor: data.nextCursor,
        limit: 50,
      });
      if (generation === requestGeneration.current) {
        setData((current) =>
          current === null
            ? page
            : {
                ...page,
                items: [...current.items, ...page.items],
              },
        );
        setError(null);
      }
    } catch (loadError) {
      if (generation === requestGeneration.current) {
        setError(message(loadError, "Unable to load more candidate traces"));
      }
    } finally {
      setLoadingMore(false);
    }
  };

  const items = data?.items ?? [];
  const selectedCandidates = items.filter((candidate) =>
    selectedCandidateIds.has(candidate.traceId),
  );
  const allCandidatesSelected =
    items.length > 0 &&
    items.every((candidate) => selectedCandidateIds.has(candidate.traceId));
  const pagination = useTablePagination(items.length, {
    resetKey: `${filter}:${search}`,
  });
  const pageItems = items.slice(
    pagination.startIndex,
    pagination.endIndex,
  );
  const candidateFilterOptions = [
    ["active", t("candidates.active"), data?.counts.active],
    [
      "negative_feedback",
      t("candidates.negativeFeedback"),
      data?.counts.negativeFeedback,
    ],
    [
      "review_open",
      t("candidates.reviewFollowup"),
      data?.counts.reviewOpen,
    ],
    [
      "runtime_failure",
      t("candidates.runtimeFailure"),
      data?.counts.runtimeFailure,
    ],
    [
      "evaluation_failed",
      t("candidates.evaluationFailed"),
      data?.counts.evaluationFailed,
    ],
    [
      "evaluation_blocked",
      t("candidates.cannotEvaluate"),
      data?.counts.evaluationBlocked,
    ],
    [
      "dismissed",
      t("candidates.dismissed"),
      data?.counts.dismissed,
    ],
  ] as Array<[CandidateFilter, string, number | undefined]>;
  const quickFilter =
    filter === "active" || filter === "dismissed" ? filter : "";
  const advancedFilterActive = quickFilter === "";

  const toggleCandidate = (traceId: string, selected: boolean) => {
    setSelectedCandidateIds((current) => {
      const next = new Set(current);
      if (selected) {
        next.add(traceId);
      } else {
        next.delete(traceId);
      }
      return next;
    });
  };

  const toggleAllCandidates = (selected: boolean) => {
    setSelectedCandidateIds(
      selected
        ? new Set(items.map((candidate) => candidate.traceId))
        : new Set(),
    );
  };

  return (
    <div className="page candidate-page">
      <div className="page-actions-only">
        <Button
          variant="outline"
          size="sm"
          type="button"
          onClick={() => void load()}
          disabled={loading}
        >
          <RefreshCw size={14} />
          {loading
            ? t("candidates.refresh")
            : t("common.refresh")}
        </Button>
      </div>

      <div className="candidate-policy-note">
        <Inbox size={16} />
        <span>
          {scope.startedAfter !== undefined ||
          (scope.environment !== undefined && scope.environment !== "all") ||
          (scope.appName !== undefined && scope.appName.trim() !== "") ||
          (scope.serviceVersion !== undefined &&
            scope.serviceVersion.trim() !== "")
            ? [
                scope.environment !== undefined && scope.environment !== "all"
                  ? `${t("common.environment")}: ${scope.environment}`
                  : null,
                scope.appName !== undefined && scope.appName.trim() !== ""
                  ? `${t("common.application")}: ${scope.appName}`
                  : null,
                scope.serviceVersion !== undefined &&
                scope.serviceVersion.trim() !== ""
                  ? `${t("common.serviceVersion")}: ${scope.serviceVersion}`
                  : null,
                scope.startedAfter !== undefined
                  ? `${formatScopeTimestamp(scope.startedAfter)} – ${
                      scope.startedBefore !== undefined
                        ? formatScopeTimestamp(scope.startedBefore)
                        : t("common.live")
                    }`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")
            : t("candidates.policy")}
        </span>
        {scope.startedAfter !== undefined ||
        (scope.environment !== undefined && scope.environment !== "all") ||
        (scope.appName !== undefined && scope.appName.trim() !== "") ||
        (scope.serviceVersion !== undefined &&
          scope.serviceVersion.trim() !== "") ? (
          <Button
            variant="ghost"
            size="sm"
            type="button"
            className="ml-auto"
            onClick={() => setScope({})}
          >
            {t("overview.resetFilters")}
          </Button>
        ) : null}
      </div>

      {error === null ? null : (
        <ErrorAlert message={error} />
      )}

      <section className="entity-directory-shell candidate-directory candidate-table-shell">
        <div className="entity-directory-toolbar candidate-directory-toolbar">
          <label className="search-field">
            <Search size={15} />
            <Input
              className="h-full border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("candidates.searchPlaceholder")}
              aria-label={t("candidates.searchPlaceholder")}
            />
          </label>
        </div>

      <Collapsible
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
      >
      <div className="candidate-table-summary">
        <ToggleGroup
          className="filter-tabs candidate-quick-filters"
          type="single"
          size="sm"
          variant="outline"
          value={quickFilter}
          onValueChange={(value) => {
            if (value === "active" || value === "dismissed") {
              setFilter(value);
            }
          }}
        >
          {candidateFilterOptions
            .filter(
              ([value]) => value === "active" || value === "dismissed",
            )
            .map(([value, label, count]) => (
              <ToggleGroupItem key={value} value={value}>
                {label}
                <span>{count ?? 0}</span>
              </ToggleGroupItem>
            ))}
        </ToggleGroup>
        <CollapsibleTrigger asChild>
          <Button
            variant={advancedFilterActive ? "secondary" : "outline"}
            size="sm"
            type="button"
          >
            <SlidersHorizontal size={14} />
            {t("traces.filters")}
            {advancedFilterActive ? (
              <span className="candidate-filter-count">1</span>
            ) : null}
          </Button>
        </CollapsibleTrigger>
        <span>
          {selectedCandidates.length > 0
            ? `${t("candidates.selectedCount", {
                count: selectedCandidates.length,
              })} · ${t("candidates.resultCount", {
                count: data?.total ?? 0,
              })}`
            : t("candidates.resultCount", {
                count: data?.total ?? 0,
              })}
        </span>
      </div>
        <CollapsibleContent className="candidate-filter-panel">
          <SelectField
            label={t("candidates.filterSignal")}
            value={filter}
            options={candidateFilterOptions.map(
              ([value, label, count]) => ({
                value,
                label: `${label} (${count ?? 0})`,
              }),
            )}
            onValueChange={(value) =>
              setFilter(value as CandidateFilter)
            }
          />
        </CollapsibleContent>
      </Collapsible>

        {loading && data === null ? (
          <div className="detail-loading">{t("candidates.loading")}</div>
        ) : items.length === 0 ? (
          <Empty className="rounded-none border-0">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Inbox />
              </EmptyMedia>
              <EmptyTitle>{t("candidates.noneTitle")}</EmptyTitle>
              <EmptyDescription>{t("candidates.noneBody")}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
          <Table className="console-table candidate-table">
            <TableHeader>
              <TableRow>
                <TableHead className="candidate-select-cell">
                  <Checkbox
                    checked={allCandidatesSelected}
                    onCheckedChange={(checked) =>
                      toggleAllCandidates(checked === true)
                    }
                    aria-label={t("candidates.selectAll")}
                    disabled={items.length === 0}
                  />
                </TableHead>
                <TableHead>{t("candidates.run")}</TableHead>
                <TableHead>{t("candidates.signals")}</TableHead>
                <TableHead>{t("candidates.context")}</TableHead>
                <TableHead>{t("candidates.runtime")}</TableHead>
                <TableHead>{t("candidates.actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageItems.map((candidate) => (
                <TableRow
                  className={[
                    selectedCandidateIds.has(candidate.traceId)
                      ? "selected"
                      : "",
                    candidate.dismissedAt === null ? "" : "dismissed",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  key={candidate.traceId}
                >
                  <TableCell className="candidate-select-cell">
                    <Checkbox
                      checked={selectedCandidateIds.has(candidate.traceId)}
                      onCheckedChange={(checked) =>
                        toggleCandidate(candidate.traceId, checked === true)
                      }
                      aria-label={t("candidates.selectOne", {
                        name: candidate.runName,
                      })}
                    />
                  </TableCell>
                  <TableCell>
                    <Button
                      asChild
                      variant="link"
                      className="candidate-table-name"
                    >
                      <a
                        href={withProjectContext(
                          `/console?view=traces&traceId=${encodeURIComponent(candidate.traceId)}`,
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
                          onOpenTrace(candidate.traceId);
                        }}
                      >
                        <strong>{candidate.runName}</strong>
                        <small>
                          {candidate.environment ??
                            t("candidates.unknownEnvironment")}
                        </small>
                      </a>
                    </Button>
                  </TableCell>
                  <TableCell>
                    <span className="candidate-reasons">
                      {candidate.reasons.map((reason) => (
                        <Badge
                          variant="outline"
                          className={`candidate-reason ${reason}`}
                          key={reason}
                        >
                          {reasonLabel(reason, t)}
                        </Badge>
                      ))}
                      <Badge
                        variant="outline"
                        className={`candidate-availability ${
                          candidate.datasetEligible ? "ready" : "blocked"
                        }`}
                      >
                        {candidate.datasetEligible
                          ? t("candidates.datasetReady")
                          : t("candidates.contentUnavailable")}
                      </Badge>
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="candidate-context">
                      <strong>
                        {candidate.appName ?? t("candidates.unknownApp")}
                      </strong>
                      <small>
                        {candidate.promptVersion ?? t("candidates.noPrompt")}
                      </small>
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="candidate-runtime">
                      <strong>
                        {formatDuration(candidate.latencyMs ?? 0)}
                        <span> · </span>
                        {formatCost(candidate.costMicros ?? 0)}
                      </strong>
                      <small>
                        {candidate.startedAt === null
                          ? t("candidates.unknownTime")
                          : formatTime(candidate.startedAt)}
                      </small>
                    </span>
                  </TableCell>
                  <TableCell>
                    <div className="candidate-row-actions">
                      <TooltipHint content={t("candidates.viewTrace")}>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          type="button"
                          aria-label={t("candidates.viewTrace")}
                          onClick={() => onOpenTrace(candidate.traceId)}
                        >
                          <Eye size={14} />
                        </Button>
                      </TooltipHint>
                      {canManage &&
                      candidate.datasetEligible &&
                      candidate.dismissedAt === null ? (
                        <TooltipHint content={t("candidates.addDataset")}>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            type="button"
                            aria-label={t("candidates.addDataset")}
                            onClick={() => setDatasetTrace(candidate)}
                          >
                            <Database size={14} />
                          </Button>
                        </TooltipHint>
                      ) : null}
                      {canManage ? (
                        <TooltipHint
                          content={
                            candidate.dismissedAt === null
                              ? t("candidates.dismiss")
                              : t("candidates.restore")
                          }
                        >
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            type="button"
                            aria-label={
                              candidate.dismissedAt === null
                                ? t("candidates.dismiss")
                                : t("candidates.restore")
                            }
                            onClick={() => void changeDecision(candidate)}
                            disabled={actionTraceId === candidate.traceId}
                          >
                            {candidate.dismissedAt === null ? (
                              <Trash2 size={14} />
                            ) : (
                              <RotateCcw size={14} />
                            )}
                          </Button>
                        </TooltipHint>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePagination
            pageIndex={pagination.pageIndex}
            pageCount={pagination.pageCount}
            pageSize={pagination.pageSize}
            totalItems={items.length}
            onPageChange={pagination.setPageIndex}
            onPageSizeChange={pagination.setPageSize}
            hasMore={(data?.nextCursor ?? null) !== null}
            loadingMore={loadingMore}
            onLoadMore={() => void loadMore()}
          />
          </>
        )}
      </section>

      {datasetTrace === null ? null : (
        <TraceDatasetDialog
          trace={{
            id: datasetTrace.traceId,
            runName: datasetTrace.runName,
            appName: datasetTrace.appName ?? "unknown",
            promptVersion: datasetTrace.promptVersion ?? "unknown",
            evalCaseId: datasetTrace.evalCaseId,
            ingestState: datasetTrace.ingestState,
          }}
          onClose={() => setDatasetTrace(null)}
          onOpenDatasets={onOpenDatasets}
          onOpenEvaluations={onOpenEvaluations}
        />
      )}
    </div>
  );
}

function reasonLabel(
  reason: CandidateReason,
  t: ReturnType<typeof useI18n>["t"],
): string {
  return t(`candidates.${canonicalReason(reason)}` as TranslationKey);
}

function canonicalReason(reason: CandidateReason): string {
  switch (reason) {
    case "negative_feedback":
      return "negativeFeedback";
    case "review_open":
      return "reviewFollowup";
    case "runtime_failure":
      return "runtimeFailure";
    case "evaluation_failed":
      return "evaluationFailed";
    case "evaluation_blocked":
      return "cannotEvaluate";
  }
}

function message(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function formatScopeTimestamp(value: string): string {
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
