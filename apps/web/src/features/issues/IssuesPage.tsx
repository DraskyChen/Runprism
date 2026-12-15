import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  CircleAlert,
  Clock,
  Database,
  ExternalLink,
  Flag,
  FolderPlus,
  History,
  MinusCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type {
  Environment,
  IssueDetail,
  IssueEvent,
  IssueListResponse,
  IssueSignalSource,
  IssueStatus,
  IssueStatusFilter,
  IssueSummary,
  IssueTraceSample,
} from "@runprism/contracts";

import { useI18n } from "../../i18n.js";
import {
  resolveTimeWindow,
  type RunScope,
  type RunTimeRange,
} from "../../shared/console-url.js";
import {
  TraceDatasetDialog,
  type DatasetTraceTarget,
} from "../traces/TraceDatasetDialog.js";
import {
  createIssue,
  fetchIssueDetail,
  fetchIssues,
  linkIssueDatasetCase,
  removeIssueTrace,
  syncIssues,
  updateIssue,
} from "./api.js";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SelectControl } from "@/components/ui/field";
import { ErrorAlert } from "@/components/ui/error-alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";

export interface IssuesPageProps {
  scope: RunScope;
  onChangeScope: (next: RunScope) => void;
  selectedIssueId: string | null;
  onSelectIssue: (issueId: string | null) => void;
  canWrite: boolean;
  onInspectTrace: (traceId: string) => void;
  onOpenCandidates: () => void;
  onOpenDatasets: () => void;
  onOpenEvaluations: (selection?: {
    datasetId: string;
    revisionId: string;
  }) => void;
}

type StatusModalKind =
  | null
  | "awaiting_verification"
  | "verified"
  | "ignored";

const STATUS_FILTERS: IssueStatusFilter[] = [
  "open",
  "new",
  "investigating",
  "awaiting_verification",
  "reopened",
  "verified",
  "ignored",
  "all",
];

export function IssuesPage({
  scope,
  onChangeScope,
  selectedIssueId,
  onSelectIssue,
  canWrite,
  onInspectTrace,
  onOpenCandidates,
  onOpenDatasets,
  onOpenEvaluations,
}: IssuesPageProps) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";

  const [statusFilter, setStatusFilter] = useState<IssueStatusFilter>("open");
  const [searchText, setSearchText] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [listData, setListData] = useState<IssueListResponse | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [detail, setDetail] = useState<IssueDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [syncing, setSyncing] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createTitle, setCreateTitle] = useState("");
  const [createSignal, setCreateSignal] =
    useState<IssueSignalSource>("manual");
  const [createTraceId, setCreateTraceId] = useState("");
  const [createNote, setCreateNote] = useState("");
  const [createCritical, setCreateCritical] = useState(false);

  const [statusModal, setStatusModal] = useState<StatusModalKind>(null);
  const [modalFixedVersion, setModalFixedVersion] = useState("");
  const [modalReportUrl, setModalReportUrl] = useState("");
  const [modalIgnoredReason, setModalIgnoredReason] = useState("");
  const [modalNote, setModalNote] = useState("");

  const [datasetDialogSample, setDatasetDialogSample] =
    useState<IssueTraceSample | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedSearch(searchText.trim()),
      220,
    );
    return () => window.clearTimeout(timer);
  }, [searchText]);

  const loadList = useCallback(async () => {
    setListLoading(true);
    setListError(null);
    try {
      const window = resolveTimeWindow(scope);
      const result = await fetchIssues({
        status: statusFilter,
        ...(scope.environment !== "all"
          ? { environment: scope.environment as Environment }
          : {}),
        ...(scope.appName !== "" ? { appName: scope.appName } : {}),
        ...(scope.serviceVersion !== ""
          ? { serviceVersion: scope.serviceVersion }
          : {}),
        startedAfter: window.startedAfter,
        startedBefore: window.startedBefore,
        ...(debouncedSearch !== "" ? { search: debouncedSearch } : {}),
        limit: 100,
      });
      setListData(result);
    } catch (error) {
      setListError(
        error instanceof Error
          ? error.message
          : t("issues.loadError"),
      );
    } finally {
      setListLoading(false);
    }
  }, [scope, statusFilter, debouncedSearch, t]);

  useEffect(() => {
    if (selectedIssueId === null) {
      void loadList();
    }
  }, [selectedIssueId, loadList]);

  const loadDetail = useCallback(
    async (issueId: string) => {
      setDetailLoading(true);
      setDetailError(null);
      try {
        const result = await fetchIssueDetail(issueId);
        setDetail(result);
      } catch (error) {
        setDetailError(
          error instanceof Error ? error.message : t("issues.loadError"),
        );
      } finally {
        setDetailLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    if (selectedIssueId !== null) {
      setActionError(null);
      setActionNotice(null);
      void loadDetail(selectedIssueId);
    } else {
      setDetail(null);
    }
  }, [selectedIssueId, loadDetail]);

  const handleSync = async () => {
    if (!canWrite || syncing) {
      return;
    }
    setSyncing(true);
    setActionError(null);
    try {
      const result = await syncIssues(500);
      setActionNotice(
        isZh
          ? `已扫描 ${result.scannedTraces} 条异常运行，更新 ${result.issuesTouched} 个问题关联`
          : `Scanned ${result.scannedTraces} error runs and updated ${result.issuesTouched} issue links`,
      );
      if (selectedIssueId !== null) {
        await loadDetail(selectedIssueId);
      } else {
        await loadList();
      }
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : t("issues.syncFailed"),
      );
    } finally {
      setSyncing(false);
    }
  };

  const handleCreateIssue = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canWrite || createTitle.trim() === "") {
      return;
    }
    setActionBusy(true);
    setActionError(null);
    try {
      const created = await createIssue({
        title: createTitle.trim(),
        signalSource: createSignal,
        ...(scope.environment !== "all"
          ? { environment: scope.environment }
          : {}),
        ...(scope.appName !== "" ? { appName: scope.appName } : {}),
        ...(createTraceId.trim() !== ""
          ? { traceId: createTraceId.trim() }
          : {}),
        ...(createNote.trim() !== "" ? { note: createNote.trim() } : {}),
        isCritical: createCritical,
      });
      setCreateOpen(false);
      setCreateTitle("");
      setCreateTraceId("");
      setCreateNote("");
      setCreateCritical(false);
      onSelectIssue(created.issueId);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : t("issues.actionFailed"),
      );
    } finally {
      setActionBusy(false);
    }
  };

  const applyQuickUpdate = async (
    issueId: string,
    payload: Parameters<typeof updateIssue>[1],
    notice?: string,
  ) => {
    if (!canWrite) {
      return;
    }
    setActionBusy(true);
    setActionError(null);
    try {
      const updated = await updateIssue(issueId, payload);
      setDetail(updated);
      if (notice) {
        setActionNotice(notice);
      }
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : t("issues.actionFailed"),
      );
    } finally {
      setActionBusy(false);
    }
  };

  const openStatusModal = (kind: StatusModalKind) => {
    if (detail === null || kind === null) {
      return;
    }
    setActionError(null);
    setModalFixedVersion(
      detail.fixedServiceVersion ?? detail.serviceVersions[0] ?? "",
    );
    setModalReportUrl(detail.verifiedReportUrl ?? "");
    setModalIgnoredReason(detail.ignoredReason ?? "");
    setModalNote("");
    setStatusModal(kind);
  };

  const submitStatusModal = async (event: React.FormEvent) => {
    event.preventDefault();
    if (detail === null || statusModal === null) {
      return;
    }
    const payload: Parameters<typeof updateIssue>[1] = {
      status: statusModal,
      ...(modalNote.trim() !== "" ? { note: modalNote.trim() } : {}),
    };
    if (statusModal === "awaiting_verification" || statusModal === "verified") {
      payload.fixedServiceVersion = modalFixedVersion.trim();
    }
    if (statusModal === "verified" && modalReportUrl.trim() !== "") {
      payload.verifiedReportUrl = modalReportUrl.trim();
    }
    if (statusModal === "ignored") {
      payload.ignoredReason = modalIgnoredReason.trim();
    }

    setActionBusy(true);
    setActionError(null);
    try {
      const updated = await updateIssue(detail.issueId, payload);
      setDetail(updated);
      setStatusModal(null);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : t("issues.actionFailed"),
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleRemoveSample = async (traceId: string) => {
    if (detail === null || !canWrite) {
      return;
    }
    const reason = window.prompt(
      isZh
        ? "请输入将该样本移出此问题的原因（可选）："
        : "Reason for removing this misclassified sample (optional):",
      "",
    );
    if (reason === null) {
      return;
    }
    setActionBusy(true);
    setActionError(null);
    try {
      const updated = await removeIssueTrace(detail.issueId, traceId, {
        ...(reason.trim() !== "" ? { reason: reason.trim() } : {}),
      });
      setDetail(updated);
      setActionNotice(
        isZh ? "已将该样本移出当前问题，并记录审计日志。" : "Sample removed from issue and logged.",
      );
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : t("issues.actionFailed"),
      );
    } finally {
      setActionBusy(false);
    }
  };

  if (selectedIssueId !== null) {
    return (
      <section className="page flex flex-col gap-5 pb-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onSelectIssue(null)}
          >
            <ArrowLeft size={14} />
            <span>{t("issues.backToList")}</span>
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            {detail !== null && canWrite ? (
              <Button
                type="button"
                variant={detail.isCritical ? "default" : "outline"}
                size="sm"
                disabled={actionBusy}
                onClick={() =>
                  void applyQuickUpdate(detail.issueId, {
                    isCritical: !detail.isCritical,
                  })
                }
              >
                <Flag size={13} />
                <span>
                  {detail.isCritical
                    ? t("issues.unmarkCritical")
                    : t("issues.markCritical")}
                </span>
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void loadDetail(selectedIssueId)}
              disabled={detailLoading}
            >
              <RefreshCw size={13} className={detailLoading ? "animate-spin" : ""} />
              <span>{t("common.refresh")}</span>
            </Button>
          </div>
        </div>

        {detailError !== null ? <ErrorAlert message={detailError} /> : null}
        {actionError !== null ? <ErrorAlert message={actionError} /> : null}
        {actionNotice !== null ? (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
            {actionNotice}
          </div>
        ) : null}

        {detailLoading && detail === null ? (
          <div className="rounded-xl border border-border bg-card p-8 text-sm text-muted-foreground">
            {t("common.loading")}
          </div>
        ) : detail !== null ? (
          <IssueDetailPanel
            detail={detail}
            canWrite={canWrite}
            actionBusy={actionBusy}
            isZh={isZh}
            onInspectTrace={onInspectTrace}
            onOpenDatasets={onOpenDatasets}
            onOpenEvaluations={onOpenEvaluations}
            onQuickStatus={(status) =>
              void applyQuickUpdate(detail.issueId, { status })
            }
            onOpenStatusModal={openStatusModal}
            onClearRecurrence={() =>
              void applyQuickUpdate(
                detail.issueId,
                { clearSuspectedRecurrence: true, note: "Manual review confirmed not a recurrence" },
                isZh ? "已清除疑似复发提示" : "Cleared suspected recurrence notice",
              )
            }
            onCreateCase={(sample) => setDatasetDialogSample(sample)}
            onRemoveSample={(traceId) => void handleRemoveSample(traceId)}
          />
        ) : null}

        {datasetDialogSample !== null && detail !== null ? (
          <TraceDatasetDialog
            trace={sampleToDatasetTarget(datasetDialogSample)}
            defaultCaseId={`issue-${detail.issueId.slice(0, 6)}-${datasetDialogSample.traceId.slice(0, 6)}`}
            duplicateWarning={
              datasetDialogSample.linkedCaseCount > 0
                ? isZh
                  ? `该样本已关联 ${datasetDialogSample.linkedCaseCount} 条回归用例，重复创建可能会导致数据集冗余，请确认是否继续。`
                  : `This sample already has ${datasetDialogSample.linkedCaseCount} linked regression case(s). Confirm before creating another.`
                : null
            }
            onRevisionCreated={async ({ datasetId, revisionId, caseId }) => {
              const linked = await linkIssueDatasetCase(detail.issueId, {
                datasetId,
                datasetRevisionId: revisionId,
                caseId,
                sourceTraceId: datasetDialogSample.traceId,
              });
              await loadDetail(detail.issueId);
              if (linked.duplicateForTrace) {
                setActionNotice(
                  isZh
                    ? `用例 ${caseId} 已关联到当前问题（注意：该样本此前已存在关联用例）。`
                    : `Case ${caseId} linked to issue (note: sample already had a linked case).`,
                );
              } else {
                setActionNotice(
                  isZh
                    ? `已将回归用例 ${caseId} 关联到当前问题。`
                    : `Linked regression case ${caseId} to this issue.`,
                );
              }
            }}
            onClose={() => setDatasetDialogSample(null)}
            onOpenDatasets={() => {
              setDatasetDialogSample(null);
              onOpenDatasets();
            }}
            onOpenEvaluations={(sel) => {
              setDatasetDialogSample(null);
              onOpenEvaluations(sel);
            }}
          />
        ) : null}

        {statusModal !== null && detail !== null ? (
          <Dialog
            open
            onOpenChange={(open) => {
              if (!open && !actionBusy) {
                setStatusModal(null);
              }
            }}
          >
            <DialogContent className="sm:max-w-[460px]">
              <DialogTitle>
                {statusModal === "awaiting_verification"
                  ? t("issues.modalAwaitingTitle")
                  : statusModal === "verified"
                    ? t("issues.modalVerifiedTitle")
                    : t("issues.modalIgnoredTitle")}
              </DialogTitle>
              <DialogDescription>
                {statusModal === "awaiting_verification"
                  ? t("issues.modalAwaitingDesc")
                  : statusModal === "verified"
                    ? t("issues.modalVerifiedDesc")
                    : t("issues.modalIgnoredDesc")}
              </DialogDescription>
              <form
                className="flex flex-col gap-3 pt-2"
                onSubmit={(event) => void submitStatusModal(event)}
              >
                {statusModal === "awaiting_verification" &&
                detail.linkedCaseCount < 1 ? (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                    {t("issues.needLinkedCaseWarning")}
                  </div>
                ) : null}

                {statusModal === "awaiting_verification" ||
                statusModal === "verified" ? (
                  <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                    <span>{t("issues.fixedVersionLabel")}</span>
                    <Input
                      required
                      value={modalFixedVersion}
                      onChange={(event) =>
                        setModalFixedVersion(event.target.value)
                      }
                      placeholder="e.g. v1.2.0"
                    />
                  </label>
                ) : null}

                {statusModal === "verified" ? (
                  <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                    <span>{t("issues.verifiedReportUrlLabel")}</span>
                    <Input
                      value={modalReportUrl}
                      onChange={(event) =>
                        setModalReportUrl(event.target.value)
                      }
                      placeholder="https://... or /console?view=evaluations"
                    />
                  </label>
                ) : null}

                {statusModal === "ignored" ? (
                  <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                    <span>{t("issues.ignoredReasonLabel")}</span>
                    <Input
                      required
                      value={modalIgnoredReason}
                      onChange={(event) =>
                        setModalIgnoredReason(event.target.value)
                      }
                      placeholder={
                        isZh
                          ? "例如：已知压测演练触发、外部依赖计划维护"
                          : "e.g. Synthetic load test or planned dependency outage"
                      }
                    />
                  </label>
                ) : null}

                <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                  <span>{t("issues.noteOptional")}</span>
                  <Input
                    value={modalNote}
                    onChange={(event) => setModalNote(event.target.value)}
                    placeholder={
                      isZh ? "补充变更说明（可选）" : "Optional audit note"
                    }
                  />
                </label>

                <div className="flex justify-end gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={actionBusy}
                    onClick={() => setStatusModal(null)}
                  >
                    {t("common.cancel")}
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={
                      actionBusy ||
                      (statusModal === "awaiting_verification" &&
                        detail.linkedCaseCount < 1)
                    }
                  >
                    {t("common.confirm")}
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>
        ) : null}
      </section>
    );
  }

  const counts = listData?.counts;
  const items = listData?.items ?? [];

  return (
    <section className="page flex flex-col gap-5 pb-10">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-foreground">
              {t("issues.title")}
            </h1>
            {counts !== undefined ? (
              <span className="rounded-full border border-border bg-secondary/70 px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                {isZh ? `${counts.open} 个未解决` : `${counts.open} open`}
              </span>
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">
            {t("issues.subtitle")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onOpenCandidates}
          >
            <span>{t("issues.viewCandidatesTab")}</span>
          </Button>
          {canWrite ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleSync()}
                disabled={syncing}
              >
                <RefreshCw
                  size={13}
                  className={syncing ? "animate-spin" : ""}
                />
                <span>{t("issues.syncNow")}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setActionError(null);
                  setCreateOpen(true);
                }}
              >
                <Plus size={14} />
                <span>{t("issues.createManual")}</span>
              </Button>
            </>
          ) : null}
        </div>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {STATUS_FILTERS.map((key) => {
            const active = statusFilter === key;
            const count = counts ? countForKey(counts, key) : null;
            return (
              <button
                key={key}
                type="button"
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary/60 text-muted-foreground hover:bg-secondary hover:text-foreground"
                }`}
                onClick={() => setStatusFilter(key)}
              >
                <span>{statusLabel(key, isZh)}</span>
                {count !== null ? (
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[11px] tabular-nums ${
                      active
                        ? "bg-primary-foreground/20 text-primary-foreground"
                        : "bg-background/80 text-foreground"
                    }`}
                  >
                    {count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg border border-border bg-background p-0.5">
            {(["24h", "7d", "30d"] as RunTimeRange[]).map((range) => (
              <button
                key={range}
                type="button"
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  scope.timeRange === range
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                onClick={() =>
                  onChangeScope({
                    ...scope,
                    timeRange: range,
                    startedAfter: undefined,
                    startedBefore: undefined,
                  })
                }
              >
                {range}
              </button>
            ))}
          </div>

          <SelectControl
            className="w-[155px]"
            ariaLabel={t("common.environment")}
            value={scope.environment}
            onValueChange={(value) =>
              onChangeScope({ ...scope, environment: value })
            }
            options={[
              { value: "all", label: t("common.allEnvironments") },
              { value: "prod", label: "prod" },
              { value: "staging", label: "staging" },
              { value: "dev", label: "dev" },
              { value: "test", label: "test" },
            ]}
          />

          <div className="relative">
            <Search
              size={13}
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
              placeholder={t("issues.searchPlaceholder")}
              className="h-8 w-52 pl-8 text-xs"
            />
          </div>
        </div>
      </div>

      {listError !== null ? <ErrorAlert message={listError} /> : null}
      {actionError !== null ? <ErrorAlert message={actionError} /> : null}
      {actionNotice !== null ? (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
          {actionNotice}
        </div>
      ) : null}

      {listLoading && listData === null ? (
        <div className="rounded-xl border border-border bg-card p-8 text-sm text-muted-foreground">
          {t("common.loading")}
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-card/50 px-6 py-12 text-center">
          <CheckCircle2 size={24} className="text-emerald-600" />
          <div className="flex flex-col gap-1">
            <strong className="text-sm font-medium text-foreground">
              {t("issues.emptyTitle")}
            </strong>
            <p className="max-w-md text-xs text-muted-foreground">
              {t("issues.emptyHelp")}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {scope.timeRange === "24h" ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  onChangeScope({
                    ...scope,
                    timeRange: "30d",
                    startedAfter: undefined,
                    startedBefore: undefined,
                  })
                }
              >
                {isZh ? "切换到最近 30 天" : "Switch to last 30d"}
              </Button>
            ) : null}
            {canWrite ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleSync()}
                disabled={syncing}
              >
                <RefreshCw
                  size={13}
                  className={syncing ? "animate-spin" : ""}
                />
                <span>{t("issues.syncNow")}</span>
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-secondary/40 text-[11px] font-medium text-muted-foreground">
                <th className="px-4 py-2.5">{t("issues.colSummary")}</th>
                <th className="px-3 py-2.5">{t("issues.colStatus")}</th>
                <th className="px-3 py-2.5">{t("issues.colImpact")}</th>
                <th className="px-3 py-2.5">{t("issues.colSessions")}</th>
                <th className="px-3 py-2.5">{t("issues.colVersions")}</th>
                <th className="px-3 py-2.5">{t("issues.colCases")}</th>
                <th className="px-3 py-2.5">{t("issues.colLastSeen")}</th>
                <th className="px-4 py-2.5 !text-right">{t("issues.colActions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((issue) => (
                <IssueTableRow
                  key={issue.issueId}
                  issue={issue}
                  isZh={isZh}
                  onOpen={() => onSelectIssue(issue.issueId)}
                  onInspectTrace={onInspectTrace}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {createOpen ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !actionBusy) {
              setCreateOpen(false);
            }
          }}
        >
          <DialogContent className="sm:max-w-[480px]">
            <DialogTitle>{t("issues.createManual")}</DialogTitle>
            <DialogDescription>{t("issues.createManualHelp")}</DialogDescription>
            <form
              className="flex flex-col gap-3 pt-2"
              onSubmit={(event) => void handleCreateIssue(event)}
            >
              <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                <span>{t("issues.issueTitleLabel")}</span>
                <Input
                  required
                  value={createTitle}
                  onChange={(event) => setCreateTitle(event.target.value)}
                  placeholder={
                    isZh
                      ? "例如：退款场景下负反馈集中，未核验订单状态"
                      : "e.g. Negative feedback spike on refund flows"
                  }
                />
              </label>

              <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                <span>{t("issues.signalSourceLabel")}</span>
                <SelectControl
                  value={createSignal}
                  onValueChange={(value) =>
                    setCreateSignal(value as IssueSignalSource)
                  }
                  options={[
                    { value: "manual", label: signalLabel("manual", isZh) },
                    {
                      value: "negative_feedback",
                      label: signalLabel("negative_feedback", isZh),
                    },
                    {
                      value: "review_open",
                      label: signalLabel("review_open", isZh),
                    },
                    {
                      value: "evaluation_failed",
                      label: signalLabel("evaluation_failed", isZh),
                    },
                  ]}
                />
              </label>

              <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                <span>{t("issues.initialTraceOptional")}</span>
                <Input
                  value={createTraceId}
                  onChange={(event) => setCreateTraceId(event.target.value)}
                  placeholder="trace_id"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                <span>{t("issues.noteOptional")}</span>
                <Input
                  value={createNote}
                  onChange={(event) => setCreateNote(event.target.value)}
                  placeholder={
                    isZh ? "问题背景或复现线索" : "Context or reproduction notes"
                  }
                />
              </label>

              <label className="flex items-center gap-2 text-xs text-foreground">
                <input
                  type="checkbox"
                  checked={createCritical}
                  onChange={(event) => setCreateCritical(event.target.checked)}
                />
                <span>{t("issues.markCritical")}</span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={actionBusy}
                  onClick={() => setCreateOpen(false)}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={actionBusy || createTitle.trim() === ""}
                >
                  {t("common.create")}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}
    </section>
  );
}

function IssueTableRow({
  issue,
  isZh,
  onOpen,
  onInspectTrace,
}: {
  issue: IssueSummary;
  isZh: boolean;
  onOpen: () => void;
  onInspectTrace: (traceId: string) => void;
}) {
  return (
    <tr
      className="cursor-pointer transition-colors hover:bg-secondary/35"
      onClick={onOpen}
    >
      <td className="max-w-[380px] px-4 py-3">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {issue.isCritical ? (
              <span className="inline-flex items-center gap-1 rounded bg-red-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 dark:text-red-300">
                <Flag size={10} />
                {isZh ? "关键" : "Critical"}
              </span>
            ) : null}
            {issue.suspectedRecurrence ? (
              <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                <AlertTriangle size={10} />
                {isZh ? "疑似复发" : "Suspected recurrence"}
              </span>
            ) : null}
            <span className="truncate font-medium text-foreground">
              {issue.title}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            <span>{signalLabel(issue.signalSource, isZh)}</span>
            {issue.environment ? (
              <span className="rounded bg-secondary px-1.5 py-0.2 font-mono text-[10px]">
                {issue.environment}
              </span>
            ) : null}
            {issue.appName ? (
              <span className="rounded bg-secondary px-1.5 py-0.2 text-[10px]">
                {issue.appName}
              </span>
            ) : null}
          </div>
        </div>
      </td>
      <td className="px-3 py-3">
        <IssueStatusBadge status={issue.status} isZh={isZh} />
      </td>
      <td className="px-3 py-3 tabular-nums">
        <div className="flex flex-col gap-0.5">
          <strong className="text-foreground">
            {isZh
              ? `${issue.affectedRunCount} 条运行`
              : `${issue.affectedRunCount} runs`}
          </strong>
          <span className="text-[11px] text-muted-foreground">
            {isZh
              ? `${issue.failedRunCount} 失败 · ${issue.recoveredRunCount} 已恢复`
              : `${issue.failedRunCount} failed · ${issue.recoveredRunCount} recovered`}
          </span>
        </div>
      </td>
      <td className="px-3 py-3 tabular-nums text-muted-foreground">
        {issue.affectedSessionCount > 0 ? issue.affectedSessionCount : "—"}
      </td>
      <td className="px-3 py-3">
        <div className="flex flex-wrap items-center gap-1">
          {issue.serviceVersions.slice(0, 2).map((version) => (
            <span
              key={version}
              title={version}
              className="max-w-[96px] truncate rounded bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-foreground"
            >
              {version}
            </span>
          ))}
          {issue.serviceVersions.length > 2 ? (
            <span className="text-[10px] text-muted-foreground">
              +{issue.serviceVersions.length - 2}
            </span>
          ) : null}
          {issue.serviceVersions.length === 0 ? (
            <span className="text-muted-foreground">—</span>
          ) : null}
        </div>
      </td>
      <td className="px-3 py-3 tabular-nums">
        {issue.linkedCaseCount > 0 ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            <Database size={11} />
            {issue.linkedCaseCount}
          </span>
        ) : (
          <span className="text-muted-foreground">0</span>
        )}
      </td>
      <td className="px-3 py-3 text-muted-foreground tabular-nums">
        {formatCompactTime(issue.lastSeenAt)}
      </td>
      <td
        className="px-4 py-3 text-right"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-end gap-1.5">
          {issue.sampleTraceId !== null ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => onInspectTrace(issue.sampleTraceId!)}
            >
              {isZh ? "看 Trace" : "Trace"}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-xs"
            onClick={onOpen}
          >
            {isZh ? "详情" : "Open"}
          </Button>
        </div>
      </td>
    </tr>
  );
}

function IssueDetailPanel({
  detail,
  canWrite,
  actionBusy,
  isZh,
  onInspectTrace,
  onOpenDatasets,
  onOpenEvaluations,
  onQuickStatus,
  onOpenStatusModal,
  onClearRecurrence,
  onCreateCase,
  onRemoveSample,
}: {
  detail: IssueDetail;
  canWrite: boolean;
  actionBusy: boolean;
  isZh: boolean;
  onInspectTrace: (traceId: string) => void;
  onOpenDatasets: () => void;
  onOpenEvaluations: (selection?: {
    datasetId: string;
    revisionId: string;
  }) => void;
  onQuickStatus: (status: IssueStatus) => void;
  onOpenStatusModal: (kind: StatusModalKind) => void;
  onClearRecurrence: () => void;
  onCreateCase: (sample: IssueTraceSample) => void;
  onRemoveSample: (traceId: string) => void;
}) {
  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <IssueStatusBadge status={detail.status} isZh={isZh} />
              {detail.isCritical ? (
                <span className="inline-flex items-center gap-1 rounded bg-red-500/15 px-2 py-0.5 text-xs font-medium text-red-700 dark:text-red-300">
                  <Flag size={11} />
                  {isZh ? "关键问题" : "Critical"}
                </span>
              ) : null}
              <span className="rounded bg-secondary px-2 py-0.5 text-xs text-muted-foreground">
                {signalLabel(detail.signalSource, isZh)} · {detail.ruleVersion}
              </span>
              {detail.environment ? (
                <span className="rounded bg-secondary px-2 py-0.5 font-mono text-xs text-foreground">
                  {detail.environment}
                </span>
              ) : null}
              {detail.appName ? (
                <span className="rounded bg-secondary px-2 py-0.5 text-xs text-foreground">
                  {detail.appName}
                </span>
              ) : null}
            </div>
            <h1 className="text-lg font-semibold text-foreground">
              {detail.title}
            </h1>
            {detail.errorTemplate !== "" ? (
              <p className="font-mono text-xs text-muted-foreground">
                {detail.errorTemplate}
              </p>
            ) : null}
            {detail.fixedServiceVersion !== null ? (
              <p className="text-xs text-muted-foreground">
                {isZh ? "修复版本：" : "Fixed version: "}
                <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-foreground">
                  {detail.fixedServiceVersion}
                </code>
                {detail.verifiedAt !== null ? (
                  <span className="ml-2">
                    {isZh ? "验证时间：" : "Verified at: "}
                    {formatCompactTime(detail.verifiedAt)}
                  </span>
                ) : null}
              </p>
            ) : null}
            {detail.status === "ignored" && detail.ignoredReason ? (
              <p className="text-xs text-muted-foreground">
                {isZh ? "忽略原因：" : "Ignored reason: "}
                <span className="text-foreground">{detail.ignoredReason}</span>
              </p>
            ) : null}
          </div>

          {canWrite ? (
            <div className="flex flex-wrap items-center gap-2">
              {detail.status === "new" || detail.status === "reopened" ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={actionBusy}
                  onClick={() => onQuickStatus("investigating")}
                >
                  {isZh ? "开始排查" : "Start investigating"}
                </Button>
              ) : null}
              {detail.status !== "awaiting_verification" &&
              detail.status !== "verified" &&
              detail.status !== "ignored" ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={actionBusy}
                  onClick={() => onOpenStatusModal("awaiting_verification")}
                >
                  {isZh ? "提交待验证" : "Awaiting verification"}
                </Button>
              ) : null}
              {detail.status !== "verified" && detail.status !== "ignored" ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={actionBusy}
                  onClick={() => onOpenStatusModal("verified")}
                >
                  <CheckCircle2 size={13} />
                  <span>{isZh ? "标记已验证" : "Mark verified"}</span>
                </Button>
              ) : null}
              {detail.status === "verified" ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={actionBusy}
                  onClick={() => onQuickStatus("reopened")}
                >
                  <RotateCcw size={13} />
                  <span>{isZh ? "重新打开" : "Reopen"}</span>
                </Button>
              ) : null}
              {detail.status === "ignored" ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={actionBusy}
                  onClick={() => onQuickStatus("investigating")}
                >
                  <RotateCcw size={13} />
                  <span>{isZh ? "恢复问题" : "Restore"}</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={actionBusy}
                  onClick={() => onOpenStatusModal("ignored")}
                >
                  <MinusCircle size={13} />
                  <span>{isZh ? "忽略" : "Ignore"}</span>
                </Button>
              )}
            </div>
          ) : null}
        </div>

        {detail.suspectedRecurrence ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2">
              <ShieldAlert size={16} />
              <span>
                {isZh
                  ? "已验证后在新版本上再次观测到匹配失败（疑似复发，待人工复核）。"
                  : "A matching failure occurred on another version after verification (suspected recurrence — needs human review)."}
              </span>
            </div>
            {canWrite ? (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={actionBusy}
                  onClick={() => onQuickStatus("reopened")}
                >
                  {isZh ? "确认复发并重开" : "Confirm & reopen"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={actionBusy}
                  onClick={onClearRecurrence}
                >
                  {isZh ? "非复发" : "Dismiss notice"}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
          <MetricTile
            label={isZh ? "受影响运行" : "Affected runs"}
            value={String(detail.affectedRunCount)}
          />
          <MetricTile
            label={isZh ? "最终失败" : "Final failures"}
            value={String(detail.failedRunCount)}
            tone="danger"
          />
          <MetricTile
            label={isZh ? "工具报错后恢复" : "Recovered"}
            value={String(detail.recoveredRunCount)}
            tone="success"
          />
          <MetricTile
            label={isZh ? "已识别会话" : "Identified sessions"}
            value={
              detail.affectedSessionCount > 0
                ? String(detail.affectedSessionCount)
                : "—"
            }
          />
          <MetricTile
            label={isZh ? "首次 / 最近出现" : "First / Last seen"}
            value={`${formatCompactTime(detail.firstSeenAt)} → ${formatCompactTime(detail.lastSeenAt)}`}
            small
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="flex flex-col gap-5 lg:col-span-2">
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">
                {isZh ? "关联版本分布" : "Service version distribution"}
              </h2>
              <span className="text-[11px] text-muted-foreground">
                {isZh
                  ? "仅反映出现相关性，不代表自动归因，根因需评审人确认"
                  : "Correlation only; human review is required to establish root cause"}
              </span>
            </div>
            {detail.versionDistribution.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {isZh ? "暂无版本分布记录" : "No version distribution data yet"}
              </p>
            ) : (
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] text-muted-foreground">
                    <th className="py-2 pr-3">{isZh ? "版本" : "Version"}</th>
                    <th className="py-2 pr-3">{isZh ? "受影响运行" : "Affected"}</th>
                    <th className="py-2 pr-3">{isZh ? "最终失败" : "Failed"}</th>
                    <th className="py-2 pr-3">{isZh ? "已恢复" : "Recovered"}</th>
                    <th className="py-2 !text-right">{isZh ? "最近出现" : "Last seen"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {detail.versionDistribution.map((bucket) => (
                    <tr key={bucket.serviceVersion}>
                      <td className="py-2 pr-3 font-mono text-foreground">
                        <span
                          className="inline-block max-w-[180px] truncate align-bottom"
                          title={bucket.serviceVersion}
                        >
                          {bucket.serviceVersion}
                        </span>
                      </td>
                      <td className="py-2 pr-3 tabular-nums font-medium">
                        {bucket.affectedRunCount}
                      </td>
                      <td className="py-2 pr-3 tabular-nums text-red-600 dark:text-red-400">
                        {bucket.failedRunCount}
                      </td>
                      <td className="py-2 pr-3 tabular-nums text-emerald-600 dark:text-emerald-400">
                        {bucket.recoveredRunCount}
                      </td>
                      <td className="py-2 text-right tabular-nums text-muted-foreground">
                        {formatCompactTime(bucket.lastSeenAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="rounded-xl border border-border bg-card p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">
                {isZh ? "典型异常样本" : "Representative samples"}
              </h2>
              <span className="text-[11px] text-muted-foreground">
                {isZh
                  ? "优先展示完整且最终失败的运行样本"
                  : "Prioritizes complete runs with final failures"}
              </span>
            </div>
            {detail.samples.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {isZh ? "暂无关联运行样本" : "No active trace samples linked"}
              </p>
            ) : (
              <div className="flex flex-col divide-y divide-border">
                {detail.samples.map((sample) => (
                  <div
                    key={sample.traceId}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div className="flex min-w-0 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            sample.outcome === "failed"
                              ? "bg-red-500/15 text-red-700 dark:text-red-300"
                              : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          }`}
                        >
                          {sample.outcome === "failed"
                            ? isZh
                              ? "最终失败"
                              : "Final failure"
                            : isZh
                              ? "已恢复"
                              : "Recovered"}
                        </span>
                        <strong className="truncate text-xs text-foreground">
                          {sample.runName}
                        </strong>
                        <code className="text-[11px] text-muted-foreground">
                          {sample.traceId.slice(0, 14)}
                        </code>
                        {sample.linkedCaseCount > 0 ? (
                          <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">
                            {isZh
                              ? `已建 ${sample.linkedCaseCount} 条用例`
                              : `${sample.linkedCaseCount} case(s)`}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                        <span>{formatCompactTime(sample.startedAt)}</span>
                        {sample.serviceVersion ? (
                          <span
                            className="max-w-[120px] truncate font-mono"
                            title={sample.serviceVersion}
                          >
                            {sample.serviceVersion}
                          </span>
                        ) : null}
                        {sample.latencyMs !== null ? (
                          <span>{Math.round(sample.latencyMs)}ms</span>
                        ) : null}
                        {!sample.datasetEligible ? (
                          <span className="text-amber-700 dark:text-amber-300">
                            {isZh
                              ? "运行尚未封口完成，暂不可直接生成数据集用例"
                              : "Not sealed complete — cannot create dataset case yet"}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => onInspectTrace(sample.traceId)}
                      >
                        <ExternalLink size={12} />
                        <span>{isZh ? "查看 Trace" : "Inspect Trace"}</span>
                      </Button>
                      {canWrite ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2.5 text-xs"
                          disabled={!sample.datasetEligible}
                          onClick={() => onCreateCase(sample)}
                        >
                          <FolderPlus size={12} />
                          <span>{isZh ? "建回归用例" : "Add to dataset"}</span>
                        </Button>
                      ) : null}
                      {canWrite ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                          disabled={actionBusy}
                          title={
                            isZh ? "移出误归类样本" : "Remove misclassified sample"
                          }
                          onClick={() => onRemoveSample(sample.traceId)}
                        >
                          <Trash2 size={12} />
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-5">
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                <Database size={14} />
                <span>{isZh ? "关联回归用例" : "Linked regression cases"}</span>
              </h2>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={onOpenDatasets}
              >
                {isZh ? "数据集" : "Datasets"}
              </Button>
            </div>
            {detail.linkedCases.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {isZh
                  ? "尚未从该问题创建回归用例。在左侧任意完整样本点击「建回归用例」即可关联。"
                  : "No regression cases linked yet. Pick any complete sample to create one."}
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {detail.linkedCases.map((linked) => (
                  <div
                    key={linked.id}
                    className="flex flex-col gap-1 rounded-lg border border-border bg-secondary/25 p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <strong className="truncate text-foreground">
                        {linked.datasetName}
                      </strong>
                      <span className="rounded bg-secondary px-1.5 py-0.2 font-mono text-[10px]">
                        rev {linked.datasetRevision}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <code className="truncate">{linked.caseId}</code>
                      <button
                        type="button"
                        className="text-primary hover:underline"
                        onClick={() =>
                          onOpenEvaluations({
                            datasetId: linked.datasetId,
                            revisionId: linked.datasetRevisionId,
                          })
                        }
                      >
                        {isZh ? "去验证" : "Verify"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-border bg-card p-4">
            <h2 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <History size={14} />
              <span>{isZh ? "问题动态与审计" : "Activity & audit"}</span>
            </h2>
            {detail.events.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {isZh ? "暂无记录" : "No events yet"}
              </p>
            ) : (
              <ol className="flex flex-col gap-3">
                {detail.events.slice(0, 20).map((event) => (
                  <li
                    key={event.id}
                    className="flex flex-col gap-0.5 border-l-2 border-border pl-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-foreground">
                        {formatEventTitle(event, isZh)}
                      </span>
                      <span className="text-[10px] text-muted-foreground tabular-nums">
                        {formatCompactTime(event.createdAt)}
                      </span>
                    </div>
                    <span className="text-[11px] text-muted-foreground">
                      {event.actorName}
                      {event.note ? ` · ${event.note}` : ""}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function MetricTile({
  label,
  value,
  tone,
  small,
}: {
  label: string;
  value: string;
  tone?: "danger" | "success";
  small?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-border bg-secondary/25 px-3 py-2.5">
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <strong
        className={`tabular-nums ${
          small ? "text-xs font-medium" : "text-lg font-semibold"
        } ${
          tone === "danger"
            ? "text-red-600 dark:text-red-400"
            : tone === "success"
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-foreground"
        }`}
      >
        {value}
      </strong>
    </div>
  );
}

function IssueStatusBadge({
  status,
  isZh,
}: {
  status: IssueStatus;
  isZh: boolean;
}) {
  const styles: Record<IssueStatus, string> = {
    new: "bg-red-500/15 text-red-700 dark:text-red-300",
    reopened: "bg-red-500/15 text-red-700 dark:text-red-300",
    investigating: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
    awaiting_verification: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
    verified: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    ignored: "bg-secondary text-muted-foreground",
  };
  const icon =
    status === "verified" ? (
      <CheckCircle2 size={11} />
    ) : status === "awaiting_verification" ? (
      <Clock size={11} />
    ) : status === "ignored" ? (
      <MinusCircle size={11} />
    ) : (
      <CircleAlert size={11} />
    );

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${styles[status]}`}
    >
      {icon}
      <span>{statusLabel(status, isZh)}</span>
    </span>
  );
}

function statusLabel(status: IssueStatusFilter, isZh: boolean): string {
  switch (status) {
    case "open":
      return isZh ? "未解决" : "Open";
    case "all":
      return isZh ? "全部" : "All";
    case "new":
      return isZh ? "新增" : "New";
    case "investigating":
      return isZh ? "处理中" : "Investigating";
    case "awaiting_verification":
      return isZh ? "待验证" : "Awaiting verification";
    case "verified":
      return isZh ? "已验证" : "Verified";
    case "reopened":
      return isZh ? "已重新打开" : "Reopened";
    case "ignored":
      return isZh ? "已忽略" : "Ignored";
  }
}

function signalLabel(source: IssueSignalSource, isZh: boolean): string {
  switch (source) {
    case "runtime_failure":
      return isZh ? "运行异常" : "Runtime failure";
    case "evaluation_failed":
      return isZh ? "评估失败" : "Evaluation failed";
    case "negative_feedback":
      return isZh ? "负反馈" : "Negative feedback";
    case "review_open":
      return isZh ? "待评审" : "Open review";
    case "manual":
      return isZh ? "人工归集" : "Manual";
  }
}

function countForKey(
  counts: IssueListResponse["counts"],
  key: IssueStatusFilter,
): number {
  switch (key) {
    case "open":
      return counts.open;
    case "all":
      return counts.all;
    case "new":
      return counts.new;
    case "investigating":
      return counts.investigating;
    case "awaiting_verification":
      return counts.awaitingVerification;
    case "verified":
      return counts.verified;
    case "reopened":
      return counts.reopened;
    case "ignored":
      return counts.ignored;
  }
}

function formatEventTitle(event: IssueEvent, isZh: boolean): string {
  switch (event.eventType) {
    case "created":
      return isZh ? "创建问题" : "Issue created";
    case "status_changed":
      return isZh
        ? `状态变更：${event.fromStatus ? statusLabel(event.fromStatus, true) : "—"} → ${event.toStatus ? statusLabel(event.toStatus, true) : "—"}`
        : `Status: ${event.fromStatus ?? "—"} → ${event.toStatus ?? "—"}`;
    case "critical_toggled":
      return event.metadata["isCritical"] === true
        ? isZh
          ? "标记为关键问题"
          : "Marked as critical"
        : isZh
          ? "取消关键问题标记"
          : "Unmarked critical";
    case "trace_linked":
      return isZh ? "关联异常样本" : "Linked trace sample";
    case "trace_removed":
      return isZh ? "移出误归类样本" : "Removed misclassified sample";
    case "case_linked":
      return isZh ? "关联回归用例" : "Linked regression case";
    case "reopened":
      return isZh ? "同修复版本复发，自动重开" : "Auto-reopened on fixed version";
    case "suspected_recurrence":
      return isZh ? "新版本出现疑似复发" : "Suspected recurrence on another version";
    case "note":
      return isZh ? "补充备注" : "Note added";
  }
}

function sampleToDatasetTarget(sample: IssueTraceSample): DatasetTraceTarget {
  return {
    id: sample.traceId,
    runName: sample.runName,
    appName: sample.appName ?? "unknown",
    promptVersion: sample.promptVersion ?? "unknown",
    evalCaseId: sample.evalCaseId,
    ingestState: sample.ingestState,
  };
}

function formatCompactTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${min}`;
}
