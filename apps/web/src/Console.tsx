import {
  Activity,
  Braces,
  Check,
  ChevronsUpDown,
  Clock3,
  Database,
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
import { CandidatesPage } from "./features/candidates/CandidatesPage.js";
import {
  DatasetsPage,
  type DatasetSelection,
} from "./features/datasets/DatasetsPage.js";
import {
  EvaluatorsPage,
  ExperimentsPage,
} from "./features/evaluations/EvaluationsPage.js";
import {
  DashboardPage,
} from "./features/metrics/DashboardPage.js";
import type {
  DashboardDrilldown,
} from "./features/metrics/model.js";
import {
  OperationsPage,
} from "./features/operations/OperationsPage.js";
import { PromptsPage } from "./features/prompts/PromptsPage.js";
import { fetchProjects } from "./features/projects/api.js";
import { SessionsPage } from "./features/sessions/SessionsPage.js";
import { SessionSheet } from "./features/sessions/SessionPage.js";
import { SettingsPanel } from "./features/settings/SettingsPanel.js";
import { TraceDetailSheet } from "./features/traces/TraceDetailSheet.js";
import { TraceListPage } from "./features/traces/TraceListPage.js";
import { useTraceExplorer } from "./features/traces/useTraceExplorer.js";
import {
  DEFAULT_FILTERS,
  type TraceFilters,
} from "./features/traces/model.js";
import { useI18n } from "./i18n.js";
import { useTheme } from "next-themes";

type ConsolePage =
  | "dashboards"
  | "traces"
  | "session"
  | "sessions"
  | "operations"
  | "evaluators"
  | "experiments"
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
  const [sessionId, setSessionId] = useState<string | null>(
    initial.sessionId ?? null,
  );
  const [datasetTarget, setDatasetTarget] =
    useState<DatasetSelection | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(initial.settingsOpen);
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
        page === "traces" && explorer.selectedTraceId !== null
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
          <NavSection label={t("nav.observe")}>
            <NavItem
              active={page === "dashboards"}
              icon={<LayoutDashboard size={16} />}
              label={t("nav.dashboards")}
              onClick={() => {
                setPage("dashboards");
                explorer.closeTrace();
                updateConsoleUrl("dashboards");
              }}
            />
            <NavItem
              active={page === "traces"}
              icon={<LayoutList size={16} />}
              label={t("nav.traces")}
              onClick={() => {
                setPage("traces");
                explorer.closeTrace();
                updateConsoleUrl("traces");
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
          </NavSection>
          <NavSection label={t("nav.manage")}>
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
                        const url = new URL(window.location.href);
                        url.searchParams.set("projectId", project.projectId);
                        window.location.assign(url.toString());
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
              {page === "dashboards"
                ? t("nav.dashboards")
                : page === "operations"
                  ? t("nav.operations")
                  : page === "evaluators"
                    ? t("nav.evaluators")
                    : page === "experiments"
                      ? t("nav.experiments")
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

        {page === "dashboards" ? (
          <DashboardPage
            initialPromptVersion={initial.filters.promptVersion}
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
        ) : page === "sessions" || page === "session" ? (
          <SessionsPage
            initialSessionId={page === "session" ? sessionId : null}
            canViewContent={me.canViewContent}
            onOpenSession={(nextSessionId) => {
              setSessionId(nextSessionId);
              setPage("session");
              updateConsoleUrl(
                "session",
                undefined,
                undefined,
                nextSessionId,
              );
            }}
            onOpenTrace={(traceId) => {
              setPage("traces");
              void explorer.openTraceById(traceId);
              updateConsoleUrl("traces", explorer.filters, traceId);
            }}
            onCloseSession={() => {
              setSessionId(null);
              setPage("sessions");
              updateConsoleUrl("sessions");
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
              updateConsoleUrl("traces", filters);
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
              setPage("experiments");
              explorer.closeTrace();
              updateConsoleUrl("experiments");
            }}
          />
        )}

        <Sheet
          open={page === "traces" && explorer.selectedTraceId !== null}
          onOpenChange={(open) => {
            if (!open) {
              explorer.closeTrace();
              updateConsoleUrl("traces", explorer.filters);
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
                  updateConsoleUrl(
                    "session",
                    undefined,
                    undefined,
                    nextSessionId,
                  );
                }}
                error={explorer.loadError}
              />
            ) : (
              <SessionSheet
                sessionId={explorer.selectedTrace.sessionId}
                focusTraceId={explorer.selectedTrace.id}
                focusRunName={explorer.selectedTrace.runName}
                canViewContent={me.canViewContent}
                onOpenTrace={(traceId) => {
                  void explorer.openTraceById(traceId);
                  updateConsoleUrl("traces", explorer.filters, traceId);
                }}
              />
            )
          )}
        </Sheet>
        <Dialog
          open={settingsOpen}
          onOpenChange={(open) => {
            setSettingsOpen(open);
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
        : "traces";
  const startedAfter = params.get("startedAfter");
  const startedBefore = params.get("startedBefore");
  return {
    page,
    settingsOpen: view === "settings",
    projectId: params.get("projectId") ?? DEFAULT_PROJECT_ID,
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
  filters?: TraceFilters,
  traceId?: string,
  sessionId?: string,
): void {
  const currentProjectId = new URLSearchParams(window.location.search).get(
    "projectId",
  );
  const params = new URLSearchParams({ view: page });
  if (currentProjectId !== null) {
    params.set("projectId", currentProjectId);
  }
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
