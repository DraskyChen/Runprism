import {
  ArrowUpRight,
  Bot,
  Braces,
  Check,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Clock3,
  Copy,
  FileText,
  Play,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";

import type { SessionDetail, TraceListItem } from "@runprism/contracts";

import {
  formatCost,
  formatDuration,
  Metric,
} from "../traces/TracePrimitives.js";
import { fetchSession } from "./api.js";
import {
  fetchTraceConversation,
  type TraceConversation,
} from "../traces/api.js";
import {
  conversationSectionId,
  getConversationParts,
  TraceConversationView,
} from "../traces/TraceConversationView.js";
import type { TraceSpanView, TraceView } from "../traces/model.js";
import { useI18n, type TranslationKey } from "../../i18n.js";
import { Button } from "@/components/ui/button";
import { ErrorAlert } from "@/components/ui/error-alert";
import {
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TooltipHint } from "@/components/ui/tooltip";
import {
  TablePagination,
  useTablePagination,
} from "@/components/ui/table-pagination";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@/components/ui/toggle-group";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import {
  CodeBlock,
  CodeBlockCopyButton,
} from "@/components/ai-elements/code-block";

export function SessionSheet({
  sessionId,
  onOpenTrace,
  onReplaySpan,
  canViewContent,
  focusTraceId,
  focusRunName,
}: {
  sessionId: string;
  onOpenTrace: (traceId: string) => void;
  onReplaySpan?: (trace: TraceView, span: TraceSpanView) => void;
  canViewContent: boolean;
  focusTraceId?: string;
  focusRunName?: string;
}) {
  const { locale, t } = useI18n();
  const [session, setSession] = useState<SessionDetail | null>(null);
  const [conversations, setConversations] = useState<TraceConversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [conversationLoading, setConversationLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conversationError, setConversationError] = useState<string | null>(
    null,
  );
  const [activeTraceId, setActiveTraceId] = useState<string | null>(null);
  const [expandedTraceId, setExpandedTraceId] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const [scope, setScope] = useState<"trace" | "session">(
    focusTraceId === undefined ? "session" : "trace",
  );
  const conversationScrollRef = useRef<HTMLDivElement>(null);
  const [conversationPaneWidth, setConversationPaneWidth] = useState(240);
  const [conversationResizing, setConversationResizing] = useState(false);
  const conversationResizeStateRef = useRef<{
    startX: number;
    startWidth: number;
    minWidth: number;
    maxWidth: number;
  } | null>(null);
  const conversationLayoutRef = useRef<HTMLDivElement>(null);

  const load = async () => {
    setLoading(true);
    setConversationError(null);
    try {
      const next = await fetchSession(sessionId);
      setSession(next);
      setError(null);
      setConversationLoading(true);
      const results = await Promise.allSettled(
        next.runs
          .slice(0, 10)
          .map((run) =>
            fetchTraceConversation(run.traceId, canViewContent),
          ),
      );
      const loaded = results.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : [],
      );
      setConversations(loaded);
      setActiveTraceId((current) =>
        current !== null &&
        loaded.some((conversation) => conversation.trace.id === current)
          ? current
          : loaded[0]?.trace.id ?? null,
      );
      setExpandedTraceId((current) =>
        current !== null &&
        loaded.some((conversation) => conversation.trace.id === current)
          ? current
          : loaded[0]?.trace.id ?? null,
      );
      setActiveSection(null);
      if (loaded.length < results.length) {
        setConversationError(
          t("session.conversationUnavailable"),
        );
      }
    } catch (loadError) {
      setSession(null);
      setConversations([]);
      setActiveTraceId(null);
      setExpandedTraceId(null);
      setActiveSection(null);
      setError(
        loadError instanceof Error ? loadError.message : "Unable to load session",
      );
    } finally {
      setLoading(false);
      setConversationLoading(false);
    }
  };

  useEffect(() => {
    setConversations([]);
    setActiveTraceId(null);
    setExpandedTraceId(null);
    setActiveSection(null);
    void load();
  }, [canViewContent, focusTraceId, sessionId]);

  useEffect(() => {
    if (focusTraceId !== undefined) {
      setScope("trace");
    }
  }, [focusTraceId]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const container = conversationScrollRef.current;
      if (container === null) {
        return;
      }

      if (activeSection === null) {
        container.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }

      document.getElementById(activeSection)?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [activeSection, activeTraceId]);

  useEffect(() => {
    if (activeSection === null) {
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(
          `[data-section-id="${activeSection}"]`,
        )
        ?.scrollIntoView({ block: "nearest" });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [activeSection]);

  useEffect(() => {
    if (!conversationResizing) {
      return;
    }

    const handlePointerMove = (event: PointerEvent) => {
      const state = conversationResizeStateRef.current;
      if (state === null) {
        return;
      }

      setConversationPaneWidth(
        clamp(
          state.startWidth + event.clientX - state.startX,
          state.minWidth,
          state.maxWidth,
        ),
      );
    };
    const stopResizing = () => {
      conversationResizeStateRef.current = null;
      setConversationResizing(false);
    };

    document.body.classList.add("is-resizing-conversation");
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", stopResizing);
    window.addEventListener("pointercancel", stopResizing);

    return () => {
      document.body.classList.remove("is-resizing-conversation");
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", stopResizing);
      window.removeEventListener("pointercancel", stopResizing);
    };
  }, [conversationResizing]);

  const traceScopeId =
    focusTraceId ?? activeTraceId ?? session?.runs[0]?.traceId;
  const effectiveFocusTraceId =
    scope === "trace" ? traceScopeId : undefined;
  const visibleConversations =
    effectiveFocusTraceId === undefined
      ? conversations
      : conversations.filter(
          (conversation) =>
            conversation.trace.id === effectiveFocusTraceId,
        );
  const activeConversation =
    visibleConversations.find(
      (conversation) => conversation.trace.id === activeTraceId,
    ) ?? visibleConversations[0];
  const focusedRun =
    effectiveFocusTraceId === undefined
      ? undefined
      : session?.runs.find((run) => run.traceId === effectiveFocusTraceId);
  const scopedRuns =
    effectiveFocusTraceId === undefined
      ? session?.runs ?? []
      : focusedRun === undefined
        ? []
        : [focusedRun];

  const selectConversation = (traceId: string) => {
    setActiveTraceId(traceId);
    setExpandedTraceId((current) =>
      current === traceId ? null : traceId,
    );
    setActiveSection(conversationSectionId(traceId, "run"));
  };

  const selectSection = (traceId: string, sectionId: string) => {
    setActiveTraceId(traceId);
    setExpandedTraceId(traceId);
    setActiveSection(sectionId);
  };

  const beginConversationResize = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    const layout = conversationLayoutRef.current;
    if (layout === null) {
      return;
    }

    const layoutWidth = layout.getBoundingClientRect().width;
    const minWidth = 240;
    const maxWidth = Math.max(minWidth, layoutWidth - 360);
    conversationResizeStateRef.current = {
      startX: event.clientX,
      startWidth: conversationPaneWidth,
      minWidth,
      maxWidth,
    };
    setConversationResizing(true);
    event.preventDefault();
  };

  return (
    <SheetContent
      side="right"
      showCloseButton={false}
      className="session-detail-sheet"
      overlayClassName="session-detail-overlay"
    >
      <SheetHeader className="session-sheet-header">
        <div>
          <div className="session-sheet-topline">
            {focusTraceId === undefined ? null : (
              <ToggleGroup
                className="session-scope-toggle"
                type="single"
                value={scope}
                onValueChange={(value) => {
                  if (value === "trace" || value === "session") {
                    setScope(value);
                    setActiveSection(null);
                  }
                }}
                variant="outline"
                size="sm"
                spacing={0}
              >
                <ToggleGroupItem value="trace">
                  {t("traceDetail.trace")}
                </ToggleGroupItem>
                <ToggleGroupItem value="session">
                  {t("shell.session")}
                </ToggleGroupItem>
              </ToggleGroup>
            )}
            <code className="session-sheet-id">
              {effectiveFocusTraceId ?? sessionId}
            </code>
          </div>
          <SheetTitle
            className={focusTraceId === undefined ? "sr-only" : undefined}
          >
            {scope === "trace"
              ? focusRunName ??
                focusedRun?.runName ??
                t("shell.traceDetail")
              : t("shell.session")}
          </SheetTitle>
          <SheetDescription className="sr-only">
            <code>
              {effectiveFocusTraceId ?? sessionId}
            </code>
          </SheetDescription>
          {session === null ? null : (
            <SessionSummaryStrip
              session={session}
              focusedRun={focusedRun}
              scopedRuns={scopedRuns}
            />
          )}
        </div>
        <div className="session-sheet-actions">
          <SheetClose asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              type="button"
              aria-label={t("common.close")}
            >
              <X size={16} />
            </Button>
          </SheetClose>
        </div>
      </SheetHeader>

      <div className="session-sheet-body">
        {error === null ? null : (
          <ErrorAlert message={error} className="session-error" />
        )}

        {session === null ? (
          loading ? (
            <div className="detail-loading">{t("session.loading")}</div>
          ) : null
        ) : (
          <>
            <Tabs defaultValue="conversation" className="session-detail-tabs">
              <TabsList variant="line">
                <TabsTrigger value="conversation">
                  {t("session.conversation")}
                </TabsTrigger>
                <TabsTrigger value="runs">
                  {t("session.runsTab")}
                </TabsTrigger>
              </TabsList>

              <TabsContent value="conversation">
                {conversationError === null ? null : (
                  <ErrorAlert
                    message={conversationError}
                    className="session-error"
                  />
                )}
                {conversationLoading ? (
                  <div className="session-conversation-state">
                    {t("session.loadingConversation")}
                  </div>
                ) : visibleConversations.length === 0 ? (
                  <div className="session-conversation-state">
                    {t("session.noConversation")}
                  </div>
                ) : (
                  <div
                    className={`session-conversation-layout ${
                      conversationResizing ? "is-resizing" : ""
                    }`}
                    ref={conversationLayoutRef}
                    style={
                      {
                        "--conversation-left-width": `${conversationPaneWidth}px`,
                      } as CSSProperties
                    }
                  >
                    <aside
                      className="session-conversation-nav"
                      aria-label={t("session.messages")}
                    >
                      <div className="session-conversation-nav-header">
                        <span>{t("session.messages")}</span>
                        <span>{visibleConversations.length}</span>
                      </div>
                      <div className="session-conversation-nav-list">
                        {visibleConversations.map((conversation, index) => {
                          const traceId = conversation.trace.id;
                          const selected = traceId === activeConversation?.trace.id;
                          const expanded = traceId === expandedTraceId;
                          const {
                            systemMessage,
                            userMessage,
                            reasoning,
                            sources,
                            subagents,
                            finalSpan,
                            tools,
                          } =
                            getConversationParts(conversation);
                          const systemId = conversationSectionId(
                            traceId,
                            "system",
                          );
                          const userId = conversationSectionId(
                            traceId,
                            "user",
                          );
                          const reasoningId = conversationSectionId(
                            traceId,
                            "reasoning",
                          );
                          const assistantId = conversationSectionId(
                            traceId,
                            "assistant",
                          );

                          return (
                            <div
                              className="session-message-nav-group"
                              key={traceId}
                            >
                              <button
                                className={`session-run-nav ${selected ? "is-active" : ""}`}
                                type="button"
                                aria-expanded={expanded}
                                onClick={() => selectConversation(traceId)}
                              >
                                <span className="session-run-nav-sequence">
                                  {index + 1}
                                </span>
                                <span className="session-run-nav-title">
                                  {conversation.trace.runName}
                                </span>
                                <ChevronRight
                                  className="session-run-nav-chevron"
                                  size={14}
                                />
                              </button>
                              {expanded ? (
                                <div className="session-message-nav-items">
                                  <button
                                    data-section-id={systemId}
                                    className={`session-message-nav-item ${
                                      activeSection === systemId
                                        ? "is-active"
                                        : ""
                                    }`}
                                    type="button"
                                    onClick={() =>
                                      selectSection(traceId, systemId)
                                    }
                                  >
                                    {t("session.systemMessage")}
                                  </button>
                                  {userMessage === undefined ? null : (
                                    <button
                                      data-section-id={userId}
                                      className={`session-message-nav-item ${
                                        activeSection === userId
                                          ? "is-active"
                                          : ""
                                      }`}
                                      type="button"
                                      onClick={() =>
                                        selectSection(traceId, userId)
                                      }
                                    >
                                      {t("session.userMessage")}
                                    </button>
                                  )}
                                  {reasoning.length > 0 ? (
                                    <button
                                      data-section-id={reasoningId}
                                      className={`session-message-nav-item ${
                                        activeSection === reasoningId
                                          ? "is-active"
                                          : ""
                                      }`}
                                      type="button"
                                      onClick={() =>
                                        selectSection(traceId, reasoningId)
                                      }
                                    >
                                      {t("session.thought")} ·{" "}
                                      {reasoning.length}
                                    </button>
                                  ) : null}
                                  {subagents.map(
                                    (subagent, subagentIndex) => {
                                      const sectionId =
                                        conversationSectionId(
                                          traceId,
                                          "subagent",
                                          subagentIndex,
                                        );

                                      return (
                                        <button
                                          data-section-id={sectionId}
                                          className={`session-message-nav-item ${
                                            activeSection === sectionId
                                              ? "is-active"
                                              : ""
                                          }`}
                                          type="button"
                                          key={subagent.id}
                                          onClick={() =>
                                            selectSection(
                                              traceId,
                                              sectionId,
                                            )
                                          }
                                        >
                                          {t("session.subagent")}:{" "}
                                          {subagent.name}
                                        </button>
                                      );
                                    },
                                  )}
                                  {tools.map((span, toolIndex) => {
                                    const sectionId = conversationSectionId(
                                      traceId,
                                      "tool",
                                      toolIndex,
                                    );

                                    return (
                                      <button
                                        data-section-id={sectionId}
                                        className={`session-message-nav-item ${
                                          activeSection === sectionId
                                            ? "is-active"
                                            : ""
                                        }`}
                                        type="button"
                                        key={span.id}
                                        onClick={() =>
                                          selectSection(traceId, sectionId)
                                        }
                                      >
                                        {t("session.toolCall")}: {span.name}
                                      </button>
                                    );
                                  })}
                                  {sources.length > 0 ? (
                                    <button
                                      data-section-id={conversationSectionId(
                                        traceId,
                                        "sources",
                                      )}
                                      className={`session-message-nav-item ${
                                        activeSection ===
                                        conversationSectionId(
                                          traceId,
                                          "sources",
                                        )
                                          ? "is-active"
                                          : ""
                                      }`}
                                      type="button"
                                      onClick={() =>
                                        selectSection(
                                          traceId,
                                          conversationSectionId(
                                            traceId,
                                            "sources",
                                          ),
                                        )
                                      }
                                    >
                                      {t("session.sources")} ·{" "}
                                      {sources.length}
                                    </button>
                                  ) : null}
                                  {finalSpan === undefined ? null : (
                                    <button
                                      data-section-id={assistantId}
                                      className={`session-message-nav-item ${
                                        activeSection === assistantId
                                          ? "is-active"
                                          : ""
                                      }`}
                                      type="button"
                                      onClick={() =>
                                        selectSection(traceId, assistantId)
                                      }
                                    >
                                      {t("session.assistantMessage")}
                                    </button>
                                  )}
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    </aside>
                    <div
                      className="session-conversation-resizer"
                      role="separator"
                      aria-label="Resize message navigation"
                      aria-orientation="vertical"
                      onPointerDown={beginConversationResize}
                    />
                    <section className="session-conversation-pane">
                      <div
                        className="session-conversation-scroll"
                        ref={conversationScrollRef}
                      >
                        {visibleConversations.map(
                          (conversation, index) => (
                            <div
                              id={conversationSectionId(
                                conversation.trace.id,
                                "run",
                              )}
                              key={conversation.trace.id}
                            >
                              <TraceConversationView
                                conversation={conversation}
                                index={index}
                                activeSection={activeSection}
                                onSelectSection={(sectionId) =>
                                  selectSection(
                                    conversation.trace.id,
                                    sectionId,
                                  )
                                }
                                onOpenTrace={
                                  focusTraceId === undefined
                                    ? () =>
                                        onOpenTrace(
                                          conversation.trace.id,
                                        )
                                    : undefined
                                }
                              />
                            </div>
                          ),
                        )}
                      </div>
                    </section>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="runs">
                <RunsExplorer
                  key={sessionId}
                  runs={scopedRuns}
                  conversations={conversations}
                  locale={locale}
                  canViewContent={canViewContent}
                  onOpenTrace={onOpenTrace}
                  onReplaySpan={onReplaySpan}
                />
              </TabsContent>
            </Tabs>
          </>
        )}
      </div>
    </SheetContent>
  );
}

type RunObservationKind = "run" | TraceSpanView["type"];

interface RunObservationNode {
  id: string;
  name: string;
  kind: RunObservationKind;
  status: string;
  startTime: string;
  endTime: string;
  durationMs: number;
  costMicros: number | null;
  inputTokens: number;
  outputTokens: number;
  children: RunObservationNode[];
}

interface RunTreeModel {
  run: TraceListItem;
  conversation: TraceConversation | undefined;
  children: RunObservationNode[];
}

function RunsExplorer({
  runs,
  conversations,
  locale,
  canViewContent,
  onOpenTrace,
  onReplaySpan,
}: {
  runs: TraceListItem[];
  conversations: TraceConversation[];
  locale: "en" | "zh-CN";
  canViewContent: boolean;
  onOpenTrace: (traceId: string) => void;
  onReplaySpan?: (trace: TraceView, span: TraceSpanView) => void;
}) {
  const { t } = useI18n();
  const models = runs.map<RunTreeModel>((run) => {
    const conversation = conversations.find(
      (candidate) => candidate.trace.id === run.traceId,
    );
    return {
      run,
      conversation,
      children:
        conversation === undefined
          ? []
          : buildRunObservationTree(conversation.spans),
    };
  });
  const roots = models.map((model) =>
    runObservationRoot(model, t("common.unknown")),
  );
  const allNodeIds = roots.flatMap((root) => [
    root.id,
    ...collectObservationIds(root.children),
  ]);
  const [view, setView] = useState<"tree" | "timeline">("tree");
  const [leftPaneWidth, setLeftPaneWidth] = useState(310);
  const [resizing, setResizing] = useState(false);
  const resizeStateRef = useRef<{
    startX: number;
    startWidth: number;
    minWidth: number;
    maxWidth: number;
  } | null>(null);
  const layoutRef = useRef<HTMLDivElement>(null);
  const [selectedId, setSelectedId] = useState<string | null>(
    allNodeIds[0] ?? null,
  );
  const [expandedIds, setExpandedIds] = useState<Set<string>>(
    () => new Set(allNodeIds),
  );

  useEffect(() => {
    if (allNodeIds.length === 0) {
      return;
    }

    setSelectedId((current) =>
      current !== null && allNodeIds.includes(current)
        ? current
        : allNodeIds[0] ?? null,
    );
    setExpandedIds((current) =>
      current.size === 0 ? new Set(allNodeIds) : current,
    );
  }, [conversations, runs]);

  useEffect(() => {
    if (view === "timeline") {
      setLeftPaneWidth((current) => Math.max(current, 430));
    }
  }, [view]);

  useEffect(() => {
    if (!resizing) {
      return;
    }

    const handlePointerMove = (event: PointerEvent) => {
      const state = resizeStateRef.current;
      if (state === null) {
        return;
      }

      setLeftPaneWidth(
        clamp(
          state.startWidth + event.clientX - state.startX,
          state.minWidth,
          state.maxWidth,
        ),
      );
    };
    const stopResizing = () => {
      resizeStateRef.current = null;
      setResizing(false);
    };

    document.body.classList.add("is-resizing-runs");
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", stopResizing);
    window.addEventListener("pointercancel", stopResizing);

    return () => {
      document.body.classList.remove("is-resizing-runs");
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", stopResizing);
      window.removeEventListener("pointercancel", stopResizing);
    };
  }, [resizing]);

  const beginResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const layout = layoutRef.current;
    if (layout === null) {
      return;
    }

    const layoutWidth = layout.getBoundingClientRect().width;
    const minWidth = 240;
    const maxWidth = Math.max(minWidth, layoutWidth - 320);
    resizeStateRef.current = {
      startX: event.clientX,
      startWidth: leftPaneWidth,
      minWidth,
      maxWidth,
    };
    setResizing(true);
    event.preventDefault();
  };

  const selectedModel =
    models.find(
      (model) =>
        model.run.traceId === selectedId ||
        hasObservation(
          roots.find(
            (root) => root.id === model.run.traceId,
          )?.children ?? [],
          selectedId,
        ),
    ) ?? models[0];
  const selectedSpan =
    selectedModel?.conversation?.spans.find(
      (span) => span.id === selectedId,
    ) ?? null;

  const toggleExpanded = (id: string) => {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  return (
    <div
      className={`session-runs-layout ${
        view === "timeline" && leftPaneWidth < 300
          ? "is-timeline-compact"
          : ""
      } ${resizing ? "is-resizing" : ""}`}
      ref={layoutRef}
      style={
        {
          "--runs-left-width": `${leftPaneWidth}px`,
        } as CSSProperties
      }
    >
      <aside className="session-observation-tree">
        <header className="session-observation-tree-header">
          <div>
            <Braces size={15} />
            <strong>{t("session.traceTree")}</strong>
            <span>{allNodeIds.length}</span>
          </div>
          <ToggleGroup
            className="session-observation-view-toggle"
            type="single"
            value={view}
            onValueChange={(value) => {
              if (value === "tree" || value === "timeline") {
                setView(value);
              }
            }}
            variant="outline"
            size="sm"
            spacing={0}
          >
            <ToggleGroupItem value="tree">
              {t("session.treeView")}
            </ToggleGroupItem>
            <ToggleGroupItem value="timeline">
              {t("session.timelineView")}
            </ToggleGroupItem>
          </ToggleGroup>
        </header>
        {view === "tree" ? (
          <div className="session-observation-tree-scroll">
            {roots.map((root) => (
              <RunObservationTree
                node={root}
                depth={0}
                expandedIds={expandedIds}
                selectedId={selectedId}
                key={root.id}
                onSelect={setSelectedId}
                onToggle={toggleExpanded}
              />
            ))}
          </div>
        ) : (
          <ObservationWaterfall
            roots={roots}
            selectedId={selectedId}
            onSelect={setSelectedId}
          />
        )}
      </aside>
      <div
        className="session-runs-resizer"
        role="separator"
        aria-label="Resize trace panel"
        aria-orientation="vertical"
        onPointerDown={beginResize}
      />
      <section className="session-observation-pane">
        {selectedModel === undefined ? (
          <div className="session-observation-empty">
            <strong>{t("session.selectObservation")}</strong>
            <p>{t("session.selectObservationHint")}</p>
          </div>
        ) : (
          <RunObservationDetail
            model={selectedModel}
            span={selectedSpan}
            locale={locale}
            canViewContent={canViewContent}
            onOpenTrace={() =>
              onOpenTrace(selectedModel.run.traceId)
            }
            onReplaySpan={
              selectedSpan !== null &&
              selectedModel.conversation !== undefined &&
              onReplaySpan !== undefined
                ? () => onReplaySpan(selectedModel.conversation!.trace, selectedSpan)
                : undefined
            }
          />
        )}
      </section>
    </div>
  );
}

function RunObservationTree({
  node,
  depth,
  expandedIds,
  selectedId,
  onSelect,
  onToggle,
}: {
  node: RunObservationNode;
  depth: number;
  expandedIds: ReadonlySet<string>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
}) {
  const expanded = expandedIds.has(node.id);
  const failed = node.status === "error" || node.status === "failed";

  return (
    <div
      className={`session-observation-tree-node ${
        node.children.length === 0
          ? "is-leaf"
          : expanded
            ? "is-expanded"
            : ""
      }`}
      data-depth={depth}
      style={{ "--tree-depth": depth } as CSSProperties}
    >
      <div
        className={`session-observation-tree-row ${
          selectedId === node.id ? "is-selected" : ""
        }`}
        style={{ paddingLeft: `${8 + depth * 20}px` }}
      >
        {node.children.length > 0 ? (
          <button
            className="session-observation-tree-toggle"
            type="button"
            aria-label={expanded ? "Collapse" : "Expand"}
            onClick={() => onToggle(node.id)}
          >
            <ChevronRight
              className={expanded ? "is-expanded" : ""}
              size={14}
            />
          </button>
        ) : (
          <span className="session-observation-tree-toggle" />
        )}
        <button
          className="session-observation-tree-item"
          type="button"
          onClick={() => onSelect(node.id)}
        >
          <span
            className={`session-observation-kind ${node.kind} ${
              failed ? "is-failed" : ""
            }`}
          >
            <ObservationKindIcon kind={node.kind} failed={failed} />
          </span>
          <span className="session-observation-tree-label">
            {node.name}
          </span>
          <span className="session-observation-tree-meta">
            {formatDuration(node.durationMs)}
          </span>
          {node.costMicros === null || node.costMicros === 0 ? null : (
            <span className="session-observation-tree-meta">
              {formatCost(node.costMicros)}
            </span>
          )}
        </button>
      </div>
      {expanded
        ? node.children.map((child) => (
            <RunObservationTree
              node={child}
              depth={depth + 1}
              expandedIds={expandedIds}
              selectedId={selectedId}
              key={child.id}
              onSelect={onSelect}
              onToggle={onToggle}
            />
          ))
        : null}
    </div>
  );
}

function RunObservationDetail({
  model,
  span,
  locale,
  canViewContent,
  onOpenTrace,
  onReplaySpan,
}: {
  model: RunTreeModel;
  span: TraceSpanView | null;
  locale: "en" | "zh-CN";
  canViewContent: boolean;
  onOpenTrace: () => void;
  onReplaySpan?: () => void;
}) {
  const { t } = useI18n();
  const [format, setFormat] = useState<"formatted" | "raw">("formatted");
  const [observationTab, setObservationTab] = useState<
    "preview" | "metadata" | "scores"
  >("preview");
  const parts =
    model.conversation === undefined
      ? null
      : getConversationParts(model.conversation);
  const title = span?.name ?? model.run.runName;
  const status = span?.status ?? model.run.runStatus ?? "unknown";
  const startTime = span?.startTime ?? model.run.startedAt;
  const latencyMs = span?.latencyMs ?? model.run.latencyMs ?? 0;
  const costMicros = span?.costMicros ?? model.run.costMicros ?? 0;
  const inputTokens = span?.inputTokens ?? model.run.inputTokens ?? 0;
  const outputTokens = span?.outputTokens ?? model.run.outputTokens ?? 0;
  const input =
    span?.input ??
    parts?.userMessage?.content ??
    t("session.noConversation");
  const output =
    span?.output ??
    parts?.finalSpan?.output ??
    t("session.noConversation");
  const failed = status === "error" || status === "failed";
  const metadata = observationMetadata(model, span);
  const scores =
    model.conversation?.trace.scores.filter(
      (score) => span === null || score.spanId === span.id,
    ) ?? [];
  const metadataPagination = useTablePagination(metadata.length, {
    resetKey: `${model.run.traceId}:${span?.id ?? "root"}:metadata`,
  });
  const scoresPagination = useTablePagination(scores.length, {
    resetKey: `${model.run.traceId}:${span?.id ?? "root"}:scores`,
  });
  const pageMetadata = metadata.slice(
    metadataPagination.startIndex,
    metadataPagination.endIndex,
  );
  const pageScores = scores.slice(
    scoresPagination.startIndex,
    scoresPagination.endIndex,
  );
  const rawInput =
    span?.input ?? parts?.rootSpan?.input ?? input;
  const rawOutput =
    span?.output ?? parts?.finalSpan?.output ?? output;
  const previewSections =
    span === null && format === "formatted"
      ? [
          {
            title: t("session.user"),
            formatted: input,
            raw: rawInput,
          },
          {
            title: t("session.assistant"),
            formatted: output,
            raw: rawOutput,
          },
        ]
      : [
          {
            title: t("session.input"),
            formatted: formatFormattedValue(rawInput),
            raw: rawInput,
          },
          {
            title: t("session.output"),
            formatted: formatFormattedValue(rawOutput),
            raw: rawOutput,
          },
        ];
  const metadataRaw = JSON.stringify(
    Object.fromEntries(metadata),
    null,
    2,
  );
  const metadataFormatted = metadata
    .map(([key, value]) => `${key}\t${value}`)
    .join("\n");
  const scoresRaw = JSON.stringify(scores, null, 2);
  const scoresFormatted = [
    [
      t("session.score"),
      t("session.value"),
      t("session.source"),
    ].join("\t"),
    ...scores.map((score) =>
      [
        score.name,
        JSON.stringify(score.value),
        score.source,
      ].join("\t"),
    ),
  ].join("\n");
  const copyValue =
    observationTab === "preview"
      ? previewSections
          .map(
            (section) =>
              `${section.title}\n${
                format === "formatted"
                  ? section.formatted
                  : section.raw
              }`,
          )
          .join("\n\n")
      : observationTab === "metadata"
        ? format === "raw"
          ? metadataRaw
          : metadataFormatted
        : format === "raw"
          ? scoresRaw
          : scoresFormatted;

  return (
    <Tabs
      value={observationTab}
      onValueChange={(value) =>
        setObservationTab(value as "preview" | "metadata" | "scores")
      }
      className="session-observation-detail-tabs"
    >
      <header className="session-observation-detail-header">
        <span
          className={`session-observation-kind ${
            span?.type ?? "run"
          } ${failed ? "is-failed" : ""}`}
        >
          <ObservationKindIcon
            kind={span?.type ?? "run"}
            failed={failed}
          />
        </span>
        <div className="session-observation-detail-heading">
          <div>
            <strong>{title}</strong>
            <span className={`session-run-status ${status}`}>
              {status}
            </span>
          </div>
          <small>
            {model.run.environment ?? t("common.unknown")}
            {" · "}
            {model.run.serviceVersion ?? t("common.unknown")}
          </small>
        </div>
        <div className="flex items-center gap-1.5">
          {span?.type === "llm" && onReplaySpan !== undefined ? (
            <Button
              variant="outline"
              size="xs"
              type="button"
              disabled={!canViewContent}
              title={
                canViewContent
                  ? t("traceDetail.replaySpan")
                  : t("traceDetail.replayRequiresContent")
              }
              onClick={onReplaySpan}
            >
              <Play size={12} />
              {t("traceDetail.replaySpan")}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="xs"
            type="button"
            onClick={onOpenTrace}
          >
            Open trace
            <ArrowUpRight />
          </Button>
        </div>
      </header>

      <div className="session-observation-metrics">
        <span>
          <Clock3 size={13} />
          {startTime === null
            ? t("session.noStart")
            : formatDateTime(startTime, locale)}
        </span>
        <span>{formatDuration(latencyMs)}</span>
        <span>{formatCost(costMicros)}</span>
        <span>
          {(inputTokens + outputTokens).toLocaleString()}{" "}
          {t("session.tokens")}
        </span>
      </div>

      <div className="session-observation-detail-toolbar">
        <TabsList variant="line">
          <TabsTrigger value="preview">
            {t("session.preview")}
          </TabsTrigger>
          <TabsTrigger value="metadata">
            {t("session.metadata")}
          </TabsTrigger>
          <TabsTrigger value="scores">
            {t("session.scores")}
          </TabsTrigger>
        </TabsList>
        <ToggleGroup
          className="session-observation-format ml-auto"
          type="single"
          value={format}
          onValueChange={(value) => {
            if (value === "formatted" || value === "raw") {
              setFormat(value);
            }
          }}
          variant="outline"
          size="sm"
          spacing={0}
        >
          <ToggleGroupItem value="formatted">
            {t("session.formatted")}
          </ToggleGroupItem>
          <ToggleGroupItem value="raw">
            {t("session.raw")}
          </ToggleGroupItem>
        </ToggleGroup>
        {observationTab !== "preview" && format === "formatted" ? (
          <CopyButton value={copyValue} />
        ) : null}
      </div>

      <TabsContent
        value="preview"
        className="session-observation-tab-content"
      >
        <div className="session-observation-io">
          {previewSections.map((section) => (
            <section key={section.title}>
              <div className="session-observation-section-heading">
                <h4>{section.title}</h4>
                {format === "formatted" ? (
                  <CopyButton value={section.formatted} />
                ) : null}
              </div>
              {format === "formatted" ? (
                <div className="session-observation-formatted-text">
                  {section.formatted}
                </div>
              ) : (
                <ObservationCodeBlock code={section.raw} />
              )}
            </section>
          ))}
        </div>
      </TabsContent>

      <TabsContent
        value="metadata"
        className="session-observation-tab-content"
      >
        {format === "formatted" ? (
          <>
          <Table className="session-observation-table">
            <TableHeader>
              <TableRow>
                <TableHead>{t("session.field")}</TableHead>
                <TableHead>{t("session.value")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageMetadata.map(([key, value]) => (
                <TableRow key={key}>
                  <TableCell>{key}</TableCell>
                  <TableCell>{value}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePagination
            pageIndex={metadataPagination.pageIndex}
            pageCount={metadataPagination.pageCount}
            pageSize={metadataPagination.pageSize}
            totalItems={metadata.length}
            onPageChange={metadataPagination.setPageIndex}
            onPageSizeChange={metadataPagination.setPageSize}
          />
          </>
        ) : (
          <ObservationCodeBlock code={metadataRaw} />
        )}
      </TabsContent>

      <TabsContent
        value="scores"
        className="session-observation-tab-content"
      >
        {format === "raw" ? (
          <ObservationCodeBlock code={scoresRaw} />
        ) : scores.length === 0 ? (
          <div className="session-observation-tab-empty">
            {t("session.noScores")}
          </div>
        ) : (
          <>
          <Table className="session-observation-table">
            <TableHeader>
              <TableRow>
                <TableHead>{t("session.score")}</TableHead>
                <TableHead>{t("session.value")}</TableHead>
                <TableHead>{t("session.source")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageScores.map((score) => (
                <TableRow key={score.scoreId}>
                  <TableCell>{score.name}</TableCell>
                  <TableCell>{JSON.stringify(score.value)}</TableCell>
                  <TableCell>{score.source}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePagination
            pageIndex={scoresPagination.pageIndex}
            pageCount={scoresPagination.pageCount}
            pageSize={scoresPagination.pageSize}
            totalItems={scores.length}
            onPageChange={scoresPagination.setPageIndex}
            onPageSizeChange={scoresPagination.setPageSize}
          />
          </>
        )}
      </TabsContent>
    </Tabs>
  );
}

function observationMetadata(
  model: RunTreeModel,
  span: TraceSpanView | null,
): Array<[string, string]> {
  if (span !== null) {
    return Object.entries(span.metadata);
  }

  const { run } = model;
  return [
    ["Trace ID", run.traceId],
    ["Session ID", run.sessionId ?? "unknown"],
    ["Application", run.appName ?? "unknown"],
    ["Task type", run.taskType ?? "unknown"],
    ["Model", run.model ?? "unknown"],
    ["Prompt version", run.promptVersion ?? "unknown"],
    ["Environment", run.environment ?? "unknown"],
    ["Service version", run.serviceVersion ?? "unknown"],
    ["Status", run.runStatus ?? "unknown"],
    ["Started", run.startedAt ?? "unknown"],
    ["Duration", formatDuration(run.latencyMs ?? 0)],
    ["Cost", formatCost(run.costMicros ?? 0)],
    [
      "Tokens",
      `${(
        (run.inputTokens ?? 0) + (run.outputTokens ?? 0)
      ).toLocaleString()}`,
    ],
  ];
}

function formatFormattedValue(value: string): string {
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed === "string") {
      return parsed;
    }
    return JSON.stringify(parsed, null, 2);
  } catch {
    return value;
  }
}

function ObservationCodeBlock({ code }: { code: string }) {
  return (
    <CodeBlock
      className="session-observation-code-block"
      code={code}
      language="json"
      showLineNumbers
    >
      <CodeBlockCopyButton className="absolute top-2 right-2 z-10" />
    </CodeBlock>
  );
}

function CopyButton({ value }: { value: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const timeoutRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
      }
    },
    [],
  );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
      }
      timeoutRef.current = window.setTimeout(
        () => setCopied(false),
        1500,
      );
    } catch {
      setCopied(false);
    }
  };

  return (
    <TooltipHint content={copied ? t("common.copied") : t("common.copy")}>
      <Button
        className="session-observation-copy"
        variant="ghost"
        size="icon-xs"
        type="button"
        aria-label={copied ? t("common.copied") : t("common.copy")}
        onClick={() => void copy()}
      >
        {copied ? <Check /> : <Copy />}
      </Button>
    </TooltipHint>
  );
}

function ObservationKindIcon({
  kind,
  failed,
}: {
  kind: RunObservationKind;
  failed: boolean;
}) {
  if (failed) {
    return <CircleAlert size={14} />;
  }

  switch (kind) {
    case "run":
      return <Braces size={14} />;
    case "agent":
      return <Bot size={14} />;
    case "llm":
      return <Sparkles size={14} />;
    case "tool":
      return <Wrench size={14} />;
    case "retrieval":
      return <FileText size={14} />;
  }
}

function buildRunObservationTree(
  spans: TraceSpanView[],
): RunObservationNode[] {
  const nodes = new Map<string, RunObservationNode>();
  const roots: RunObservationNode[] = [];

  for (const span of spans) {
    nodes.set(span.id, {
      id: span.id,
      name: span.name,
      kind: span.type,
      status: span.status,
      startTime: span.startTime,
      endTime: span.endTime,
      durationMs: span.latencyMs,
      costMicros: span.costMicros ?? null,
      inputTokens: span.inputTokens ?? 0,
      outputTokens: span.outputTokens ?? 0,
      children: [],
    });
  }

  for (const span of spans) {
    const node = nodes.get(span.id);
    if (node === undefined) {
      continue;
    }

    const parent =
      span.parentId === null ? undefined : nodes.get(span.parentId);
    if (parent === undefined) {
      roots.push(node);
    } else {
      parent.children.push(node);
    }
  }

  return roots;
}

function runObservationRoot(
  model: RunTreeModel,
  unknownStatus: string,
): RunObservationNode {
  const { run } = model;
  const startTime = run.startedAt ?? new Date(0).toISOString();
  const start = Date.parse(startTime);
  const endTime = Number.isFinite(start)
    ? new Date(start + (run.latencyMs ?? 0)).toISOString()
    : startTime;

  return {
    id: run.traceId,
    name: run.runName,
    kind: "run",
    status: run.runStatus ?? unknownStatus,
    startTime,
    endTime,
    durationMs: run.latencyMs ?? 0,
    costMicros: run.costMicros,
    inputTokens: run.inputTokens ?? 0,
    outputTokens: run.outputTokens ?? 0,
    children: model.children,
  };
}

function collectObservationIds(nodes: RunObservationNode[]): string[] {
  return nodes.flatMap((node) => [
    node.id,
    ...collectObservationIds(node.children),
  ]);
}

interface TimelineRow {
  node: RunObservationNode;
  depth: number;
}

function ObservationWaterfall({
  roots,
  selectedId,
  onSelect,
}: {
  roots: RunObservationNode[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const { t } = useI18n();
  const rows = roots.flatMap((root) => flattenTimelineRows([root], 0));
  const starts = rows
    .map((row) => Date.parse(row.node.startTime))
    .filter(Number.isFinite);
  const ends = rows
    .map((row) => Date.parse(row.node.endTime))
    .filter(Number.isFinite);
  const timelineStart =
    starts.length === 0 ? 0 : Math.min(...starts);
  const timelineEnd =
    ends.length === 0 ? timelineStart + 1 : Math.max(...ends);
  const totalMs = Math.max(timelineEnd - timelineStart, 1);

  return (
    <section className="session-observation-waterfall">
      <div className="session-observation-waterfall-header">
        <span>{t("session.observation")}</span>
        <div className="session-observation-waterfall-axis">
          {[0, 0.25, 0.5, 0.75, 1].map((fraction) => (
            <span
              key={fraction}
              style={{ left: `${fraction * 100}%` }}
            >
              {formatDuration(totalMs * fraction)}
            </span>
          ))}
        </div>
      </div>
      <div className="session-observation-waterfall-scroll">
        {rows.map(({ node, depth }) => {
          const start = Date.parse(node.startTime);
          const offset = Number.isFinite(start)
            ? Math.max(0, start - timelineStart)
            : 0;
          const left = Math.min(
            99,
            Math.max(0, (offset / totalMs) * 100),
          );
          const width = Math.min(
            100 - left,
            Math.max(1.5, (node.durationMs / totalMs) * 100),
          );
          const failed =
            node.status === "error" || node.status === "failed";

          return (
            <TooltipHint key={node.id} content={node.name}>
              <button
                className={`session-observation-waterfall-row ${
                  selectedId === node.id ? "is-selected" : ""
                }`}
                type="button"
                onClick={() => onSelect(node.id)}
              >
              <span
                className="session-observation-waterfall-name"
                style={{ paddingLeft: `${depth * 12}px` }}
              >
                <span
                  className={`session-observation-kind ${node.kind} ${
                    failed ? "is-failed" : ""
                  }`}
                >
                  <ObservationKindIcon
                    kind={node.kind}
                    failed={failed}
                  />
                </span>
                {node.name}
              </span>
              <span className="session-observation-waterfall-track">
                <span
                  className={`session-observation-waterfall-bar ${node.kind} ${
                    failed ? "is-failed" : ""
                  }`}
                  style={{
                    left: `${left}%`,
                    width: `${width}%`,
                  }}
                >
                  <span>{formatDuration(node.durationMs)}</span>
                  {node.costMicros === null ||
                  node.costMicros === 0 ? null : (
                    <span>{formatCost(node.costMicros)}</span>
                  )}
                </span>
              </span>
              </button>
            </TooltipHint>
          );
        })}
      </div>
    </section>
  );
}

function flattenTimelineRows(
  nodes: RunObservationNode[],
  depth: number,
): TimelineRow[] {
  return nodes.flatMap((node) => [
    { node, depth },
    ...flattenTimelineRows(node.children, depth + 1),
  ]);
}

function hasObservation(
  nodes: RunObservationNode[],
  id: string | null,
): boolean {
  return nodes.some(
    (node) =>
      node.id === id || hasObservation(node.children, id),
  );
}

function uniqueRunValues(
  runs: readonly TraceListItem[],
  key: "model" | "promptVersion" | "environment",
): string[] {
  return [
    ...new Set(
      runs
        .map((run) => run[key])
        .filter(
          (value): value is string =>
            value !== null &&
            value !== undefined &&
            value !== "" &&
            value !== "unknown",
        ),
    ),
  ];
}

function SessionSummaryStrip({
  session,
  focusedRun,
  scopedRuns,
}: {
  session: SessionDetail;
  focusedRun: TraceListItem | undefined;
  scopedRuns: TraceListItem[];
}) {
  const { t } = useI18n();
  const models = uniqueRunValues(scopedRuns, "model");
  const prompts = uniqueRunValues(scopedRuns, "promptVersion");
  const environments = uniqueRunValues(scopedRuns, "environment");
  const toolErrors =
    focusedRun?.toolErrorCount ?? session.toolErrorCount;

  return (
    <section className="session-summary-strip session-sheet-summary">
      <span>
        <strong>
          {(focusedRun?.latencyMs ?? session.durationMs) === null
            ? "—"
            : formatDuration(
                focusedRun?.latencyMs ?? session.durationMs ?? 0,
              )}
        </strong>
      </span>
      <span>
        <strong>
          {formatCost(
            focusedRun?.costMicros ?? session.totalCostMicros,
          )}
        </strong>
      </span>
      <span>
        <strong>
          {compactTokenCount(
            (focusedRun?.inputTokens ?? session.inputTokens) +
              (focusedRun?.outputTokens ?? session.outputTokens),
          )}
        </strong>
        {t("session.tokens")}
      </span>
      {models.length === 0 ? null : (
        <span>
          <strong>{models.join(", ")}</strong>
        </span>
      )}
      {prompts.length === 0 ? null : (
        <span>
          <strong>{prompts.join(", ")}</strong>
        </span>
      )}
      {environments.length === 0 ? null : (
        <span>
          <strong>{environments.join(", ")}</strong>
        </span>
      )}
      {toolErrors > 0 ? (
        <span className="is-error">
          <strong>{toolErrors.toLocaleString()}</strong>
          {t("sessions.toolErrors")}
        </span>
      ) : null}
      <div className="session-summary-apps">
        <span>
          {t("session.runCount", {
            count: focusedRun === undefined ? scopedRuns.length : 1,
          })}
        </span>
        {(focusedRun?.userId ?? session.userId) === null ||
        (focusedRun?.userId ?? session.userId) === undefined ? null : (
          <TooltipHint content={focusedRun?.userId ?? session.userId}>
            <span>
              {t("traces.user")}: {focusedRun?.userId ?? session.userId}
            </span>
          </TooltipHint>
        )}
        {(focusedRun?.appName === null ||
        focusedRun?.appName === undefined
          ? session.appNames
          : [focusedRun.appName]
        ).map((appName) => (
          <span key={appName}>{appName}</span>
        ))}
      </div>
    </section>
  );
}

function compactTokenCount(tokens: number): string {
  if (tokens < 1000) {
    return tokens.toLocaleString();
  }
  if (tokens < 1_000_000) {
    const value = (tokens / 1000).toFixed(tokens < 10_000 ? 1 : 0);
    return `${value.replace(/\.0$/, "")}k`;
  }
  const value = (tokens / 1_000_000).toFixed(1);
  return `${value.replace(/\.0$/, "")}m`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function SessionRun({
  run,
  index,
  locale,
  onOpen,
}: {
  run: TraceListItem;
  index: number;
  locale: "en" | "zh-CN";
  onOpen: () => void;
}) {
  const { t } = useI18n();
  return (
    <Button
      variant="ghost"
      className="session-run h-auto w-full justify-start p-0 text-left"
      type="button"
      onClick={onOpen}
    >
      <span className="session-run-sequence">{index + 1}</span>
      <span className="session-run-main">
        <span className="session-run-heading">
          <strong>{run.runName}</strong>
          <span className={`session-run-status ${run.runStatus ?? "unknown"}`}>
            {run.runStatus === null || run.runStatus === undefined
              ? t("common.unknown")
              : t(`traceStatus.${run.runStatus}` as TranslationKey)}
          </span>
        </span>
        <small>
          {run.appName ?? t("session.unknownApp")} ·{" "}
          {run.promptVersion ?? t("session.noPrompt")} ·{" "}
          {run.model ?? t("session.unknownModel")}
        </small>
        <span className="session-run-meta">
          <span>
            {run.startedAt === null
              ? t("session.unknownTime")
              : formatDateTime(run.startedAt, locale)}
          </span>
          <span>{formatDuration(run.latencyMs ?? 0)}</span>
          <span>{formatCost(run.costMicros ?? 0)}</span>
          <span>
            {t("session.toolErrorsCount", {
              count: run.toolErrorCount ?? 0,
            })}
          </span>
        </span>
      </span>
      <code>{run.traceId}</code>
    </Button>
  );
}

function formatDateTime(
  value: string,
  locale: "en" | "zh-CN",
): string {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Shanghai",
  }).format(new Date(value));
}
