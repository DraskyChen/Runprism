import {
  Activity,
  Clock3,
  Gauge,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Wrench,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";

import type {
  SessionListResponse,
  SessionStatusCounts,
} from "@runprism/contracts";

import {
  formatCost,
  formatDuration,
  Metric,
} from "../traces/TracePrimitives.js";
import {
  DEFAULT_SESSION_FILTERS,
  fetchSessions,
  type SessionFilters,
  type SessionTimeRange,
} from "./api.js";
import { useI18n } from "../../i18n.js";
import { withProjectContext } from "../../shared/console-url.js";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { SelectField } from "@/components/ui/field";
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
import { Sheet } from "@/components/ui/sheet";
import { SessionSheet } from "./SessionPage.js";
import { TooltipHint } from "@/components/ui/tooltip";

export function SessionsPage({
  onOpenSession,
  onCloseSession,
  onOpenTrace,
  canViewContent,
  initialSessionId = null,
}: {
  onOpenSession: (sessionId: string) => void;
  onCloseSession: () => void;
  onOpenTrace: (traceId: string) => void;
  canViewContent: boolean;
  initialSessionId?: string | null;
}) {
  const { locale, t } = useI18n();
  const [search, setSearch] = useState("");
  const [data, setData] = useState<SessionListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [filters, setFilters] = useState<SessionFilters>(
    DEFAULT_SESSION_FILTERS,
  );
  const [showFilters, setShowFilters] = useState(false);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
    initialSessionId,
  );
  const [availableApps, setAvailableApps] = useState<string[]>([]);
  const [selectedSessionIds, setSelectedSessionIds] = useState<Set<string>>(
    () => new Set(),
  );

  useEffect(() => {
    setSelectedSessionId(initialSessionId);
  }, [initialSessionId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const timeout = window.setTimeout(() => {
      fetchSessions(search, filters)
        .then((next) => {
          if (active) {
            setData(next);
            setError(null);
            setSelectedSessionIds(new Set());
            setAvailableApps((current) =>
              [
                ...new Set([
                  ...current,
                  ...next.items.flatMap((session) => session.appNames),
                ]),
              ].sort(),
            );
          }
        })
        .catch((loadError: unknown) => {
          if (active) {
            setError(
              loadError instanceof Error
                ? loadError.message
                : "Unable to load sessions",
            );
          }
        })
        .finally(() => {
          if (active) {
            setLoading(false);
          }
        });
    }, search === "" ? 0 : 250);
    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [filters, refreshToken, search]);

  const items = data?.items ?? [];
  const totalRuns = items.reduce(
    (total, session) => total + session.traceCount,
    0,
  );
  const totalCost = items.reduce(
    (total, session) => total + session.totalCostMicros,
    0,
  );
  const selectedSessions = items.filter((session) =>
    selectedSessionIds.has(session.sessionId),
  );
  const pagination = useTablePagination(items.length, {
    resetKey: `${search}:${JSON.stringify(filters)}`,
  });
  const pageItems = items.slice(
    pagination.startIndex,
    pagination.endIndex,
  );
  const allSessionsSelected =
    items.length > 0 &&
    items.every((session) => selectedSessionIds.has(session.sessionId));
  const activeFilterCount = [
    filters.timeRange !== DEFAULT_SESSION_FILTERS.timeRange,
    filters.runStatus !== "all",
    filters.appName !== "",
    filters.hasToolErrors !== "all",
  ].filter(Boolean).length;
  const timeRangeLabel = {
    "24h": t("dashboard.last24"),
    "7d": t("dashboard.last7"),
    "30d": t("dashboard.last30"),
  }[filters.timeRange];
  const timeRangeOptions = (
    ["24h", "7d", "30d"] as const
  ).map((range) => ({
    value: range,
    label: {
      "24h": t("dashboard.last24"),
      "7d": t("dashboard.last7"),
      "30d": t("dashboard.last30"),
    }[range],
  }));
  const statusOptions = [
    { value: "all", label: t("sessions.allStatuses") },
    { value: "success", label: t("traceStatus.success") },
    { value: "failed", label: t("traceStatus.failed") },
    { value: "partial", label: t("traceStatus.partial") },
    { value: "cancelled", label: t("traceStatus.cancelled") },
    { value: "timeout", label: t("traceStatus.timeout") },
  ];
  const applicationOptions = [
    { value: "", label: t("sessions.allApplications") },
    ...availableApps.map((appName) => ({
      value: appName,
      label: appName,
    })),
  ];
  const toolErrorOptions = [
    { value: "all", label: t("sessions.anyToolErrorState") },
    { value: "true", label: t("sessions.withToolErrors") },
    { value: "false", label: t("sessions.withoutToolErrors") },
  ];

  const toggleSession = (sessionId: string, selected: boolean) => {
    setSelectedSessionIds((current) => {
      const next = new Set(current);
      if (selected) {
        next.add(sessionId);
      } else {
        next.delete(sessionId);
      }
      return next;
    });
  };

  const toggleAllSessions = (selected: boolean) => {
    setSelectedSessionIds(
      selected ? new Set(items.map((session) => session.sessionId)) : new Set(),
    );
  };

  const openSession = (sessionId: string) => {
    setSelectedSessionId(sessionId);
    onOpenSession(sessionId);
  };

  const closeSession = () => {
    setSelectedSessionId(null);
    onCloseSession();
  };

  return (
    <>
      <div className="page sessions-page">
      <div className="page-actions-only">
        <Button
          variant="outline"
          size="sm"
          type="button"
          onClick={() => setRefreshToken((current) => current + 1)}
          disabled={loading}
        >
          <RefreshCw size={14} />
          {loading ? t("sessions.refresh") : t("common.refresh")}
        </Button>
      </div>

      {error === null ? null : (
        <ErrorAlert message={error} />
      )}

      <section className="metrics-strip sessions-kpis">
        <Metric
          icon={<Activity size={16} />}
          label={t("sessions.count")}
          value={items.length.toLocaleString()}
          detail={timeRangeLabel}
        />
        <Metric
          icon={<Clock3 size={16} />}
          label={t("sessions.agentRuns")}
          value={totalRuns.toLocaleString()}
          detail={t("sessions.acrossLoaded")}
        />
        <Metric
          icon={<Gauge size={16} />}
          label={t("sessions.cost")}
          value={formatCost(totalCost)}
          detail={t("sessions.loaded")}
        />
        <Metric
          icon={<Wrench size={16} />}
          label={t("sessions.toolErrors")}
          value={items
            .reduce((total, session) => total + session.toolErrorCount, 0)
            .toLocaleString()}
          detail={t("sessions.loaded")}
        />
      </section>

      <div className="session-list-shell">
        <div className="session-directory-toolbar">
          <label className="search-field">
            <Search size={15} />
            <Input
              className="h-full border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("sessions.searchPlaceholder")}
              aria-label={t("sessions.search")}
            />
          </label>
          <Button
            variant={showFilters ? "secondary" : "outline"}
            size="sm"
            type="button"
            className="session-filter-trigger"
            aria-expanded={showFilters}
            aria-controls="session-filters"
            onClick={() => setShowFilters((current) => !current)}
          >
            <SlidersHorizontal size={14} />
            {t("sessions.filters")}
            {activeFilterCount > 0 ? (
              <span className="session-filter-count">
                {activeFilterCount}
              </span>
            ) : null}
          </Button>
          <span>
            {loading
              ? t("sessions.searching")
              : selectedSessions.length > 0
                ? `${t("sessions.selectedCount", {
                    count: selectedSessions.length,
                  })} · ${t("sessions.loadedCount", {
                    count: items.length,
                  })}`
                : t("sessions.loadedCount", { count: items.length })}
          </span>
        </div>

        <div
          className={`session-directory-layout ${
            showFilters ? "filters-open" : ""
          }`}
        >
          {showFilters ? (
            <aside
              className="session-filter-panel"
              id="session-filters"
              aria-label={t("sessions.filters")}
            >
              <div className="session-filter-heading">
                <strong>{t("sessions.filters")}</strong>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  type="button"
                  aria-label={t("sessions.hideFilters")}
                  onClick={() => setShowFilters(false)}
                >
                  <X size={14} />
                </Button>
              </div>
              <SelectField
                label={t("common.time")}
                value={filters.timeRange}
                options={timeRangeOptions}
                onValueChange={(value) =>
                  setFilters((current) => ({
                    ...current,
                    timeRange: value as SessionTimeRange,
                  }))
                }
              />
              <SelectField
                label={t("sessions.runStatus")}
                value={filters.runStatus}
                options={statusOptions}
                onValueChange={(value) =>
                  setFilters((current) => ({
                    ...current,
                    runStatus: value as SessionFilters["runStatus"],
                  }))
                }
              />
              <SelectField
                label={t("common.application")}
                value={filters.appName}
                options={applicationOptions}
                onValueChange={(value) =>
                  setFilters((current) => ({
                    ...current,
                    appName: value,
                  }))
                }
              />
              <SelectField
                label={t("sessions.toolErrors")}
                value={filters.hasToolErrors}
                options={toolErrorOptions}
                onValueChange={(value) =>
                  setFilters((current) => ({
                    ...current,
                    hasToolErrors: value as SessionFilters["hasToolErrors"],
                  }))
                }
              />
              <Button
                variant="ghost"
                size="sm"
                type="button"
                className="session-filter-reset"
                disabled={activeFilterCount === 0}
                onClick={() => setFilters(DEFAULT_SESSION_FILTERS)}
              >
                {t("sessions.resetFilters")}
              </Button>
            </aside>
          ) : null}

          <section className="session-directory">
            {!loading && items.length === 0 ? (
              <Empty className="rounded-none border-0">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Clock3 />
                  </EmptyMedia>
                  <EmptyTitle>{t("sessions.noneTitle")}</EmptyTitle>
                  <EmptyDescription>{t("sessions.noneBody")}</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <>
              <Table className="console-table session-table">
                <TableHeader>
                  <TableRow>
                    <TableHead className="session-select-cell">
                      <Checkbox
                        checked={allSessionsSelected}
                        onCheckedChange={(checked) =>
                          toggleAllSessions(checked === true)
                        }
                        aria-label={t("sessions.selectAll")}
                        disabled={items.length === 0}
                      />
                    </TableHead>
                    <TableHead>{t("shell.session")}</TableHead>
                    <TableHead>{t("traces.user")}</TableHead>
                    <TableHead>{t("traces.status")}</TableHead>
                    <TableHead>{t("sessions.runs")}</TableHead>
                    <TableHead>{t("sessions.duration")}</TableHead>
                    <TableHead>{t("traces.cost")}</TableHead>
                    <TableHead>{t("sessions.lastActivity")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageItems.map((session) => (
                    <TableRow
                      className={
                        selectedSessionIds.has(session.sessionId)
                          ? "selected"
                          : ""
                      }
                      key={session.sessionId}
                    >
                      <TableCell className="session-select-cell">
                        <Checkbox
                          checked={selectedSessionIds.has(session.sessionId)}
                          onCheckedChange={(checked) =>
                            toggleSession(session.sessionId, checked === true)
                          }
                          aria-label={t("sessions.selectOne", {
                            name: session.sessionId,
                          })}
                        />
                      </TableCell>
                      <TableCell>
                        <Button
                          asChild
                          variant="link"
                          className="session-table-name"
                        >
                          <a
                            href={withProjectContext(
                              `/console?view=session&sessionId=${encodeURIComponent(session.sessionId)}`,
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
                              openSession(session.sessionId);
                            }}
                          >
                            <span>
                              <strong>{session.sessionId}</strong>
                              <small>
                                {session.appNames.join(", ") ||
                                  t("sessions.unknownApplication")}
                              </small>
                            </span>
                          </a>
                        </Button>
                      </TableCell>
                      <TableCell className="session-user-cell">
                        <TooltipHint content={session.userId}>
                          <span className="session-user-id">
                            {session.userId ?? "—"}
                          </span>
                        </TooltipHint>
                      </TableCell>
                      <TableCell>
                        <SessionStatusCounts counts={session.statusCounts} />
                      </TableCell>
                      <TableCell>{session.traceCount}</TableCell>
                      <TableCell>
                        {formatDuration(session.durationMs ?? 0)}
                      </TableCell>
                      <TableCell>
                        {formatCost(session.totalCostMicros)}
                      </TableCell>
                      <TableCell>
                        {formatDateTime(session.lastEndedAt, locale)}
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
              />
              </>
            )}
          </section>
        </div>
      </div>
      </div>

      <Sheet
        open={selectedSessionId !== null}
        onOpenChange={(open) => {
          if (!open) {
            closeSession();
          }
        }}
      >
        {selectedSessionId === null ? null : (
          <SessionSheet
            sessionId={selectedSessionId}
            onOpenTrace={onOpenTrace}
            canViewContent={canViewContent}
          />
        )}
      </Sheet>
    </>
  );
}

function SessionStatusCounts({ counts }: { counts: SessionStatusCounts }) {
  const { t } = useI18n();
  const visible = (
    ["success", "failed", "partial", "timeout"] as const
  ).filter((status) => counts[status] > 0);
  return (
    <span className="session-table-statuses">
      {visible.length === 0 ? (
        <span className="unknown">{t("common.unknown")}</span>
      ) : (
        visible.map((status) => (
          <span className={status} key={status}>
            {counts[status]}{" "}
            {t(`traceStatus.${status}` as
              | "traceStatus.success"
              | "traceStatus.failed"
              | "traceStatus.partial"
              | "traceStatus.timeout")}
          </span>
        ))
      )}
    </span>
  );
}

function formatDateTime(
  value: string | null,
  locale: "en" | "zh-CN",
): string {
  if (value === null) {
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
