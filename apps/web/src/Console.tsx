import {
  Activity,
  Braces,
  Check,
  ChevronsUpDown,
  CircleAlert,
  Clock3,
  Compass,
  Database,
  FileCheck2,
  FlaskConical,
  FolderKanban,
  Inbox,
  LayoutDashboard,
  LayoutList,
  Languages,
  ListChecks,
  LockKeyhole,
  LogIn,
  LogOut,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Sun,
} from "lucide-react";
import {
  type CSSProperties,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ProjectSummary } from "@runprism/contracts";
import { DEFAULT_PROJECT_ID } from "@runprism/contracts";

import { BrandLogo } from "./BrandLogo.js";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipHint,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Sheet } from "@/components/ui/sheet";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  CandidatesPage,
  type CandidateFilter,
  type CandidateScope,
} from "./features/candidates/CandidatesPage.js";
import {
  DatasetsPage,
  type DatasetSelection,
} from "./features/datasets/DatasetsPage.js";
import {
  EvaluatorsPage,
  ExperimentsPage,
} from "./features/evaluations/EvaluationsPage.js";
import { IssuesPage } from "./features/issues/IssuesPage.js";
import {
  DashboardPage,
} from "./features/metrics/DashboardPage.js";
import type {
  DashboardDrilldown,
  DashboardFilters,
} from "./features/metrics/model.js";
import {
  OperationsPage,
} from "./features/operations/OperationsPage.js";
import { OverviewPage } from "./features/overview/OverviewPage.js";
import { PromptsPage } from "./features/prompts/PromptsPage.js";
import { ReplayPage, type ReplaySeed } from "./features/replay/ReplayPage.js";
import { ReportsPage } from "./features/reports/ReportsPage.js";
import { fetchProjects } from "./features/projects/api.js";
import { SessionsPage } from "./features/sessions/SessionsPage.js";
import { SessionSheet } from "./features/sessions/SessionPage.js";
import {
  SettingsPanel,
  type SettingsSection,
} from "./features/settings/SettingsPanel.js";
import { TraceDetailSheet } from "./features/traces/TraceDetailSheet.js";
import { TraceListPage } from "./features/traces/TraceListPage.js";
import { useTraceExplorer } from "./features/traces/useTraceExplorer.js";
import {
  DEFAULT_FILTERS,
  type TraceFilters,
  type TraceSpanView,
  type TraceView,
} from "./features/traces/model.js";
import { useI18n } from "./i18n.js";
import {
  buildProjectSwitchUrl,
  DEFAULT_RUN_SCOPE,
  type FrozenTimeWindow,
  type RunScope,
} from "./shared/console-url.js";
import { useTheme } from "next-themes";

type ConsolePage =
  | "overview"
  | "issues"
  | "dashboards"
  | "traces"
  | "session"
  | "sessions"
  | "operations"
  | "evaluators"
  | "experiments"
  | "reports"
  | "replay"
  | "candidates"
  | "prompts"
  | "datasets";

export function Console() {
  const { locale, setLocale, t } = useI18n();
  const [initial] = useState(readInitialConsoleState);
  const explorer = useTraceExplorer(initial.filters);
  const authError = new URLSearchParams(window.location.search).get(
    "authError",
  );
  const signedOut =
    new URLSearchParams(window.location.search).get("signedOut") === "1";
  const [page, setPage] = useState<ConsolePage>(initial.page);
  const projectId = initial.projectId;
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [runScope, setRunScope] = useState<RunScope>(initial.runScope);
  const [dashboardTarget, setDashboardTarget] = useState<{
    key: number;
    filters: Partial<DashboardFilters>;
    fixedWindow?: { startedAfter?: string; startedBefore?: string };
  }>({
    key: 0,
    filters: {
      environment: initial.runScope.environment,
      appName: initial.runScope.appName,
      serviceVersion: initial.runScope.serviceVersion,
      timeRange:
        initial.runScope.timeRange === "7d" ||
        initial.runScope.timeRange === "30d"
          ? initial.runScope.timeRange
          : "24h",
    },
    ...(initial.runScope.startedAfter !== undefined &&
    initial.runScope.startedBefore !== undefined
      ? {
          fixedWindow: {
            startedAfter: initial.runScope.startedAfter,
            startedBefore: initial.runScope.startedBefore,
          },
        }
      : {}),
  });
  const [candidateTarget, setCandidateTarget] = useState<{
    key: number;
    filter: CandidateFilter;
    scope: CandidateScope;
  }>({
    key: 0,
    filter: initial.candidateFilter,
    scope: initial.candidateScope,
  });
  const [lastSelectedTraceId, setLastSelectedTraceId] = useState<string | null>(
    initial.traceId ?? null,
  );
  const [sessionId, setSessionId] = useState<string | null>(
    initial.sessionId ?? null,
  );
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(
    initial.issueId ?? null,
  );
  const [selectedReportId, setSelectedReportId] = useState<string | null>(
    initial.reportId ?? null,
  );
  const [datasetTarget, setDatasetTarget] =
    useState<DatasetSelection | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(initial.settingsOpen);
  const [settingsSection, setSettingsSection] =
    useState<SettingsSection>("capture");
  const [replaySeed, setReplaySeed] = useState<ReplaySeed | null>(null);
  const [replayConfigVersion, setReplayConfigVersion] = useState(0);
  const openReplayFromSpan = (trace: TraceView, span: TraceSpanView) => {
    setReplaySeed({
      traceId: trace.id,
      spanId: span.id,
      spanName: span.name,
      runName: trace.runName,
      historicalModel:
        span.metadata["gen_ai.response.model"] ??
        span.metadata["gen_ai.request.model"] ??
        trace.model,
      promptVersion: trace.promptVersion,
      historicalLatencyMs: span.latencyMs,
      historicalInputTokens: span.inputTokens ?? null,
      historicalOutputTokens: span.outputTokens ?? null,
      historicalCostMicros: span.costMicros ?? null,
      historicalInput: span.input,
      historicalOutput: span.output,
    });
    setPage("replay");
    explorer.closeTrace();
    updateConsoleUrl("replay");
  };
  const [evaluationTarget, setEvaluationTarget] = useState<{
    datasetId: string;
    revisionId: string;
  } | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    readSidebarCollapsed,
  );
  const initialTraceOpened = useRef(false);
  const { resolvedTheme, setTheme } = useTheme();
  const theme = resolvedTheme ?? "light";
  const currentProject =
    projects.find((project) => project.projectId === projectId) ?? null;

  useEffect(() => {
    if (explorer.me === null) {
      return;
    }
    let active = true;
    fetchProjects()
      .then((items) => {
        if (active) {
          setProjects(items);
        }
      })
      .catch(() => {
        if (active) {
          setProjects([]);
        }
      });
    return () => {
      active = false;
    };
  }, [explorer.me]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (
      initialTraceOpened.current ||
      explorer.authLoading ||
      explorer.me === null ||
      initial.traceId === undefined
    ) {
      return;
    }
    initialTraceOpened.current = true;
    setLastSelectedTraceId(initial.traceId);
    void explorer.openTraceById(initial.traceId);
  }, [explorer.authLoading, explorer.me, initial]);

  useEffect(() => {
    const handlePopState = () => {
      const next = readInitialConsoleState();
      setPage(next.page);
      setSettingsOpen(next.settingsOpen);
      setRunScope(next.runScope);
      setSessionId(next.sessionId ?? null);
      setSelectedIssueId(next.issueId ?? null);
      setSelectedReportId(next.reportId ?? null);
      explorer.replaceFilters(next.filters);
      setCandidateTarget((prev) => ({
        key: prev.key + 1,
        filter: next.candidateFilter,
        scope: next.candidateScope,
      }));
      if (next.traceId !== undefined) {
        setLastSelectedTraceId(next.traceId);
        void explorer.openTraceById(next.traceId);
      } else {
        explorer.closeTrace();
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [explorer]);

  useEffect(() => {
    if (
      explorer.authLoading ||
      explorer.me !== null ||
      authError !== null ||
      signedOut
    ) {
      return;
    }
    const current = new URL(window.location.href);
    const returnTo = `${current.pathname}${current.search}${current.hash}`;
    window.location.replace(
      `/auth/login?returnTo=${encodeURIComponent(returnTo)}`,
    );
  }, [authError, explorer.authLoading, explorer.me, signedOut]);

  const me = explorer.me;
  if (explorer.authLoading) {
    return <AuthLoading />;
  }
  if (me === null) {
    return authError === null && !signedOut ? (
      <AuthLoading />
    ) : (
      <AuthRequired error={authError} signedOut={signedOut} />
    );
  }
  const roleLabel = t(`role.${me.role}`);

  return (
    <SidebarProvider
      className="console-shell"
      open={!sidebarCollapsed}
      onOpenChange={(open) => {
        setSidebarCollapsed(!open);
        storeSidebarCollapsed(!open);
      }}
      style={
        {
          "--sidebar-width": "14rem",
          "--sidebar-width-icon": "4.25rem",
        } as CSSProperties
      }
      data-page={page}
      data-detail={
        explorer.selectedTraceId !== null
          ? "true"
          : undefined
      }
    >
      <Sidebar
        id="console-sidebar"
        collapsible="icon"
        className="console-sidebar"
      >
        <SidebarHeader className="console-sidebar-header">
          <BrandLogo className="console-brand" />
        </SidebarHeader>
        <SidebarContent className="console-sidebar-content">
          <nav
            className="console-sidebar-nav"
            aria-label={t("shell.mainNavigation")}
          >
          <NavSection label={t("nav.overviewGroup")}>
            <NavItem
              active={page === "overview"}
              icon={<Compass size={16} />}
              label={t("nav.overview")}
              onClick={() => {
                setPage("overview");
                explorer.closeTrace();
                updateConsoleUrl("overview", { runScope });
              }}
            />
            <NavItem
              active={page === "issues"}
              icon={<CircleAlert size={16} />}
              label={t("nav.issues")}
              onClick={() => {
                setSelectedIssueId(null);
                setPage("issues");
                explorer.closeTrace();
                updateConsoleUrl("issues", { runScope });
              }}
            />
          </NavSection>
          <NavSection label={t("nav.observe")}>
            <NavItem
              active={page === "dashboards"}
              icon={<LayoutDashboard size={16} />}
              label={t("nav.dashboards")}
              onClick={() => {
                setPage("dashboards");
                explorer.closeTrace();
                updateConsoleUrl("dashboards", { runScope });
              }}
            />
            <NavItem
              active={page === "traces"}
              icon={<LayoutList size={16} />}
              label={t("nav.traces")}
              onClick={() => {
                setPage("traces");
                explorer.closeTrace();
                updateConsoleUrl("traces", { filters: explorer.filters });
              }}
            />
            <NavItem
              active={page === "sessions" || page === "session"}
              icon={<Clock3 size={16} />}
              label={t("nav.sessions")}
              onClick={() => {
                setPage("sessions");
                explorer.closeTrace();
                updateConsoleUrl("sessions");
              }}
            />
            <NavItem
              active={page === "operations"}
              icon={<ShieldCheck size={16} />}
              label={t("nav.operations")}
              onClick={() => {
                setPage("operations");
                explorer.closeTrace();
                updateConsoleUrl("operations");
              }}
            />
          </NavSection>
          <NavSection label={t("nav.evaluate")}>
            <NavItem
              active={page === "evaluators"}
              icon={<ListChecks size={16} />}
              label={t("nav.evaluators")}
              onClick={() => {
                setPage("evaluators");
                explorer.closeTrace();
                updateConsoleUrl("evaluators");
              }}
            />
            <NavItem
              active={page === "experiments"}
              icon={<FlaskConical size={16} />}
              label={t("nav.experiments")}
              onClick={() => {
                setEvaluationTarget(null);
                setPage("experiments");
                explorer.closeTrace();
                updateConsoleUrl("experiments");
              }}
            />
            <NavItem
              active={page === "reports"}
              icon={<FileCheck2 size={16} />}
              label={t("nav.reports")}
              onClick={() => {
                setSelectedReportId(null);
                setPage("reports");
                explorer.closeTrace();
                updateConsoleUrl("reports");
              }}
            />
          </NavSection>
          <NavSection label={t("nav.manage")}>
            <NavItem
              active={page === "replay"}
              icon={<Play size={16} />}
              label={t("nav.replay")}
              onClick={() => {
                setPage("replay");
                explorer.closeTrace();
                updateConsoleUrl("replay");
              }}
            />
            <NavItem
              active={page === "prompts"}
              icon={<Braces size={16} />}
              label={t("nav.prompts")}
              onClick={() => {
                setPage("prompts");
                explorer.closeTrace();
                updateConsoleUrl("prompts");
              }}
            />
            <NavItem
              active={page === "candidates"}
              icon={<Inbox size={16} />}
              label={t("nav.candidates")}
              onClick={() => {
                setPage("candidates");
                explorer.closeTrace();
                updateConsoleUrl("candidates");
              }}
            />
            <NavItem
              active={page === "datasets"}
              icon={<Database size={16} />}
              label={t("nav.datasets")}
              onClick={() => {
                setDatasetTarget(null);
                setPage("datasets");
                explorer.closeTrace();
                updateConsoleUrl("datasets");
              }}
            />
          </NavSection>
          </nav>
        </SidebarContent>

        <SidebarFooter className="sidebar-bottom">
          <DropdownMenu>
            <TooltipHint
              content={sidebarCollapsed ? me.displayName : undefined}
              side="right"
            >
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  className="workspace-card"
                  type="button"
                  aria-label={me.displayName}
                >
                  <WorkspaceAvatar
                    avatarUrl={me.avatarUrl}
                    displayName={me.displayName}
                  />
                  <div>
                    <strong>{me.displayName}</strong>
                    <small>
                      {roleLabel} ·{" "}
                      {currentProject?.name ?? t("shell.workspace")}
                    </small>
                  </div>
                  <ChevronsUpDown size={14} className="account-chevron" />
                </Button>
              </DropdownMenuTrigger>
            </TooltipHint>
            <DropdownMenuContent
              side="top"
              align="start"
              sideOffset={8}
              className="workspace-menu"
            >
              <DropdownMenuLabel className="workspace-menu-label">
                <strong>{me.displayName}</strong>
                <span>{me.email ?? roleLabel}</span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => {
                  setSettingsOpen(true);
                }}
              >
                <Settings2 size={15} />
                <span>{t("nav.settings")}</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => void signOut()}
              >
                <LogOut size={15} />
                <span>{t("shell.signOut")}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>

      <SidebarInset className="console-content">
        <header className="console-topbar">
          <div className="topbar-leading">
            <ConsoleSidebarTrigger />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  className="project-switcher"
                >
                  <FolderKanban size={15} />
                  <span>
                    {currentProject?.name ??
                      (projectId === DEFAULT_PROJECT_ID ? "Default" : projectId)}
                  </span>
                  <ChevronsUpDown size={13} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" sideOffset={8}>
                <DropdownMenuLabel>项目</DropdownMenuLabel>
                {projects.length === 0 ? (
                  <DropdownMenuItem disabled>暂无可用项目</DropdownMenuItem>
                ) : (
                  projects.map((project) => (
                    <DropdownMenuItem
                      key={project.projectId}
                      onSelect={() => {
                        if (project.projectId === projectId) {
                          return;
                        }
                        window.location.assign(
                          buildProjectSwitchUrl(
                            window.location.href,
                            project.projectId,
                          ),
                        );
                      }}
                    >
                      <span className="project-menu-name">
                        <strong>{project.name}</strong>
                        <small>{project.slug}</small>
                      </span>
                      {project.projectId === projectId ? (
                        <Check size={15} className="project-menu-check" />
                      ) : null}
                    </DropdownMenuItem>
                  ))
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <Breadcrumb className="breadcrumb" aria-label={t("shell.breadcrumb")}>
              <BreadcrumbList className="flex-nowrap">
                <BreadcrumbItem>
                  <BreadcrumbLink href="/">Runprism</BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  <BreadcrumbPage className="truncate">
              {page === "overview"
                ? t("nav.overview")
                : page === "issues"
                  ? t("nav.issues")
                : page === "dashboards"
                  ? t("nav.dashboards")
                  : page === "operations"
                    ? t("nav.operations")
                    : page === "evaluators"
                      ? t("nav.evaluators")
                      : page === "experiments"
                        ? t("nav.experiments")
                      : page === "reports"
                        ? t("nav.reports")
                      : page === "replay"
                        ? t("nav.replay")
                      : page === "candidates"
                        ? t("nav.candidates")
                      : page === "session"
                        ? t("shell.session")
                      : page === "prompts"
                        ? t("nav.prompts")
                      : page === "sessions"
                        ? t("nav.sessions")
                      : page === "datasets"
                        ? t("nav.datasets")
                        : t("nav.traces")}
                  </BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
          </div>
          <div className="topbar-actions">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  type="button"
                  aria-label={t("shell.language")}
                  onClick={() => setLocale(locale === "en" ? "zh-CN" : "en")}
                >
                  <Languages size={16} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t("shell.language")}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  type="button"
                  aria-label={t("shell.switchTheme", {
                    theme: t(
                      theme === "light" ? "shell.dark" : "shell.light",
                    ),
                  })}
                  onClick={() =>
                    setTheme(theme === "light" ? "dark" : "light")
                  }
                >
                  {theme === "light" ? <Moon size={16} /> : <Sun size={16} />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t("shell.switchTheme", {
                theme: t(theme === "light" ? "shell.dark" : "shell.light"),
              })}</TooltipContent>
            </Tooltip>
            {page === "traces" ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    type="button"
                    aria-label={t("common.refresh")}
                    onClick={() => void explorer.refresh()}
                    disabled={explorer.loading}
                  >
                    <RefreshCw size={16} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t("common.refresh")}</TooltipContent>
              </Tooltip>
            ) : null}
          </div>
        </header>

        {page === "overview" ? (
          <OverviewPage
            projectId={projectId}
            canViewContent={me.canViewContent}
            scope={runScope}
            onScopeChange={(nextScope) => {
              setRunScope(nextScope);
              updateConsoleUrl("overview", {
                runScope: nextScope,
                replace: true,
              });
            }}
            onOpenTrace={(traceId) => {
              setLastSelectedTraceId(traceId);
              void explorer.openTraceById(traceId);
              updateConsoleUrl("overview", {
                runScope,
                traceId,
              });
            }}
            onOpenTraces={(drilldown) => {
              setPage("traces");
              explorer.closeTrace();
              const filters = traceFiltersFromDrilldown(drilldown);
              explorer.replaceFilters(filters);
              updateConsoleUrl("traces", { filters });
            }}
            onOpenDashboard={(nextScope: RunScope, frozen: FrozenTimeWindow) => {
              setRunScope(nextScope);
              setDashboardTarget((prev) => ({
                key: prev.key + 1,
                filters: {
                  environment: nextScope.environment,
                  appName: nextScope.appName,
                  serviceVersion: nextScope.serviceVersion,
                  timeRange:
                    nextScope.timeRange === "7d" ||
                    nextScope.timeRange === "30d"
                      ? nextScope.timeRange
                      : "24h",
                },
                fixedWindow: {
                  startedAfter: frozen.startedAfter,
                  startedBefore: frozen.startedBefore,
                },
              }));
              setPage("dashboards");
              explorer.closeTrace();
              updateConsoleUrl("dashboards", {
                runScope: {
                  ...nextScope,
                  timeRange: "custom",
                  startedAfter: frozen.startedAfter,
                  startedBefore: frozen.startedBefore,
                },
              });
            }}
            onOpenIssue={(issueId) => {
              setSelectedIssueId(issueId);
              setPage("issues");
              explorer.closeTrace();
              updateConsoleUrl("issues", { runScope, issueId });
            }}
            onOpenIssues={() => {
              setSelectedIssueId(null);
              setPage("issues");
              explorer.closeTrace();
              updateConsoleUrl("issues", { runScope });
            }}
            onOpenCandidates={(filter, scope) => {
              setCandidateTarget((prev) => ({
                key: prev.key + 1,
                filter,
                scope,
              }));
              setPage("candidates");
              explorer.closeTrace();
              updateConsoleUrl("candidates", {
                candidateFilter: filter,
                candidateScope: scope,
              });
            }}
            onOpenOperations={() => {
              setPage("operations");
              explorer.closeTrace();
              updateConsoleUrl("operations");
            }}
            onOpenEvaluators={() => {
              setPage("evaluators");
              explorer.closeTrace();
              updateConsoleUrl("evaluators");
            }}
            onOpenExperiments={() => {
              setEvaluationTarget(null);
              setPage("experiments");
              explorer.closeTrace();
              updateConsoleUrl("experiments");
            }}
            onOpenReport={(reportId) => {
              setSelectedReportId(reportId);
              setPage("reports");
              explorer.closeTrace();
              updateConsoleUrl("reports", { reportId });
            }}
            onOpenReports={() => {
              setSelectedReportId(null);
              setPage("reports");
              explorer.closeTrace();
              updateConsoleUrl("reports");
            }}
            onOpenDatasets={() => {
              setDatasetTarget(null);
              setPage("datasets");
              explorer.closeTrace();
              updateConsoleUrl("datasets");
            }}
            onOpenSettings={() => {
              setSettingsOpen(true);
            }}
          />
        ) : page === "issues" ? (
          <IssuesPage
            scope={runScope}
            onChangeScope={(nextScope) => {
              setRunScope(nextScope);
              updateConsoleUrl("issues", {
                runScope: nextScope,
                ...(selectedIssueId !== null
                  ? { issueId: selectedIssueId }
                  : {}),
                replace: true,
              });
            }}
            selectedIssueId={selectedIssueId}
            onSelectIssue={(issueId) => {
              setSelectedIssueId(issueId);
              updateConsoleUrl("issues", {
                runScope,
                ...(issueId !== null ? { issueId } : {}),
              });
            }}
            canWrite={canManage(me.role)}
            onInspectTrace={(traceId) => {
              setLastSelectedTraceId(traceId);
              void explorer.openTraceById(traceId);
              updateConsoleUrl("issues", {
                runScope,
                ...(selectedIssueId !== null
                  ? { issueId: selectedIssueId }
                  : {}),
                traceId,
              });
            }}
            onOpenCandidates={() => {
              setPage("candidates");
              explorer.closeTrace();
              updateConsoleUrl("candidates");
            }}
            onOpenDatasets={() => {
              setDatasetTarget(null);
              setPage("datasets");
              explorer.closeTrace();
              updateConsoleUrl("datasets");
            }}
            onOpenEvaluations={(selection) => {
              setEvaluationTarget(selection ?? null);
              setPage("experiments");
              explorer.closeTrace();
              updateConsoleUrl("experiments");
            }}
          />
        ) : page === "reports" ? (
          <ReportsPage
            selectedReportId={selectedReportId}
            onSelectReport={(reportId) => {
              setSelectedReportId(reportId);
              updateConsoleUrl("reports", {
                ...(reportId !== null ? { reportId } : {}),
              });
            }}
            canWrite={canManage(me.role)}
            onInspectTrace={(traceId) => {
              setLastSelectedTraceId(traceId);
              void explorer.openTraceById(traceId);
              updateConsoleUrl("reports", {
                ...(selectedReportId !== null
                  ? { reportId: selectedReportId }
                  : {}),
                traceId,
              });
            }}
            onOpenIssue={(issueId) => {
              setSelectedIssueId(issueId);
              setPage("issues");
              explorer.closeTrace();
              updateConsoleUrl("issues", { runScope, issueId });
            }}
            onOpenExperiments={() => {
              setEvaluationTarget(null);
              setPage("experiments");
              explorer.closeTrace();
              updateConsoleUrl("experiments");
            }}
          />
        ) : page === "replay" ? (
          <ReplayPage
            me={me}
            seed={replaySeed}
            configVersion={replayConfigVersion}
            onClearSeed={() => setReplaySeed(null)}
            onOpenSettings={() => {
              setSettingsSection("replay");
              setSettingsOpen(true);
            }}
            onInspectTrace={(traceId) => {
              setLastSelectedTraceId(traceId);
              void explorer.openTraceById(traceId);
              updateConsoleUrl("replay", { traceId });
            }}
            onOpenPrompts={() => {
              setPage("prompts");
              explorer.closeTrace();
              updateConsoleUrl("prompts");
            }}
          />
        ) : page === "dashboards" ? (
          <DashboardPage
            key={dashboardTarget.key}
            initialPromptVersion={initial.filters.promptVersion}
            initialFilters={dashboardTarget.filters}
            fixedWindow={dashboardTarget.fixedWindow}
            onDrilldown={(drilldown) => {
              setPage("traces");
              explorer.closeTrace();
              const filters = traceFiltersFromDrilldown(drilldown);
              explorer.replaceFilters(filters);
              updateConsoleUrl("traces", { filters });
            }}
          />
        ) : page === "operations" ? (
          <OperationsPage />
        ) : page === "sessions" || page === "session" ? (
          <SessionsPage
            initialSessionId={page === "session" ? sessionId : null}
            canViewContent={me.canViewContent}
            onOpenSession={(nextSessionId) => {
              setSessionId(nextSessionId);
              setPage("session");
              updateConsoleUrl("session", { sessionId: nextSessionId });
            }}
            onOpenTrace={(traceId) => {
              setLastSelectedTraceId(traceId);
              setPage("traces");
              void explorer.openTraceById(traceId);
              updateConsoleUrl("traces", {
                filters: explorer.filters,
                traceId,
              });
            }}
            onCloseSession={() => {
              setSessionId(null);
              setPage("sessions");
              updateConsoleUrl("sessions");
            }}
          />
        ) : page === "candidates" ? (
          <CandidatesPage
            key={candidateTarget.key}
            canManage={canManage(me.role)}
            initialFilter={candidateTarget.filter}
            initialScope={candidateTarget.scope}
            onOpenTrace={(traceId) => {
              setLastSelectedTraceId(traceId);
              void explorer.openTraceById(traceId);
              updateConsoleUrl("candidates", {
                candidateFilter: candidateTarget.filter,
                candidateScope: candidateTarget.scope,
                traceId,
              });
            }}
            onOpenDatasets={() => {
              setDatasetTarget(null);
              setPage("datasets");
              explorer.closeTrace();
              updateConsoleUrl("datasets");
            }}
            onOpenEvaluations={(selection) => {
              setEvaluationTarget(selection);
              setPage("experiments");
              explorer.closeTrace();
              updateConsoleUrl("experiments");
            }}
          />
        ) : page === "datasets" ? (
          <DatasetsPage
            canManage={canManage(me.role)}
            initialSelection={datasetTarget}
            onEvaluateRevision={(selection) => {
              setEvaluationTarget(selection);
              setPage("experiments");
              explorer.closeTrace();
              updateConsoleUrl("experiments");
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
              updateConsoleUrl("traces", { filters });
            }}
          />
        ) : page === "evaluators" ? (
          <EvaluatorsPage
            canManage={canManage(me.role)}
            canJudge={me.role === "admin"}
            onOpenExperiments={() => {
              setPage("experiments");
              explorer.closeTrace();
              updateConsoleUrl("experiments");
            }}
          />
        ) : page === "experiments" ? (
          <ExperimentsPage
            canManage={canManage(me.role)}
            canJudge={me.role === "admin"}
            initialDatasetId={evaluationTarget?.datasetId}
            initialRevisionId={evaluationTarget?.revisionId}
            initialPromptVersion={initial.filters.promptVersion}
            onOpenTrace={(traceId) => {
              setLastSelectedTraceId(traceId);
              setPage("traces");
              void explorer.openTraceById(traceId);
              updateConsoleUrl("traces", {
                filters: explorer.filters,
                traceId,
              });
            }}
            onOpenDatasetItem={(selection) => {
              setDatasetTarget(selection);
              setPage("datasets");
              explorer.closeTrace();
              updateConsoleUrl("datasets");
            }}
            onOpenEvaluators={() => {
              setPage("evaluators");
              explorer.closeTrace();
              updateConsoleUrl("evaluators");
            }}
          />
        ) : (
          <TraceListPage
            traces={explorer.traces}
            filters={explorer.filters}
            setFilter={(key, value) => {
              const nextFilters = {
                ...explorer.filters,
                [key]: value,
                ...(key === "timeRange" && value !== "custom"
                  ? { startedAfter: undefined, startedBefore: undefined }
                  : {}),
              };
              explorer.replaceFilters(nextFilters);
              updateConsoleUrl("traces", {
                filters: nextFilters,
                replace: true,
              });
            }}
            activeTraceId={explorer.selectedTraceId ?? lastSelectedTraceId}
            onOpenTrace={(trace) => {
              setLastSelectedTraceId(trace.id);
              void explorer.openTrace(trace);
              updateConsoleUrl("traces", {
                filters: explorer.filters,
                traceId: trace.id,
              });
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
              setPage("experiments");
              explorer.closeTrace();
              updateConsoleUrl("experiments");
            }}
          />
        )}

        <Sheet
          open={explorer.selectedTraceId !== null}
          onOpenChange={(open) => {
            if (!open) {
              explorer.closeTrace();
              if (page === "traces") {
                updateConsoleUrl("traces", { filters: explorer.filters });
              } else if (page === "overview") {
                updateConsoleUrl("overview", { runScope });
              } else if (page === "issues") {
                updateConsoleUrl("issues", {
                  runScope,
                  ...(selectedIssueId !== null
                    ? { issueId: selectedIssueId }
                    : {}),
                });
              } else if (page === "reports") {
                updateConsoleUrl("reports", {
                  ...(selectedReportId !== null
                    ? { reportId: selectedReportId }
                    : {}),
                });
              } else if (page === "candidates") {
                updateConsoleUrl("candidates", {
                  candidateFilter: candidateTarget.filter,
                  candidateScope: candidateTarget.scope,
                });
              } else {
                updateConsoleUrl(page);
              }
            }
          }}
        >
          {explorer.selectedTrace === null ? null : (
            explorer.selectedTrace.sessionId === "unknown" ? (
              <TraceDetailSheet
                trace={explorer.selectedTrace}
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
                  setPage("experiments");
                  explorer.closeTrace();
                  updateConsoleUrl("experiments");
                }}
                onOpenSession={(nextSessionId) => {
                  setSessionId(nextSessionId);
                  setPage("session");
                  explorer.closeTrace();
                  updateConsoleUrl("session", { sessionId: nextSessionId });
                }}
                onReplaySpan={(span) =>
                  openReplayFromSpan(explorer.selectedTrace!, span)
                }
                error={explorer.loadError}
              />
            ) : (
              <SessionSheet
                sessionId={explorer.selectedTrace.sessionId}
                focusTraceId={explorer.selectedTrace.id}
                focusRunName={explorer.selectedTrace.runName}
                canViewContent={me.canViewContent}
                onReplaySpan={openReplayFromSpan}
                onOpenTrace={(traceId) => {
                  setLastSelectedTraceId(traceId);
                  void explorer.openTraceById(traceId);
                  if (page === "overview") {
                    updateConsoleUrl("overview", { runScope, traceId });
                  } else if (page === "issues") {
                    updateConsoleUrl("issues", {
                      runScope,
                      ...(selectedIssueId !== null
                        ? { issueId: selectedIssueId }
                        : {}),
                      traceId,
                    });
                  } else if (page === "reports") {
                    updateConsoleUrl("reports", {
                      ...(selectedReportId !== null
                        ? { reportId: selectedReportId }
                        : {}),
                      traceId,
                    });
                  } else if (page === "candidates") {
                    updateConsoleUrl("candidates", {
                      candidateFilter: candidateTarget.filter,
                      candidateScope: candidateTarget.scope,
                      traceId,
                    });
                  } else {
                    updateConsoleUrl("traces", {
                      filters: explorer.filters,
                      traceId,
                    });
                  }
                }}
              />
            )
          )}
        </Sheet>
        <Dialog
          open={settingsOpen}
          onOpenChange={(open) => {
            setSettingsOpen(open);
            if (!open && page === "replay") {
              setReplayConfigVersion((version) => version + 1);
            }
            if (
              !open &&
              new URLSearchParams(window.location.search).get("view") ===
                "settings"
            ) {
              updateConsoleUrl(page);
            }
          }}
        >
          <DialogContent className="settings-dialog h-[min(700px,calc(100vh-2rem))] overflow-hidden sm:max-w-[960px]">
            <DialogHeader>
              <DialogTitle>{t("nav.settings")}</DialogTitle>
              <DialogDescription className="sr-only">
                配置数据采集、通知渠道与告警规则
              </DialogDescription>
            </DialogHeader>
            <SettingsPanel
              canManage={me.role === "admin"}
              projectId={projectId}
              initialSection={settingsSection}
              onReplayTargetsChange={() =>
                setReplayConfigVersion((version) => version + 1)
              }
            />
          </DialogContent>
        </Dialog>
      </SidebarInset>
    </SidebarProvider>
  );
}

function ConsoleSidebarTrigger() {
  const { t } = useI18n();
  const { isMobile, open, openMobile } = useSidebar();
  const expanded = isMobile ? openMobile : open;
  const label = t(
    expanded ? "shell.collapseSidebar" : "shell.expandSidebar",
  );

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <SidebarTrigger
          className="sidebar-toggle"
          aria-label={label}
          aria-controls="console-sidebar"
        >
          {expanded ? (
            <PanelLeftClose size={16} />
          ) : (
            <PanelLeftOpen size={16} />
          )}
        </SidebarTrigger>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function AuthLoading() {
  const { t } = useI18n();
  return (
    <div className="auth-state">
      <Activity size={22} />
      <strong>{t("auth.checkingTitle")}</strong>
      <span>{t("auth.checkingBody")}</span>
    </div>
  );
}

function AuthRequired({
  error,
  signedOut = false,
}: {
  error: string | null;
  signedOut?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="auth-state">
      <ShieldCheck size={23} />
      <strong>
        {t(signedOut ? "auth.signedOutTitle" : "auth.signInTitle")}
      </strong>
      <span>
        {signedOut
          ? t("auth.signedOutBody")
          : error === null
            ? t("auth.signInBody")
          : t("auth.signInError")}
      </span>
      <Button asChild>
        <a href="/auth/login?returnTo=/console">
          <LogIn size={15} />
          {t("auth.continue")}
        </a>
      </Button>
    </div>
  );
}

function WorkspaceAvatar({
  avatarUrl,
  displayName,
}: {
  avatarUrl?: string | null;
  displayName: string;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  const initials = displayName
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  if (avatarUrl && !imageFailed) {
    return (
      <img
        className="workspace-avatar"
        src={avatarUrl}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setImageFailed(true)}
      />
    );
  }

  return <span className="workspace-avatar">{initials || "RP"}</span>;
}

async function signOut(): Promise<void> {
  const response = await fetch("/auth/logout", {
    method: "POST",
    credentials: "same-origin",
  });
  window.location.assign(
    response.ok ? "/console?signedOut=1" : "/console?authError=logout_failed",
  );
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
  settingsOpen: boolean;
  projectId: string;
  filters: TraceFilters;
  runScope: RunScope;
  candidateFilter: CandidateFilter;
  candidateScope: CandidateScope;
  traceId?: string;
  sessionId?: string;
  issueId?: string;
  reportId?: string;
} {
  const params = new URLSearchParams(window.location.search);
  const view = params.get("view");
  const traceId = params.get("traceId");
  const sessionId = params.get("sessionId");
  const issueId = params.get("issueId");
  const reportId = params.get("reportId");
  const page: ConsolePage =
    view === "overview" ||
    view === "issues" ||
    view === "reports" ||
    view === "replay" ||
    view === "traces" ||
    view === "dashboards" ||
    view === "operations" ||
    view === "session" ||
    view === "sessions" ||
    view === "evaluators" ||
    view === "experiments" ||
    view === "evaluations" ||
    view === "candidates" ||
    view === "prompts" ||
    view === "datasets"
      ? view === "evaluations"
        ? "experiments"
        : view
      : view === "settings"
        ? "operations"
        : traceId !== null
          ? "traces"
          : sessionId !== null
            ? "session"
            : "overview";
  const startedAfter = params.get("startedAfter");
  const startedBefore = params.get("startedBefore");
  const rawTimeRange = params.get("timeRange");
  const timeRange =
    startedAfter !== null
      ? ("custom" as const)
      : rawTimeRange === "7d" || rawTimeRange === "30d" || rawTimeRange === "24h"
        ? rawTimeRange
        : ("24h" as const);
  const environment = params.get("environment") ?? "all";
  const appName = params.get("appName") ?? "";
  const serviceVersion = params.get("serviceVersion") ?? "";
  const rawCandidateFilter = params.get("candidateFilter");
  const candidateFilter: CandidateFilter =
    rawCandidateFilter === "active" ||
    rawCandidateFilter === "negative_feedback" ||
    rawCandidateFilter === "review_open" ||
    rawCandidateFilter === "runtime_failure" ||
    rawCandidateFilter === "evaluation_failed" ||
    rawCandidateFilter === "evaluation_blocked" ||
    rawCandidateFilter === "dismissed"
      ? rawCandidateFilter
      : "active";
  const runScope: RunScope = {
    ...DEFAULT_RUN_SCOPE,
    timeRange,
    ...(startedAfter !== null ? { startedAfter } : {}),
    ...(startedBefore !== null ? { startedBefore } : {}),
    environment,
    appName,
    serviceVersion,
  };
  const candidateScope: CandidateScope = {
    ...(startedAfter !== null ? { startedAfter } : {}),
    ...(startedBefore !== null ? { startedBefore } : {}),
    ...(environment !== "all" ? { environment } : {}),
    ...(appName.trim() !== "" ? { appName } : {}),
    ...(serviceVersion.trim() !== "" ? { serviceVersion } : {}),
  };
  return {
    page,
    settingsOpen: view === "settings",
    projectId: params.get("projectId") ?? DEFAULT_PROJECT_ID,
    ...(traceId === null ? {} : { traceId }),
    ...(sessionId === null ? {} : { sessionId }),
    ...(issueId === null ? {} : { issueId }),
    ...(reportId === null ? {} : { reportId }),
    runScope,
    candidateFilter,
    candidateScope,
    filters: {
      ...DEFAULT_FILTERS,
      timeRange,
      ...(startedAfter === null
        ? {}
        : {
            startedAfter,
            startedBefore: startedBefore ?? undefined,
          }),
      ...(params.get("status") === null
        ? {}
        : { status: params.get("status") as TraceFilters["status"] }),
      environment,
      appName,
      ...(params.get("taskType") === null
        ? {}
        : { taskType: params.get("taskType") ?? "" }),
      ...(params.get("model") === null
        ? {}
        : { model: params.get("model") ?? "" }),
      ...(params.get("promptVersion") === null
        ? {}
        : { promptVersion: params.get("promptVersion") ?? "" }),
      serviceVersion,
      ...(params.get("hasErrors") === "true" ||
      params.get("hasErrors") === "false"
        ? { hasErrors: params.get("hasErrors") as "true" | "false" }
        : {}),
      ...(params.get("reviewStatus") === "unreviewed" ||
      params.get("reviewStatus") === "open" ||
      params.get("reviewStatus") === "resolved" ||
      params.get("reviewStatus") === "ignored"
        ? {
            reviewStatus: params.get(
              "reviewStatus",
            ) as TraceFilters["reviewStatus"],
          }
        : {}),
      ...(params.get("search") === null
        ? {}
        : { search: params.get("search") ?? "" }),
    },
  };
}

function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem("runprism-sidebar-collapsed") === "true";
  } catch {
    return false;
  }
}

function storeSidebarCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(
      "runprism-sidebar-collapsed",
      String(collapsed),
    );
  } catch {
    // The UI still collapses when storage is unavailable.
  }
}

function canManage(role: "viewer" | "reviewer" | "admin"): boolean {
  return role === "reviewer" || role === "admin";
}

function updateConsoleUrl(
  page: ConsolePage,
  options: {
    filters?: TraceFilters;
    runScope?: RunScope;
    candidateFilter?: CandidateFilter;
    candidateScope?: CandidateScope;
    traceId?: string;
    sessionId?: string;
    issueId?: string;
    reportId?: string;
    replace?: boolean;
  } = {},
): void {
  const currentProjectId = new URLSearchParams(window.location.search).get(
    "projectId",
  );
  const params = new URLSearchParams({ view: page });
  if (currentProjectId !== null) {
    params.set("projectId", currentProjectId);
  }
  if (options.traceId !== undefined) {
    params.set("traceId", options.traceId);
  }
  if (options.sessionId !== undefined) {
    params.set("sessionId", options.sessionId);
  }
  if (options.issueId !== undefined) {
    params.set("issueId", options.issueId);
  }
  if (options.reportId !== undefined) {
    params.set("reportId", options.reportId);
  }
  if (options.runScope !== undefined) {
    if (options.runScope.startedAfter !== undefined) {
      params.set("startedAfter", options.runScope.startedAfter);
    } else if (options.runScope.timeRange !== "24h") {
      params.set("timeRange", options.runScope.timeRange);
    }
    if (options.runScope.startedBefore !== undefined) {
      params.set("startedBefore", options.runScope.startedBefore);
    }
    if (options.runScope.environment !== "all") {
      params.set("environment", options.runScope.environment);
    }
    setText(params, "appName", options.runScope.appName);
    setText(params, "serviceVersion", options.runScope.serviceVersion);
  }
  if (
    options.candidateFilter !== undefined &&
    options.candidateFilter !== "active"
  ) {
    params.set("candidateFilter", options.candidateFilter);
  }
  if (options.candidateScope !== undefined) {
    if (options.candidateScope.startedAfter !== undefined) {
      params.set("startedAfter", options.candidateScope.startedAfter);
    }
    if (options.candidateScope.startedBefore !== undefined) {
      params.set("startedBefore", options.candidateScope.startedBefore);
    }
    if (
      options.candidateScope.environment !== undefined &&
      options.candidateScope.environment !== "all"
    ) {
      params.set("environment", options.candidateScope.environment);
    }
    if (options.candidateScope.appName !== undefined) {
      setText(params, "appName", options.candidateScope.appName);
    }
    if (options.candidateScope.serviceVersion !== undefined) {
      setText(params, "serviceVersion", options.candidateScope.serviceVersion);
    }
  }
  if (options.filters !== undefined) {
    if (options.filters.startedAfter !== undefined) {
      params.set("startedAfter", options.filters.startedAfter);
    } else if (options.filters.timeRange !== "24h") {
      params.set("timeRange", options.filters.timeRange);
    }
    if (options.filters.startedBefore !== undefined) {
      params.set("startedBefore", options.filters.startedBefore);
    }
    if (options.filters.status !== "all") {
      params.set("status", options.filters.status);
    }
    if (options.filters.environment !== "all") {
      params.set("environment", options.filters.environment);
    }
    setText(params, "appName", options.filters.appName);
    setText(params, "taskType", options.filters.taskType);
    setText(params, "model", options.filters.model);
    setText(params, "promptVersion", options.filters.promptVersion);
    setText(params, "serviceVersion", options.filters.serviceVersion);
    setText(params, "search", options.filters.search);
    if (options.filters.hasErrors !== "all") {
      params.set("hasErrors", options.filters.hasErrors);
    }
    if (options.filters.reviewStatus !== "all") {
      params.set("reviewStatus", options.filters.reviewStatus);
    }
  }
  const nextUrl = `/console?${params.toString()}`;
  if (options.replace) {
    window.history.replaceState({}, "", nextUrl);
  } else {
    window.history.pushState({}, "", nextUrl);
  }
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
    <SidebarGroup className="console-nav-section">
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>{children}</SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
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
  const { isMobile, setOpenMobile } = useSidebar();

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        type="button"
        isActive={active}
        tooltip={
          disabled
            ? "Available in a later milestone"
            : label
        }
        aria-label={label}
        disabled={disabled}
        className={cn("console-nav-item", disabled && "is-disabled")}
        onClick={() => {
          onClick?.();
          if (isMobile) {
            setOpenMobile(false);
          }
        }}
      >
        {icon}
        <span>{label}</span>
        {disabled ? <LockKeyhole size={12} className="nav-item-lock" /> : null}
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
