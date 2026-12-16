import {
  Activity,
  Braces,
  Clock3,
  Database,
  Gauge,
  Link2,
  Play,
  Wrench,
  X,
} from "lucide-react";
import { useState } from "react";

import type { MeResponse } from "@runprism/contracts";

import { buildTraceConversation } from "./api.js";
import type {
  InspectorTab,
  ReviewInput,
  TraceSpanView,
  TraceView,
} from "./model.js";
import {
  formatCost,
  formatDuration,
  MetadataGrid,
  spanTypeLabel,
  SpanTypeIcon,
} from "./TracePrimitives.js";
import { SpanContentActions } from "./SpanContentActions.js";
import { TraceConversationView } from "./TraceConversationView.js";
import { TraceDatasetDialog } from "./TraceDatasetDialog.js";
import { ReviewPanel } from "./TraceDetailPage.js";
import { useI18n } from "../../i18n.js";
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

export function TraceDetailSheet({
  trace,
  me,
  reviewSubmitting,
  onSubmitReview,
  onOpenSession,
  onOpenDatasets,
  onOpenEvaluations,
  onReplaySpan,
  error,
}: {
  trace: TraceView;
  me: MeResponse;
  reviewSubmitting: boolean;
  onSubmitReview: (input: ReviewInput) => Promise<void>;
  onOpenSession: (sessionId: string) => void;
  onOpenDatasets: () => void;
  onOpenEvaluations: (selection: {
    datasetId: string;
    revisionId: string;
  }) => void;
  onReplaySpan?: (span: TraceSpanView) => void;
  error: string | null;
}) {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<"conversation" | "spans" | "review">(
    "conversation",
  );
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(
    trace.spans[0]?.id ?? null,
  );
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("input");
  const [showDatasetDialog, setShowDatasetDialog] = useState(false);
  const conversation = buildTraceConversation(trace);
  const selectedSpan =
    trace.spans.find((span) => span.id === selectedSpanId) ?? null;

  return (
    <SheetContent
      side="right"
      showCloseButton={false}
      className="trace-detail-sheet session-detail-sheet"
      overlayClassName="session-detail-overlay"
    >
      <SheetHeader className="session-sheet-header">
        <div>
          <p className="eyebrow">{t("nav.traces")}</p>
          <SheetTitle>{trace.runName}</SheetTitle>
          <SheetDescription>
            <code>{trace.id}</code>
          </SheetDescription>
        </div>
        <div className="session-sheet-actions">
          {trace.sessionId === "unknown" ? null : (
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={() => onOpenSession(trace.sessionId)}
            >
              <Clock3 size={14} />
              {t("traceDetail.viewSession")}
            </Button>
          )}
          {me.canReview ? (
            <Button
              size="sm"
              type="button"
              disabled={trace.ingestState !== "sealed_complete"}
              onClick={() => setShowDatasetDialog(true)}
            >
              <Database size={14} />
              {t("traceDetail.addDataset")}
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            type="button"
            onClick={() =>
              void navigator.clipboard.writeText(window.location.href)
            }
          >
            <Link2 size={14} />
            {t("traceDetail.copyLink")}
          </Button>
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

      <div className="trace-sheet-body">
        {error === null ? null : (
          <ErrorAlert message={error} className="session-error" />
        )}
        <section className="session-summary-strip">
          <span>
            <Activity size={14} />
            <strong>1</strong>
            {t("session.traces")}
          </span>
          <span>
            <Clock3 size={14} />
            <strong>{formatDuration(trace.latencyMs)}</strong>
          </span>
          <span>
            <Gauge size={14} />
            <strong>{(trace.costKnown === false ? "—" : formatCost(trace.costMicros))}</strong>
          </span>
          <span>
            <Braces size={14} />
            <strong>
              {(trace.usageKnown === false ? "—" : (trace.inputTokens + trace.outputTokens).toLocaleString())}
            </strong>
            {t("session.tokens")}
          </span>
          <span>
            <Wrench size={14} />
            <strong>{trace.toolErrorCount.toLocaleString()}</strong>
            {t("sessions.toolErrors")}
          </span>
          <div className="session-summary-apps">
            <span>{trace.appName}</span>
          </div>
        </section>

        <Tabs
          value={activeTab}
          onValueChange={(value) =>
            setActiveTab(value as "conversation" | "spans" | "review")
          }
          className="trace-sheet-tabs"
        >
          <TabsList variant="line">
            <TabsTrigger value="conversation">
              {t("session.conversation")}
            </TabsTrigger>
            <TabsTrigger value="spans">
              {t("traceDetail.executionTree")}
            </TabsTrigger>
            <TabsTrigger value="review">
              {t("traceDetail.reviewTitle")}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="conversation">
            <div className="trace-sheet-conversation">
              <TraceConversationView
                conversation={conversation}
                index={0}
                activeSection={activeSection}
                onSelectSection={setActiveSection}
              />
            </div>
          </TabsContent>

          <TabsContent value="spans">
            <div className="trace-sheet-spans">
              <div className="trace-sheet-span-list">
                {trace.spans.map((span) => (
                  <Button
                    variant="ghost"
                    className={`trace-sheet-span-row ${
                      selectedSpan?.id === span.id ? "is-active" : ""
                    }`}
                    key={span.id}
                    type="button"
                    onClick={() => setSelectedSpanId(span.id)}
                    style={{ paddingLeft: `${14 + span.depth * 18}px` }}
                  >
                    <span className={`span-icon ${span.type}`}>
                      <SpanTypeIcon type={span.type} />
                    </span>
                    <span className="trace-sheet-span-name">
                      <strong>{span.name}</strong>
                      <small>{spanTypeLabel(span.type)}</small>
                    </span>
                    <code>{formatDuration(span.latencyMs)}</code>
                  </Button>
                ))}
              </div>
              <div className="trace-sheet-span-detail">
                {selectedSpan === null ? (
                  <div className="inspector-empty">
                    {t("traceDetail.selectSpan")}
                  </div>
                ) : (
                  <SpanDetail
                    traceId={trace.id}
                    span={selectedSpan}
                    tab={inspectorTab}
                    onTabChange={setInspectorTab}
                    canReplay={me.canViewContent}
                    onReplaySpan={onReplaySpan}
                  />
                )}
              </div>
            </div>
          </TabsContent>

          <TabsContent value="review">
            <ReviewPanel
              trace={trace}
              me={me}
              submitting={reviewSubmitting}
              onSubmit={onSubmitReview}
            />
          </TabsContent>
        </Tabs>
      </div>

      {showDatasetDialog ? (
        <TraceDatasetDialog
          trace={trace}
          onClose={() => setShowDatasetDialog(false)}
          onOpenDatasets={() => {
            setShowDatasetDialog(false);
            onOpenDatasets();
          }}
          onOpenEvaluations={(selection) => {
            setShowDatasetDialog(false);
            onOpenEvaluations(selection);
          }}
        />
      ) : null}
    </SheetContent>
  );
}

function SpanDetail({
  traceId,
  span,
  tab,
  onTabChange,
  canReplay,
  onReplaySpan,
}: {
  traceId: string;
  span: TraceSpanView;
  tab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  canReplay: boolean;
  onReplaySpan?: (span: TraceSpanView) => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <div className="trace-sheet-span-heading">
        <span className={`span-icon ${span.type}`}>
          <SpanTypeIcon type={span.type} />
        </span>
        <div>
          <strong>{span.name}</strong>
          <small>
            {spanTypeLabel(span.type)} · {formatDuration(span.latencyMs)}
          </small>
        </div>
        {span.type === "llm" && onReplaySpan !== undefined ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="ml-auto"
            disabled={!canReplay}
            title={
              canReplay
                ? t("traceDetail.replaySpan")
                : t("traceDetail.replayRequiresContent")
            }
            onClick={() => onReplaySpan(span)}
          >
            <Play size={12} />
            {t("traceDetail.replaySpan")}
          </Button>
        ) : null}
      </div>
      <Tabs
        value={tab}
        onValueChange={(value) => onTabChange(value as InspectorTab)}
      >
        <TabsList className="inspector-tabs">
          {(["input", "output", "metadata"] as const).map((item) => (
            <TabsTrigger key={item} value={item}>
              {tabLabel(item, t)}
            </TabsTrigger>
          ))}
        </TabsList>
        <div className="inspector-content">
          {tab === "metadata" ? (
            <MetadataGrid metadata={span.metadata} />
          ) : (
            <>
              <SpanContentActions
                traceId={traceId}
                span={span}
                tab={tab}
                content={tab === "input" ? span.input : span.output}
                downloadable={
                  tab === "input"
                    ? span.inputDownloadable
                    : span.outputDownloadable
                }
              />
              <pre>{tab === "input" ? span.input : span.output}</pre>
            </>
          )}
        </div>
      </Tabs>
    </>
  );
}

function tabLabel(
  tab: InspectorTab,
  t: ReturnType<typeof useI18n>["t"],
): string {
  switch (tab) {
    case "input":
      return t("traceDetail.input");
    case "output":
      return t("traceDetail.output");
    case "metadata":
      return t("traceDetail.metadata");
  }
}
