import {
  Activity,
  Braces,
  Clock3,
  Database,
  FlaskConical,
  Inbox,
  LayoutDashboard,
  LayoutList,
  LockKeyhole,
  LogIn,
  LogOut,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { BrandLogo } from "./BrandLogo.js";
import { CandidatesPage } from "./features/candidates/CandidatesPage.js";
import {
  healthLabel,
  useServerHealth,
} from "./features/health/useServerHealth.js";
import {
  DatasetsPage,
  type DatasetSelection,
} from "./features/datasets/DatasetsPage.js";
import { EvaluationsPage } from "./features/evaluations/EvaluationsPage.js";
import {
  DashboardPage,
} from "./features/metrics/DashboardPage.js";
import type {
  DashboardDrilldown,
} from "./features/metrics/model.js";
import { OperationsPage } from "./features/operations/OperationsPage.js";
import { PromptsPage } from "./features/prompts/PromptsPage.js";
import { SessionPage } from "./features/sessions/SessionPage.js";
import { SessionsPage } from "./features/sessions/SessionsPage.js";
import { TraceDetailPage } from "./features/traces/TraceDetailPage.js";
import { TraceListPage } from "./features/traces/TraceListPage.js";
import { useTraceExplorer } from "./features/traces/useTraceExplorer.js";
import {
  DEFAULT_FILTERS,
  type TraceFilters,
} from "./features/traces/model.js";

type Theme = "light" | "dark";
type ConsolePage =
  | "dashboards"
  | "traces"
  | "session"
  | "sessions"
  | "operations"
  | "evaluations"
  | "candidates"
  | "prompts"
  | "datasets";

export function Console() {
  const health = useServerHealth();
  const [initial] = useState(readInitialConsoleState);
  const explorer = useTraceExplorer(initial.filters);
  const authError = new URLSearchParams(window.location.search).get(
    "authError",
  );
  const [page, setPage] = useState<ConsolePage>(initial.page);
  const [sessionId, setSessionId] = useState<string | null>(
    initial.sessionId ?? null,
  );
  const [sessionSource, setSessionSource] = useState<
    "sessions" | "traces"
  >("sessions");
  const [datasetTarget, setDatasetTarget] =
    useState<DatasetSelection | null>(null);
  const [evaluationTarget, setEvaluationTarget] = useState<{
    datasetId: string;
    revisionId: string;
  } | null>(null);
  const initialTraceOpened = useRef(false);
  const [theme, setTheme] = useState<Theme>(() =>
    window.localStorage.getItem("runprism-theme") === "dark" ? "dark" : "light",
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem("runprism-theme", theme);
  }, [theme]);

  useEffect(() => {
    if (
      initialTraceOpened.current ||
      explorer.authLoading ||
      explorer.me === null ||
      initial.page !== "traces" ||
      initial.traceId === undefined
    ) {
      return;
    }
    initialTraceOpened.current = true;
    void explorer.openTraceById(initial.traceId);
  }, [explorer.authLoading, explorer.me, initial]);

  useEffect(() => {
    if (
      explorer.authLoading ||
      explorer.me !== null ||
      authError !== null
    ) {
      return;
    }
    const current = new URL(window.location.href);
    const returnTo = `${current.pathname}${current.search}${current.hash}`;
    window.location.replace(
      `/auth/login?returnTo=${encodeURIComponent(returnTo)}`,
    );
  }, [authError, explorer.authLoading, explorer.me]);

  const me = explorer.me;
  if (explorer.authLoading) {
    return <AuthLoading />;
  }
  if (me === null) {
    return authError === null ? (
      <AuthLoading />
    ) : (
      <AuthRequired error={authError} />
    );
  }

  return (
    <div className="console-shell">
      <aside className="sidebar">
        <BrandLogo className="console-brand" />

        <nav className="side-nav" aria-label="Main navigation">
          <NavSection label="Observe">
            <NavItem
              active={page === "dashboards"}
              icon={<LayoutDashboard size={16} />}
              label="Dashboards"
              onClick={() => {
                setPage("dashboards");
                explorer.closeTrace();
                updateConsoleUrl("dashboards");
              }}
            />
            <NavItem
              active={page === "traces"}
              icon={<LayoutList size={16} />}
              label="Traces"
              onClick={() => {
                setPage("traces");
                explorer.closeTrace();
                updateConsoleUrl("traces");
              }}
            />
            <NavItem
              active={page === "sessions" || page === "session"}
              icon={<Clock3 size={16} />}
              label="Sessions"
              onClick={() => {
                setPage("sessions");
                explorer.closeTrace();
                updateConsoleUrl("sessions");
              }}
            />
            <NavItem
              active={page === "operations"}
              icon={<ShieldCheck size={16} />}
              label="Operations"
              onClick={() => {
                setPage("operations");
                explorer.closeTrace();
                updateConsoleUrl("operations");
              }}
            />
            <NavItem
              active={page === "evaluations"}
              icon={<FlaskConical size={16} />}
              label="Evaluation"
              onClick={() => {
                setEvaluationTarget(null);
                setPage("evaluations");
                explorer.closeTrace();
                updateConsoleUrl("evaluations");
              }}
            />
          </NavSection>
          <NavSection label="Manage">
            <NavItem
              active={page === "prompts"}
              icon={<Braces size={16} />}
              label="Prompts"
              onClick={() => {
                setPage("prompts");
                explorer.closeTrace();
                updateConsoleUrl("prompts");
              }}
            />
            <NavItem
              active={page === "candidates"}
              icon={<Inbox size={16} />}
              label="Candidates"
              onClick={() => {
                setPage("candidates");
                explorer.closeTrace();
                updateConsoleUrl("candidates");
              }}
            />
            <NavItem
              active={page === "datasets"}
              icon={<Database size={16} />}
              label="Datasets"
              onClick={() => {
                setDatasetTarget(null);
                setPage("datasets");
                explorer.closeTrace();
                updateConsoleUrl("datasets");
              }}
            />
          </NavSection>
        </nav>

        <div className="sidebar-bottom">
          <div className="workspace-card">
            <span className="workspace-avatar">
              {me.displayName.slice(0, 2).toUpperCase()}
            </span>
            <div>
              <strong>{me.displayName}</strong>
              <small>{me.role} workspace</small>
            </div>
          </div>
          <div className="service-state">
            <span className={`service-dot ${health.state}`} />
            <div>
              <strong>{healthLabel(health)}</strong>
              <small>Contract {health.schemaVersion ?? "—"}</small>
            </div>
          </div>
        </div>
      </aside>

      <main className="console-content">
        <header className="console-topbar">
          <div className="breadcrumb">
            <span>Runprism</span>
            <span>/</span>
            <strong>
              {page === "dashboards"
                ? "Dashboards"
                : page === "operations"
                  ? "Operations"
                  : page === "evaluations"
                    ? "Evaluation Workbench"
                    : page === "candidates"
                      ? "Candidates"
                    : page === "session"
                      ? "Session"
                    : page === "prompts"
                      ? "Prompts"
                    : page === "sessions"
                      ? "Sessions"
                    : page === "datasets"
                      ? "Datasets"
                      : explorer.selectedTraceId === null
                        ? "Traces"
                        : explorer.selectedTrace?.runName ?? "Trace detail"}
            </strong>
          </div>
          <div className="topbar-actions">
            <span className="demo-badge">{me.role}</span>
            <span className="demo-badge">
              {explorer.loadError === null ? "Live data" : "API error"}
            </span>
            <button
              className="icon-button"
              type="button"
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
              onClick={() => setTheme(theme === "light" ? "dark" : "light")}
            >
              {theme === "light" ? <Moon size={16} /> : <Sun size={16} />}
            </button>
            {page === "traces" && explorer.selectedTraceId === null ? (
              <button
                className="button secondary compact"
                type="button"
                onClick={() => void explorer.refresh()}
                disabled={explorer.loading}
              >
                <RefreshCw size={14} />
                {explorer.loading ? "Loading" : "Refresh"}
              </button>
            ) : null}
            <button
              className="icon-button"
              type="button"
              aria-label="Sign out"
              title="Sign out"
              onClick={() => void signOut()}
            >
              <LogOut size={16} />
            </button>
          </div>
        </header>

        {page === "dashboards" ? (
          <DashboardPage
            onDrilldown={(drilldown) => {
              setPage("traces");
              explorer.closeTrace();
              const filters = traceFiltersFromDrilldown(drilldown);
              explorer.replaceFilters(filters);
              updateConsoleUrl("traces", filters);
            }}
          />
        ) : page === "operations" ? (
          <OperationsPage />
        ) : page === "sessions" ? (
          <SessionsPage
            onOpenSession={(nextSessionId) => {
              setSessionId(nextSessionId);
              setSessionSource("sessions");
              setPage("session");
              updateConsoleUrl(
                "session",
                undefined,
                undefined,
                nextSessionId,
              );
            }}
          />
        ) : page === "session" ? (
          <SessionPage
            sessionId={sessionId ?? ""}
            backLabel={
              sessionSource === "sessions" ? "Back to sessions" : "Back to traces"
            }
            onOpenTrace={(traceId) => {
              setPage("traces");
              void explorer.openTraceById(traceId);
              updateConsoleUrl("traces", explorer.filters, traceId);
            }}
            onBack={() => {
              setPage(sessionSource);
              updateConsoleUrl(
                sessionSource,
                sessionSource === "traces" ? explorer.filters : undefined,
              );
            }}
          />
        ) : page === "candidates" ? (
          <CandidatesPage
            canManage={canManage(me.role)}
            onOpenTrace={(traceId) => {
              setPage("traces");
              void explorer.openTraceById(traceId);
              updateConsoleUrl("traces", explorer.filters, traceId);
            }}
            onOpenDatasets={() => {
              setDatasetTarget(null);
              setPage("datasets");
              explorer.closeTrace();
              updateConsoleUrl("datasets");
            }}
            onOpenEvaluations={(selection) => {
              setEvaluationTarget(selection);
              setPage("evaluations");
              explorer.closeTrace();
              updateConsoleUrl("evaluations");
            }}
          />
        ) : page === "datasets" ? (
          <DatasetsPage
            canManage={canManage(me.role)}
            initialSelection={datasetTarget}
            onEvaluateRevision={(selection) => {
              setEvaluationTarget(selection);
              setPage("evaluations");
              explorer.closeTrace();
              updateConsoleUrl("evaluations");
            }}
          />
        ) : page === "prompts" ? (
          <PromptsPage
            canManage={canManage(me.role)}
            onOpenPrompt={(promptVersion) => {
              const filters = {
                ...explorer.filters,
                promptVersion,
                timeRange: "30d" as const,
                startedAfter: undefined,
                startedBefore: undefined,
              };
              setPage("traces");
              explorer.closeTrace();
              explorer.replaceFilters(filters);
              updateConsoleUrl("traces", filters);
            }}
          />
        ) : page === "evaluations" ? (
          <EvaluationsPage
            canManage={canManage(me.role)}
            canJudge={me.role === "admin"}
            initialDatasetId={evaluationTarget?.datasetId}
            initialRevisionId={evaluationTarget?.revisionId}
            onOpenTrace={(traceId) => {
              setPage("traces");
              void explorer.openTraceById(traceId);
              updateConsoleUrl("traces", explorer.filters, traceId);
            }}
            onOpenDatasetItem={(selection) => {
              setDatasetTarget(selection);
              setPage("datasets");
              explorer.closeTrace();
              updateConsoleUrl("datasets");
            }}
          />
        ) : explorer.selectedTraceId === null ? (
          <TraceListPage
            traces={explorer.traces}
            filters={explorer.filters}
            setFilter={explorer.setFilter}
            onOpenTrace={(trace) => {
              void explorer.openTrace(trace);
              updateConsoleUrl("traces", explorer.filters, trace.id);
            }}
            loading={explorer.loading}
            loadingMore={explorer.loadingMore}
            hasMore={explorer.nextCursor !== null}
            onLoadMore={() => void explorer.loadMore()}
            error={explorer.loadError}
            onOpenDatasets={(selection) => {
              setDatasetTarget({
                datasetId: selection.datasetId,
                revisionId: selection.revisionId,
              });
              setPage("datasets");
              explorer.closeTrace();
              updateConsoleUrl("datasets");
            }}
            onOpenEvaluations={(selection) => {
              setEvaluationTarget(selection);
              setPage("evaluations");
              explorer.closeTrace();
              updateConsoleUrl("evaluations");
            }}
          />
        ) : explorer.detailLoading || explorer.selectedTrace === null ? (
          <DetailLoading />
        ) : (
          <TraceDetailPage
            trace={explorer.selectedTrace}
            selectedSpan={explorer.selectedSpan}
            inspectorTab={explorer.inspectorTab}
            onSelectSpan={(span) => explorer.selectSpan(span.id)}
            onInspectorTab={explorer.setInspectorTab}
            onBack={() => {
              explorer.closeTrace();
              updateConsoleUrl("traces", explorer.filters);
            }}
            me={me}
            reviewSubmitting={explorer.reviewSubmitting}
            onSubmitReview={explorer.submitReview}
            onOpenDatasets={() => {
              setPage("datasets");
              explorer.closeTrace();
              updateConsoleUrl("datasets");
            }}
            onOpenEvaluations={(selection) => {
              setEvaluationTarget(selection);
              setPage("evaluations");
              explorer.closeTrace();
              updateConsoleUrl("evaluations");
            }}
            onOpenSession={(nextSessionId) => {
              setSessionId(nextSessionId);
              setSessionSource("traces");
              setPage("session");
              explorer.closeTrace();
              updateConsoleUrl(
                "session",
                undefined,
                undefined,
                nextSessionId,
              );
            }}
            error={explorer.loadError}
          />
        )}
      </main>
    </div>
  );
}

function AuthLoading() {
  return (
    <div className="auth-state">
      <Activity size={22} />
      <strong>Checking your Runprism session…</strong>
      <span>Human identity is separate from SDK ingest credentials.</span>
    </div>
  );
}

function AuthRequired({ error }: { error: string | null }) {
  return (
    <div className="auth-state">
      <ShieldCheck size={23} />
      <strong>Sign in to inspect traces</strong>
      <span>
        {error === null
          ? "Trace metadata and captured content use role-based access."
          : "SSO sign-in did not complete. Please try again."}
      </span>
      <a className="button primary" href="/auth/login?returnTo=/console">
        <LogIn size={15} />
        Continue with SSO
      </a>
    </div>
  );
}

function DetailLoading() {
  return (
    <div className="trace-detail-page">
      <div className="detail-loading" aria-live="polite">
        <Activity size={20} />
        <strong>Loading trace detail…</strong>
        <span>Resolving spans, review history, and permitted content.</span>
      </div>
    </div>
  );
}

async function signOut(): Promise<void> {
  await fetch("/auth/logout", {
    method: "POST",
    credentials: "same-origin",
  });
  window.location.assign("/console");
}

function traceFiltersFromDrilldown(
  drilldown: DashboardDrilldown,
): TraceFilters {
  return {
    ...DEFAULT_FILTERS,
    timeRange: "custom",
    startedAfter: drilldown.startedAfter,
    startedBefore: drilldown.startedBefore,
    status:
      drilldown.status === "success" ||
      drilldown.status === "failed" ||
      drilldown.status === "partial" ||
      drilldown.status === "cancelled" ||
      drilldown.status === "timeout"
        ? drilldown.status
        : "all",
    hasErrors: drilldown.hasErrors ?? "all",
    environment: drilldown.environment ?? "all",
    appName: drilldown.appName ?? "",
    taskType: drilldown.taskType ?? "",
    model: drilldown.model ?? "",
    promptVersion: drilldown.promptVersion ?? "",
    serviceVersion: drilldown.serviceVersion ?? "",
  };
}

function readInitialConsoleState(): {
  page: ConsolePage;
  filters: TraceFilters;
  traceId?: string;
  sessionId?: string;
} {
  const params = new URLSearchParams(window.location.search);
  const view = params.get("view");
  const page: ConsolePage =
    view === "dashboards" ||
    view === "operations" ||
    view === "session" ||
    view === "sessions" ||
    view === "evaluations" ||
    view === "candidates" ||
    view === "prompts" ||
    view === "datasets"
      ? view
      : "traces";
  const startedAfter = params.get("startedAfter");
  const startedBefore = params.get("startedBefore");
  return {
    page,
    ...(params.get("traceId") === null
      ? {}
      : { traceId: params.get("traceId") as string }),
    ...(params.get("sessionId") === null
      ? {}
      : { sessionId: params.get("sessionId") as string }),
    filters: {
      ...DEFAULT_FILTERS,
      ...(startedAfter === null
        ? {}
        : {
            timeRange: "custom" as const,
            startedAfter,
            startedBefore: startedBefore ?? undefined,
          }),
      ...(params.get("status") === null
        ? {}
        : { status: params.get("status") as TraceFilters["status"] }),
      ...(params.get("environment") === null
        ? {}
        : { environment: params.get("environment") ?? "all" }),
      ...(params.get("appName") === null
        ? {}
        : { appName: params.get("appName") ?? "" }),
      ...(params.get("taskType") === null
        ? {}
        : { taskType: params.get("taskType") ?? "" }),
      ...(params.get("model") === null
        ? {}
        : { model: params.get("model") ?? "" }),
      ...(params.get("promptVersion") === null
        ? {}
        : { promptVersion: params.get("promptVersion") ?? "" }),
      ...(params.get("serviceVersion") === null
        ? {}
        : { serviceVersion: params.get("serviceVersion") ?? "" }),
      ...(params.get("hasErrors") === "true" ||
      params.get("hasErrors") === "false"
        ? { hasErrors: params.get("hasErrors") as "true" | "false" }
        : {}),
    },
  };
}

function canManage(role: "viewer" | "reviewer" | "admin"): boolean {
  return role === "reviewer" || role === "admin";
}

function updateConsoleUrl(
  page: ConsolePage,
  filters?: TraceFilters,
  traceId?: string,
  sessionId?: string,
): void {
  const params = new URLSearchParams({ view: page });
  if (traceId !== undefined) {
    params.set("traceId", traceId);
  }
  if (sessionId !== undefined) {
    params.set("sessionId", sessionId);
  }
  if (filters !== undefined) {
    if (filters.startedAfter !== undefined) {
      params.set("startedAfter", filters.startedAfter);
    }
    if (filters.startedBefore !== undefined) {
      params.set("startedBefore", filters.startedBefore);
    }
    if (filters.status !== "all") {
      params.set("status", filters.status);
    }
    if (filters.environment !== "all") {
      params.set("environment", filters.environment);
    }
    setText(params, "appName", filters.appName);
    setText(params, "taskType", filters.taskType);
    setText(params, "model", filters.model);
    setText(params, "promptVersion", filters.promptVersion);
    setText(params, "serviceVersion", filters.serviceVersion);
    if (filters.hasErrors !== "all") {
      params.set("hasErrors", filters.hasErrors);
    }
  }
  window.history.pushState({}, "", `/console?${params.toString()}`);
}

function setText(
  params: URLSearchParams,
  key: string,
  value: string,
): void {
  if (value.trim() !== "") {
    params.set(key, value.trim());
  }
}

function NavSection({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="nav-section">
      <span>{label}</span>
      {children}
    </div>
  );
}

function NavItem({
  icon,
  label,
  active = false,
  disabled = false,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick?: () => void;
}) {
  if (disabled) {
    return (
      <button
        className="side-nav-item disabled"
        type="button"
        disabled
        title="Available in a later milestone"
      >
        {icon}
        <span>{label}</span>
        <LockKeyhole size={12} />
      </button>
    );
  }

  return (
    <button
      className={`side-nav-item ${active ? "active" : ""}`}
      type="button"
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
