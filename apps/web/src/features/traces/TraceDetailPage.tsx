import {
  Activity,
  ArrowLeft,
  Braces,
  Check,
  ClipboardCheck,
  Clock3,
  Database,
  Gauge,
  Link2,
  Search,
  Timer,
} from "lucide-react";
import { useEffect, useState } from "react";

import type {
  EvaluatorTemplate,
  MeResponse,
  ReviewIssueArea,
  ReviewStatus,
} from "@runprism/contracts";

import type {
  InspectorTab,
  ReviewInput,
  TraceSpanView,
  TraceView,
} from "./model.js";
import { fetchEvaluatorTemplates } from "../evaluations/api.js";
import {
  formatCost,
  formatDuration,
  MetadataGrid,
  MetaItem,
  Metric,
  spanTypeLabel,
  SpanTypeIcon,
  StatusBadge,
} from "./TracePrimitives.js";
import { TraceDatasetDialog } from "./TraceDatasetDialog.js";
import { TraceWaterfall } from "./TraceWaterfall.js";
import { SpanContentActions } from "./SpanContentActions.js";
import { buildTraceConversation } from "./api.js";
import { TraceConversationView } from "./TraceConversationView.js";
import { useI18n, type Locale, type TranslationKey } from "../../i18n.js";
import { Button } from "@/components/ui/button";
import { TooltipHint } from "@/components/ui/tooltip";
import { Badge } from "@/components/ui/badge";
import { ErrorAlert } from "@/components/ui/error-alert";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { SelectControl } from "@/components/ui/field";

export function TraceDetailPage({
  trace,
  selectedSpan,
  inspectorTab,
  onSelectSpan,
  onInspectorTab,
  onBack,
  me,
  reviewSubmitting,
  onSubmitReview,
  onOpenDatasets,
  onOpenEvaluations,
  onOpenSession,
  error,
}: {
  trace: TraceView;
  selectedSpan: TraceSpanView | null;
  inspectorTab: InspectorTab;
  onSelectSpan: (span: TraceSpanView) => void;
  onInspectorTab: (tab: InspectorTab) => void;
  onBack: () => void;
  me: MeResponse;
  reviewSubmitting: boolean;
  onSubmitReview: (input: ReviewInput) => Promise<void>;
  onOpenDatasets: () => void;
  onOpenEvaluations: (selection: {
    datasetId: string;
    revisionId: string;
  }) => void;
  onOpenSession: (sessionId: string) => void;
  error: string | null;
}) {
  const { locale, t } = useI18n();
  const [showDatasetDialog, setShowDatasetDialog] = useState(false);
  const [spanView, setSpanView] = useState<"tree" | "waterfall">("tree");
  const [spanQuery, setSpanQuery] = useState("");
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [conversationSection, setConversationSection] = useState<string | null>(
    null,
  );
  const conversation = buildTraceConversation(trace);
  const visibleSpans = trace.spans.filter((span) => {
    if (errorsOnly && span.status === "ok") {
      return false;
    }
    const query = spanQuery.trim().toLowerCase();
    if (query === "") {
      return true;
    }
    return (
      span.name.toLowerCase().includes(query) ||
      span.type.toLowerCase().includes(query) ||
      span.status.toLowerCase().includes(query) ||
      Object.values(span.metadata).some((value) =>
        value.toLowerCase().includes(query),
      )
    );
  });

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 1600);
    } catch {
      setLinkCopied(false);
    }
  };

  return (
    <div className="trace-detail-page">
      <div className="detail-heading">
        <div className="detail-title-row">
          <Button
            variant="ghost"
            size="icon-sm"
            className="back-button"
            type="button"
            aria-label={t("traceDetail.back")}
            onClick={onBack}
          >
            <ArrowLeft size={17} />
          </Button>
          <div>
            <div className="detail-title-line">
              <h1>{trace.runName}</h1>
              <StatusBadge status={trace.status} />
            </div>
            <div className="trace-identity">
              <code className="trace-id">{trace.id}</code>
              <span className={`ingest-state ${trace.ingestState}`}>
                {ingestStateLabel(trace.ingestState, t)}
              </span>
            </div>
          </div>
          <div className="detail-actions">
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
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={() => void copyLink()}
            >
              {linkCopied ? <Check size={14} /> : <Link2 size={14} />}
              {linkCopied
                ? t("traceDetail.copied")
                : t("traceDetail.copyLink")}
            </Button>
            {me.canReview ? (
              <TooltipHint
                content={
                  trace.ingestState === "sealed_complete"
                    ? t("traceDetail.addDatasetHelp")
                    : t("traceDetail.sealedHelp")
                }
              >
                <Button
                  size="sm"
                  type="button"
                  disabled={trace.ingestState !== "sealed_complete"}
                  onClick={() => setShowDatasetDialog(true)}
                >
                  <Database size={14} />
                  {t("traceDetail.addDataset")}
                </Button>
              </TooltipHint>
            ) : null}
          </div>
        </div>
        <div className="detail-metadata">
          <MetaItem label={t("traceDetail.app")} value={trace.appName} />
          <MetaItem label={t("common.task")} value={trace.taskType} />
          <MetaItem label={t("common.model")} value={trace.model} />
          <MetaItem label={t("common.prompt")} value={trace.promptVersion} />
          <MetaItem label={t("traceDetail.service")} value={trace.serviceVersion} />
          <MetaItem
            label={t("common.environment")}
            value={trace.environment}
          />
          <MetaItem label={t("shell.session")} value={trace.sessionId} />
        </div>
      </div>

      {error === null ? null : (
        <ErrorAlert message={error} className="detail-error" />
      )}

      {trace.credentialKind === "browser" ? <p className="text-sm text-muted-foreground">浏览器来源 · 状态与用户反馈由客户端声明</p> : null}
      {trace.usageKnown === false ? <p className="text-sm text-muted-foreground">部分模型调用未返回 usage，Token 与费用保持未知。</p> : null}
      <section className="trace-kpis">
        <Metric
          icon={<Timer size={16} />}
          label={t("traces.duration")}
          value={formatDuration(trace.latencyMs)}
          detail={t("traceDetail.steps", { count: trace.stepCount })}
        />
        <Metric
          icon={<Gauge size={16} />}
          label={t("traces.cost")}
          value={(trace.costKnown === false ? "—" : formatCost(trace.costMicros))}
          detail={t("traceDetail.totalCost")}
        />
        <Metric
          icon={<Braces size={16} />}
          label={t("traceDetail.inputTokens")}
          value={(trace.usageKnown === false ? "—" : trace.inputTokens.toLocaleString())}
          detail={t("traceDetail.allLlmCalls")}
        />
        <Metric
          icon={<Activity size={16} />}
          label={t("traceDetail.outputTokens")}
          value={(trace.usageKnown === false ? "—" : trace.outputTokens.toLocaleString())}
          detail={t("traceDetail.allLlmCalls")}
        />
      </section>

      <section
        className="trace-detail-conversation"
        aria-label={t("session.conversation")}
      >
        <div className="panel-heading">
          <div>
            <strong>{t("session.conversation")}</strong>
            <small>{t("session.userMessage")}</small>
          </div>
        </div>
        <div className="trace-detail-conversation-body">
          <TraceConversationView
            conversation={conversation}
            index={0}
            activeSection={conversationSection}
            onSelectSection={setConversationSection}
          />
        </div>
      </section>

      <section className="trace-inspector">
        <div className="span-tree-panel">
          <div className="panel-heading">
            <div>
              <strong>{t("traceDetail.executionTree")}</strong>
              <small>
                {t("traceDetail.visibleSpans", {
                  visible: visibleSpans.length,
                  total: trace.spans.length,
                })}
              </small>
            </div>
            <ToggleGroup
              className="span-view-toggle"
              type="single"
              size="sm"
              variant="outline"
              value={spanView}
              onValueChange={(value) => {
                if (value === "tree" || value === "waterfall") {
                  setSpanView(value);
                }
              }}
            >
              <ToggleGroupItem value="tree">
                {t("traceDetail.tree")}
              </ToggleGroupItem>
              <ToggleGroupItem value="waterfall">
                {t("traceDetail.waterfall")}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          <div className="span-filter-bar">
            <label>
              <Search size={13} />
              <Input
                value={spanQuery}
                onChange={(event) => setSpanQuery(event.target.value)}
                placeholder={t("traceDetail.findSpan")}
                aria-label={t("traceDetail.searchSpans")}
              />
            </label>
            <Button
              variant="ghost"
              size="sm"
              className={errorsOnly ? "active" : ""}
              type="button"
              onClick={() => setErrorsOnly((current) => !current)}
            >
              {t("traceDetail.errorsOnly")}
            </Button>
          </div>
          {spanView === "waterfall" ? (
            <TraceWaterfall
              spans={visibleSpans}
              selectedSpanId={selectedSpan?.id ?? null}
              onSelectSpan={onSelectSpan}
            />
          ) : (
            <div className="span-tree">
              {visibleSpans.length === 0 ? (
                <div className="span-filter-empty">
                  {t("traceDetail.noSpans")}
                </div>
              ) : (
                visibleSpans.map((span) => (
                  <Button
                    variant="ghost"
                    className={`span-row ${selectedSpan?.id === span.id ? "selected" : ""}`}
                    key={span.id}
                    type="button"
                    onClick={() => onSelectSpan(span)}
                    style={{ paddingLeft: `${18 + span.depth * 22}px` }}
                  >
                    <span className={`span-icon ${span.type}`}>
                      <SpanTypeIcon type={span.type} />
                    </span>
                    <span className="span-name">
                      <strong>{span.name}</strong>
                      <small>{spanTypeLabel(span.type)}</small>
                    </span>
                    <span className="span-stats">
                      <code>{formatDuration(span.latencyMs)}</code>
                      {span.inputTokens !== undefined ? (
                        <small>
                          {span.inputTokens.toLocaleString()} →{" "}
                          {span.outputTokens?.toLocaleString()}
                        </small>
                      ) : null}
                    </span>
                    {span.status !== "ok" ? (
                      <span className={`span-status ${span.status}`} />
                    ) : null}
                  </Button>
                ))
              )}
            </div>
          )}
        </div>

        <div className="span-detail-panel">
          {selectedSpan === null ? (
            <div className="inspector-empty">{t("traceDetail.selectSpan")}</div>
          ) : (
            <>
              <div className="panel-heading span-detail-heading">
                <div>
                  <span className={`span-icon ${selectedSpan.type}`}>
                    <SpanTypeIcon type={selectedSpan.type} />
                  </span>
                  <div>
                    <strong>{selectedSpan.name}</strong>
                    <small>
                      {spanTypeLabel(selectedSpan.type)} ·{" "}
                      {formatDuration(selectedSpan.latencyMs)}
                    </small>
                  </div>
                </div>
                <span className={`status-badge ${selectedSpan.status}`}>
                  {selectedSpan.status === "ok"
                    ? "OK"
                    : t(
                        selectedSpan.status === "error"
                          ? "spanStatus.error"
                          : "spanStatus.partial",
                      )}
                </span>
              </div>

              <Tabs
                value={inspectorTab}
                onValueChange={(value) =>
                  onInspectorTab(value as InspectorTab)
                }
              >
                <TabsList className="inspector-tabs">
                  {(["input", "output", "metadata"] as const).map((tab) => (
                    <TabsTrigger key={tab} value={tab}>
                      {tabLabel(tab, t)}
                    </TabsTrigger>
                  ))}
                </TabsList>
                <div className="inspector-content">
                {inspectorTab === "metadata" ? (
                  <MetadataGrid metadata={selectedSpan.metadata} />
                ) : (
                  <>
                    <SpanContentActions
                      traceId={trace.id}
                      span={selectedSpan}
                      tab={inspectorTab}
                      content={
                        inspectorTab === "input"
                          ? selectedSpan.input
                          : selectedSpan.output
                      }
                      downloadable={
                        inspectorTab === "input"
                          ? selectedSpan.inputDownloadable
                          : selectedSpan.outputDownloadable
                      }
                    />
                    <pre>
                      {inspectorTab === "input"
                        ? selectedSpan.input
                        : selectedSpan.output}
                    </pre>
                  </>
                )}
                </div>
              </Tabs>
            </>
          )}
        </div>
      </section>

      <ReviewPanel
        trace={trace}
        me={me}
        submitting={reviewSubmitting}
        onSubmit={onSubmitReview}
      />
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
    </div>
  );
}

export function ReviewPanel({
  trace,
  me,
  submitting,
  onSubmit,
}: {
  trace: TraceView;
  me: MeResponse;
  submitting: boolean;
  onSubmit: (input: ReviewInput) => Promise<void>;
}) {
  const { locale, t } = useI18n();
  const [status, setStatus] = useState<ReviewStatus>("open");
  const [issueArea, setIssueArea] = useState<ReviewIssueArea | "">("");
  const [comment, setComment] = useState("");
  const [evaluators, setEvaluators] = useState<EvaluatorTemplate[]>([]);
  const [judgmentEvaluatorId, setJudgmentEvaluatorId] = useState("");
  const [humanScore, setHumanScore] = useState("");

  useEffect(() => {
    if (!me.canReview) {
      return;
    }
    let active = true;
    void fetchEvaluatorTemplates()
      .then((templates) => {
        if (active) {
          setEvaluators(
            templates.filter(
              (template) => template.evaluator.kind === "llm_judge",
            ),
          );
        }
      })
      .catch(() => {
        if (active) {
          setEvaluators([]);
        }
      });
    return () => {
      active = false;
    };
  }, [me.canReview]);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await onSubmit({
      status,
      ...(issueArea === "" ? {} : { issueArea }),
      ...(comment.trim() === "" ? {} : { comment: comment.trim() }),
      ...(judgmentEvaluatorId !== "" && humanScore.trim() !== ""
        ? {
            humanJudgment: {
              evaluatorVersionId: judgmentEvaluatorId,
              score: Number(humanScore),
            },
          }
        : {}),
    });
    setComment("");
    setHumanScore("");
  };

  return (
    <section className="review-panel">
      <div className="review-panel-main">
        <div className="panel-heading">
          <div>
            <span className="review-heading-icon">
              <ClipboardCheck size={17} />
            </span>
            <div>
              <strong>{t("traceDetail.reviewTitle")}</strong>
              <small>{t("traceDetail.reviewHelp")}</small>
            </div>
          </div>
          <Badge
            variant="outline"
            className={`review-state ${trace.reviewStatus}`}
          >
            {reviewStateLabel(trace.reviewStatus, t)}
          </Badge>
        </div>

        {me.canReview ? (
          <form className="review-form" onSubmit={(event) => void submit(event)}>
            <label>
              <span>{t("traceDetail.decision")}</span>
              <SelectControl
                value={status}
                ariaLabel={t("traceDetail.decision")}
                onValueChange={(value) => setStatus(value as ReviewStatus)}
                options={[
                  {
                    value: "open",
                    label: t("traceDetail.needsFollowup"),
                  },
                  { value: "resolved", label: t("traces.resolved") },
                  { value: "ignored", label: t("traces.ignored") },
                ]}
              />
            </label>
            <label>
              <span>{t("traceDetail.issueArea")}</span>
              <SelectControl
                value={issueArea}
                ariaLabel={t("traceDetail.issueArea")}
                onValueChange={(value) =>
                  setIssueArea(value as ReviewIssueArea | "")
                }
                options={[
                  {
                    value: "",
                    label: t("traceDetail.unclassified"),
                  },
                  { value: "prompt", label: t("traceDetail.prompt") },
                  { value: "model", label: t("common.model") },
                  { value: "tool", label: t("traceDetail.tool") },
                  { value: "retrieval", label: t("traceDetail.retrieval") },
                  { value: "data", label: t("traceDetail.data") },
                  {
                    value: "infrastructure",
                    label: t("traceDetail.infrastructure"),
                  },
                  { value: "other", label: t("common.other") },
                ]}
              />
            </label>
            <div className="review-judgment-fields">
              <label>
                <span>{t("traceDetail.judgmentEvaluator")}</span>
                <SelectControl
                  value={judgmentEvaluatorId}
                  ariaLabel={t("traceDetail.judgmentEvaluator")}
                  onValueChange={setJudgmentEvaluatorId}
                  options={[
                    {
                      value: "",
                      label: t("traceDetail.noJudgment"),
                    },
                    ...evaluators.map((template) => ({
                      value: template.evaluatorId,
                      label: `${template.evaluator.name} v${template.evaluator.version}`,
                    })),
                  ]}
                />
              </label>
              <label>
                <span>{t("traceDetail.humanScore")}</span>
                <Input
                  type="number"
                  min="0"
                  max="1"
                  step="0.05"
                  value={humanScore}
                  disabled={judgmentEvaluatorId === ""}
                  onChange={(event) => setHumanScore(event.target.value)}
                  placeholder="0.00–1.00"
                />
              </label>
            </div>
            <label className="review-comment">
              <span>{t("traceDetail.reviewerNote")}</span>
              <Textarea
                value={comment}
                maxLength={4000}
                rows={3}
                onChange={(event) => setComment(event.target.value)}
                placeholder={t("traceDetail.reviewPlaceholder")}
              />
            </label>
            <Button
              size="sm"
              type="submit"
              disabled={submitting}
            >
              {submitting
                ? t("traceDetail.saving")
                : t("traceDetail.recordReview")}
            </Button>
          </form>
        ) : (
          <p className="permission-note">
            {t("traceDetail.reviewPermission")}
          </p>
        )}
      </div>

      <div className="review-history">
        <h2>{t("traceDetail.evaluations")}</h2>
        {trace.evaluationExecutions.length > 0 ? (
          <div className="execution-list">
            {trace.evaluationExecutions.map((execution) => (
              <article key={execution.executionId}>
                <div>
                  <strong>
                    {execution.evaluatorName} v{execution.evaluatorVersion}
                  </strong>
                  <span>{formatTimestamp(execution.createdAt, locale)}</span>
                </div>
                <p>
                  <Badge
                    variant="outline"
                    className={`score-source ${execution.trigger}`}
                  >
                    {executionTriggerLabel(execution.trigger, t)}
                  </Badge>
                  <code>{execution.spanId ?? "run"}</code>
                  <Badge
                    variant="outline"
                    className={`execution-status ${execution.status}`}
                  >
                    {executionStatusLabel(execution.status, t)}
                  </Badge>
                  {execution.score === null ? null : (
                    <strong className="score-value">
                      {execution.score.toFixed(2)}
                    </strong>
                  )}
                </p>
                {execution.reason === null && execution.error === null ? null : (
                  <small>{execution.reason ?? execution.error}</small>
                )}
              </article>
            ))}
          </div>
        ) : (
          <p>{t("traceDetail.noExecutions")}</p>
        )}

        <h2>{t("traceDetail.scores")}</h2>
        {trace.scores.length > 0 ? (
          <div className="score-list">
            {trace.scores.map((score) => (
              <article key={score.scoreId}>
                <div>
                  <strong>{score.name}</strong>
                  <span>{formatTimestamp(score.createdAt, locale)}</span>
                </div>
                <p>
                  <Badge
                    variant="outline"
                    className={`score-source ${score.source}`}
                  >
                    {scoreSourceLabel(score.source, t)}
                  </Badge>
                  <code>{score.spanId ?? "run"}</code>
                  <code>{score.evaluatorVersion}</code>
                  {score.value.score === undefined ? null : (
                    <strong className="score-value">
                      {formatScoreValue(score.value.score)}
                    </strong>
                  )}
                </p>
                {score.comment === null ? null : <small>{score.comment}</small>}
              </article>
            ))}
          </div>
        ) : (
          <p>{t("traceDetail.noScores")}</p>
        )}

        <h2>{t("traceDetail.activity")}</h2>
        {trace.reviews.length > 0 ? (
          <div className="review-list">
            {trace.reviews.map((review) => (
              <article key={review.reviewId}>
                <div>
                  <strong>{review.reviewerName}</strong>
                  <span>{formatTimestamp(review.createdAt, locale)}</span>
                </div>
                <p>
                  <Badge
                    variant="outline"
                    className={`review-state ${review.status}`}
                  >
                    {reviewStateLabel(review.status, t)}
                  </Badge>
                  {review.issueArea === null ? null : (
                    <code>{issueAreaLabel(review.issueArea, t)}</code>
                  )}
                  {review.humanJudgment === null ? null : (
                    <Badge
                      variant="outline"
                      className={`score-source ${
                        review.humanJudgment.passed ? "human" : "failed"
                      }`}
                    >
                      {review.humanJudgment.evaluatorName} ·{" "}
                      {review.humanJudgment.score.toFixed(2)}
                    </Badge>
                  )}
                </p>
                {review.comment === null ? null : <small>{review.comment}</small>}
              </article>
            ))}
          </div>
        ) : (
          <p>{t("traceDetail.noActivity")}</p>
        )}

        <h2>{t("traceDetail.feedback")}</h2>
        {trace.feedback.length > 0 ? (
          <div className="feedback-list">
            {trace.feedback.map((feedback) => (
              <article key={feedback.feedbackId}>
                <div>
                  <strong>{feedbackTypeLabel(feedback.type, t)}{feedback.credentialKind === "browser" ? " · 客户端声明" : ""}</strong>
                  <span>{formatTimestamp(feedback.createdAt, locale)}</span>
                </div>
                {feedback.comment === null ? null : (
                  <small>{feedback.comment}</small>
                )}
              </article>
            ))}
          </div>
        ) : (
          <p>{t("traceDetail.noFeedback")}</p>
        )}
      </div>
    </section>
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

function reviewStateLabel(
  value: TraceView["reviewStatus"],
  t: ReturnType<typeof useI18n>["t"],
): string {
  switch (value) {
    case "open":
      return t("traceDetail.needsFollowup");
    case "resolved":
      return t("traces.resolved");
    case "ignored":
      return t("traces.ignored");
    default:
      return t("traces.unreviewed");
  }
}

function formatScoreValue(value: unknown): string {
  return typeof value === "number" ? value.toFixed(2) : String(value);
}

function ingestStateLabel(
  value: string,
  t: ReturnType<typeof useI18n>["t"],
): string {
  switch (value) {
    case "open":
      return t("traceDetail.traceOpen");
    case "sealed_complete":
      return t("traceDetail.sealedComplete");
    case "sealed_partial":
      return t("traceDetail.sealedPartial");
    default:
      return value.replaceAll("_", " ");
  }
}

function executionTriggerLabel(
  value: string,
  t: ReturnType<typeof useI18n>["t"],
): string {
  if (
    value === "realtime" ||
    value === "async" ||
    value === "manual" ||
    value === "backfill" ||
    value === "deep_review"
  ) {
    return t(`execution.trigger.${value}` as TranslationKey);
  }
  return value.replaceAll("_", " ");
}

function executionStatusLabel(
  value: string,
  t: ReturnType<typeof useI18n>["t"],
): string {
  if (
    value === "queued" ||
    value === "running" ||
    value === "completed" ||
    value === "failed" ||
    value === "unscorable"
  ) {
    return t(`execution.status.${value}` as TranslationKey);
  }
  return value.replaceAll("_", " ");
}

function feedbackTypeLabel(
  value: string,
  t: ReturnType<typeof useI18n>["t"],
): string {
  if (
    value === "positive" ||
    value === "negative" ||
    value === "correction" ||
    value === "other"
  ) {
    return t(`feedback.${value}` as TranslationKey);
  }
  return value.replaceAll("_", " ");
}

function scoreSourceLabel(
  value: string,
  t: ReturnType<typeof useI18n>["t"],
): string {
  if (
    value === "user" ||
    value === "rule" ||
    value === "llm" ||
    value === "api"
  ) {
    return t(`scoreSource.${value}` as TranslationKey);
  }
  return value.replaceAll("_", " ");
}

function issueAreaLabel(
  value: ReviewIssueArea,
  t: ReturnType<typeof useI18n>["t"],
): string {
  switch (value) {
    case "prompt":
      return t("traceDetail.prompt");
    case "model":
      return t("common.model");
    case "tool":
      return t("traceDetail.tool");
    case "retrieval":
      return t("traceDetail.retrieval");
    case "data":
      return t("traceDetail.data");
    case "infrastructure":
      return t("traceDetail.infrastructure");
    case "other":
      return t("common.other");
  }
}

function formatTimestamp(value: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Shanghai",
  }).format(new Date(value));
}
