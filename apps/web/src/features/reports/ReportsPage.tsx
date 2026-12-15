import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FileCheck2,
  FileText,
  GitCommitHorizontal,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useState } from "react";
import type {
  ExperimentSummary,
  ReleaseCaseCategory,
  ReleaseCaseSummary,
  ReleaseEnforcementMode,
  ReleaseReportDetail,
  ReleaseReportListResponse,
  ReleaseReportSummary,
  ReleaseVerdict,
} from "@runprism/contracts";

import { useI18n } from "../../i18n.js";
import { fetchExperiments } from "../evaluations/api.js";
import {
  createReleaseReport,
  fetchReleaseReport,
  fetchReleaseReportMarkdown,
  fetchReleaseReports,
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

export interface ReportsPageProps {
  selectedReportId: string | null;
  onSelectReport: (reportId: string | null) => void;
  canWrite: boolean;
  onInspectTrace: (traceId: string) => void;
  onOpenIssue: (issueId: string) => void;
  onOpenExperiments: () => void;
}

type CaseFilter = "all" | ReleaseCaseCategory;

export function ReportsPage({
  selectedReportId,
  onSelectReport,
  canWrite,
  onInspectTrace,
  onOpenIssue,
  onOpenExperiments,
}: ReportsPageProps) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";

  const [listData, setListData] = useState<ReleaseReportListResponse | null>(
    null,
  );
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [detail, setDetail] = useState<ReleaseReportDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [caseFilter, setCaseFilter] = useState<CaseFilter>("all");
  const [expandedCaseId, setExpandedCaseId] = useState<string | null>(null);
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [experiments, setExperiments] = useState<ExperimentSummary[]>([]);
  const [candidateId, setCandidateId] = useState("");
  const [baselineId, setBaselineId] = useState("");
  const [reportTitle, setReportTitle] = useState("");
  const [mode, setMode] = useState<ReleaseEnforcementMode>("observe");
  const [maxScoreDrop, setMaxScoreDrop] = useState("0.05");
  const [maxPassRateDrop, setMaxPassRateDrop] = useState("0.05");
  const [maxRegressions, setMaxRegressions] = useState("0");
  const [minCoverage, setMinCoverage] = useState("1.0");
  const [criticalCasesCsv, setCriticalCasesCsv] = useState("");
  const [requiredEvaluatorsCsv, setRequiredEvaluatorsCsv] = useState("");
  const [gitCommit, setGitCommit] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    setListLoading(true);
    setListError(null);
    try {
      const data = await fetchReleaseReports(50);
      setListData(data);
    } catch (error) {
      setListError(
        error instanceof Error ? error.message : t("reports.loadError"),
      );
    } finally {
      setListLoading(false);
    }
  }, [t]);

  const loadDetail = useCallback(
    async (reportId: string) => {
      setDetailLoading(true);
      setDetailError(null);
      try {
        const data = await fetchReleaseReport(reportId);
        setDetail(data);
        const firstInteresting =
          data.cases.find((c) => c.category === "regressed")?.caseId ??
          data.cases.find((c) => c.category === "missing")?.caseId ??
          data.cases[0]?.caseId ??
          null;
        setExpandedCaseId(firstInteresting);
      } catch (error) {
        setDetailError(
          error instanceof Error ? error.message : t("reports.loadError"),
        );
      } finally {
        setDetailLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    if (selectedReportId === null) {
      void loadList();
    } else {
      setCaseFilter("all");
      void loadDetail(selectedReportId);
    }
  }, [selectedReportId, loadList, loadDetail]);

  const openCreateModal = async (prefill?: ReleaseReportDetail) => {
    setCreateError(null);
    setCreateOpen(true);
    try {
      const exps = await fetchExperiments();
      setExperiments(exps);
      if (prefill !== undefined) {
        setCandidateId(prefill.candidateExperimentId);
        setBaselineId(prefill.baselineExperimentId ?? "");
        setReportTitle(prefill.title);
        setMode(prefill.policy.enforcementMode);
        setMaxScoreDrop(String(prefill.policy.maxScoreDrop));
        setMaxPassRateDrop(String(prefill.policy.maxPassRateDrop));
        setMaxRegressions(String(prefill.policy.maxRegressions));
        setMinCoverage(String(prefill.policy.minCoverage));
        setCriticalCasesCsv(prefill.policy.criticalCaseIds.join(", "));
        setRequiredEvaluatorsCsv(prefill.policy.requiredEvaluators.join(", "));
        setGitCommit(prefill.gitCommit ?? "");
      } else {
        setCandidateId(exps[0]?.experimentId ?? "");
        setBaselineId(exps[1]?.experimentId ?? "");
        setReportTitle("");
        setMode("observe");
        setMaxScoreDrop("0.05");
        setMaxPassRateDrop("0.05");
        setMaxRegressions("0");
        setMinCoverage("1.0");
        setCriticalCasesCsv("");
        setRequiredEvaluatorsCsv("");
        setGitCommit("");
      }
    } catch (error) {
      setCreateError(
        error instanceof Error ? error.message : t("reports.loadError"),
      );
    }
  };

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canWrite || candidateId === "") {
      return;
    }
    setSubmitting(true);
    setCreateError(null);
    try {
      const created = await createReleaseReport({
        ...(reportTitle.trim() !== "" ? { title: reportTitle.trim() } : {}),
        baselineExperimentId: baselineId !== "" ? baselineId : null,
        candidateExperimentId: candidateId,
        ...(gitCommit.trim() !== "" ? { gitCommit: gitCommit.trim() } : {}),
        policy: {
          maxScoreDrop: Number(maxScoreDrop),
          maxPassRateDrop: Number(maxPassRateDrop),
          maxRegressions: Number(maxRegressions),
          minCoverage: Number(minCoverage),
          criticalCaseIds: splitCsv(criticalCasesCsv),
          requiredEvaluators: splitCsv(requiredEvaluatorsCsv),
          enforcementMode: mode,
        },
      });
      setCreateOpen(false);
      onSelectReport(created.reportId);
    } catch (error) {
      setCreateError(
        error instanceof Error ? error.message : t("reports.createFailed"),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const copyShareUrl = async (report: ReleaseReportDetail) => {
    const fullUrl = `${window.location.origin}${report.sharePath}`;
    await navigator.clipboard.writeText(fullUrl);
    setCopiedNotice(isZh ? "已复制固定报告分享链接" : "Copied immutable report URL");
    window.setTimeout(() => setCopiedNotice(null), 2500);
  };

  const copyPrMarkdown = async (report: ReleaseReportDetail) => {
    const markdown = await fetchReleaseReportMarkdown(report.reportId);
    await navigator.clipboard.writeText(markdown);
    setCopiedNotice(
      isZh ? "已复制 PR 摘要 Markdown（含固定 reportId 链接）" : "Copied PR Markdown summary",
    );
    window.setTimeout(() => setCopiedNotice(null), 2500);
  };

  if (selectedReportId !== null) {
    const visibleCases =
      detail === null
        ? []
        : caseFilter === "all"
          ? detail.cases
          : detail.cases.filter((item) => item.category === caseFilter);

    return (
      <section className="page flex flex-col gap-5 pb-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onSelectReport(null)}
          >
            <ArrowLeft size={14} />
            <span>{t("reports.backToList")}</span>
          </Button>
          {detail !== null ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void copyShareUrl(detail)}
              >
                <Copy size={13} />
                <span>{t("reports.copyShareLink")}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void copyPrMarkdown(detail)}
              >
                <FileText size={13} />
                <span>{t("reports.copyPrMarkdown")}</span>
              </Button>
              {canWrite ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void openCreateModal(detail)}
                >
                  <RefreshCw size={13} />
                  <span>{t("reports.rerunReport")}</span>
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>

        {copiedNotice !== null ? (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-700 dark:text-emerald-300">
            <Check size={14} />
            <span>{copiedNotice}</span>
          </div>
        ) : null}

        {detailError !== null ? <ErrorAlert message={detailError} /> : null}

        {detailLoading && detail === null ? (
          <div className="rounded-xl border border-border bg-card p-8 text-sm text-muted-foreground">
            {t("common.loading")}
          </div>
        ) : detail !== null ? (
          <>
            {/* Fold 1: Verdict, reasons, gaps, and next step */}
            <div
              className={`rounded-xl border p-5 ${verdictSurfaceClass(detail.verdict)}`}
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <VerdictBadge verdict={detail.verdict} isZh={isZh} large />
                    <span className="rounded-full border border-border bg-background/80 px-2.5 py-0.5 text-xs font-medium text-foreground">
                      {detail.enforcementMode === "enforce"
                        ? isZh
                          ? "强制门禁（仅 Passed 放行）"
                          : "Enforce mode (blocks unless Passed)"
                        : isZh
                          ? "观察模式（仅记录，不自动阻断）"
                          : "Observe mode (non-blocking)"}
                    </span>
                    <code className="rounded bg-background/70 px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                      {detail.reportId.slice(0, 8)}
                    </code>
                    {detail.gitCommit ? (
                      <span className="inline-flex items-center gap-1 rounded bg-background/70 px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                        <GitCommitHorizontal size={12} />
                        {detail.gitCommit.slice(0, 10)}
                      </span>
                    ) : null}
                  </div>
                  <h1 className="text-lg font-semibold text-foreground">
                    {detail.title}
                  </h1>
                  <p className="text-xs text-foreground/85">
                    <strong>{isZh ? "建议操作：" : "Recommended action: "}</strong>
                    {detail.recommendedAction}
                  </p>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                    <span>
                      {isZh ? "基线：" : "Baseline: "}
                      <strong className="text-foreground">
                        {detail.baselineExperimentName ??
                          (isZh ? "无基线（首次运行）" : "None (initial run)")}
                      </strong>
                    </span>
                    <span>
                      {isZh ? "候选：" : "Candidate: "}
                      <strong className="text-foreground">
                        {detail.candidateExperimentName}
                      </strong>
                    </span>
                    {detail.datasetName ? (
                      <span>
                        {isZh ? "数据集：" : "Dataset: "}
                        <strong className="text-foreground">
                          {detail.datasetName}
                          {detail.datasetRevision !== null
                            ? ` · r${detail.datasetRevision}`
                            : ""}
                        </strong>
                      </span>
                    ) : null}
                    <span>
                      {detail.createdBy} · {formatCompactTime(detail.createdAt)}
                    </span>
                  </div>
                </div>
              </div>

              {detail.blockers.length > 0 ? (
                <div className="mt-4 rounded-lg border border-red-500/35 bg-background/85 p-3">
                  <div className="mb-1.5 text-xs font-semibold text-red-700 dark:text-red-300">
                    {isZh
                      ? `阻断命中（${detail.blockers.length}）`
                      : `Blocking findings (${detail.blockers.length})`}
                  </div>
                  <ul className="flex flex-col gap-1 text-xs text-foreground">
                    {detail.blockers.map((blocker, idx) => (
                      <li key={idx} className="flex items-center justify-between gap-2">
                        <span>• {blocker.message}</span>
                        {blocker.traceId ? (
                          <button
                            type="button"
                            className="shrink-0 text-primary hover:underline"
                            onClick={() => onInspectTrace(blocker.traceId!)}
                          >
                            {isZh ? "查看 Trace" : "Inspect trace"}
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {detail.gaps.length > 0 ? (
                <div className="mt-3 rounded-lg border border-amber-500/35 bg-background/85 p-3">
                  <div className="mb-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                    {isZh
                      ? `覆盖与可比性缺口（${detail.gaps.length}）`
                      : `Coverage & comparability gaps (${detail.gaps.length})`}
                  </div>
                  <ul className="flex flex-col gap-1 text-xs text-foreground">
                    {detail.gaps.map((gap, idx) => (
                      <li key={idx}>• {gap.message}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>

            {/* Fold 2: Metrics, Evaluators, Policy Snapshot, Source Issues */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <SummaryTile
                label={isZh ? "有效覆盖率" : "Effective coverage"}
                value={
                  detail.metrics.effectiveCoverage === null
                    ? "—"
                    : `${(detail.metrics.effectiveCoverage * 100).toFixed(1)}%`
                }
                sub={`${detail.metrics.comparablePairCount}/${detail.metrics.expectedPairCount} ${isZh ? "可比对" : "pairs"}`}
              />
              <SummaryTile
                label={isZh ? "回归用例 / 结果对" : "Regressed cases / pairs"}
                value={`${detail.metrics.regressedCaseCount} / ${detail.metrics.regressedPairCount}`}
                tone={detail.metrics.regressedPairCount > 0 ? "danger" : "neutral"}
                sub={isZh ? "仅统计明确通过→失败" : "explicit pass → fail only"}
              />
              <SummaryTile
                label={isZh ? "缺失结果对" : "Missing pairs"}
                value={String(detail.metrics.missingPairCount)}
                tone={detail.metrics.missingPairCount > 0 ? "warning" : "neutral"}
                sub={isZh ? "单列统计，不计为质量回归" : "excluded from regressions"}
              />
              <SummaryTile
                label={isZh ? "关键用例失败" : "Critical case failures"}
                value={
                  detail.metrics.criticalCaseCount > 0
                    ? `${detail.metrics.criticalFailedCaseCount} / ${detail.metrics.criticalCaseCount}`
                    : "—"
                }
                tone={
                  detail.metrics.criticalFailedCaseCount > 0
                    ? "danger"
                    : "neutral"
                }
                sub={
                  detail.metrics.criticalCaseCount > 0
                    ? isZh
                      ? "策略快照已固定"
                      : "locked in policy snapshot"
                    : isZh
                      ? "未指定关键用例"
                      : "none configured"
                }
              />
              <SummaryTile
                label={isZh ? "改善用例" : "Improved cases"}
                value={String(detail.metrics.improvedCaseCount)}
                tone={detail.metrics.improvedCaseCount > 0 ? "success" : "neutral"}
                sub={
                  isZh
                    ? `共 ${detail.metrics.totalCases} 条用例`
                    : `${detail.metrics.totalCases} total cases`
                }
              />
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
              <div className="rounded-xl border border-border bg-card p-4 lg:col-span-2">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-foreground">
                    {isZh ? "评估器版本与指标差异" : "Evaluator versions & metric deltas"}
                  </h2>
                  <span className="text-[11px] text-muted-foreground">
                    {isZh
                      ? "最小判定单位：用例 × 评估器版本"
                      : "Unit: case × evaluator version"}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-border text-[11px] text-muted-foreground">
                        <th className="py-2 pr-3">{isZh ? "评估器" : "Evaluator"}</th>
                        <th className="py-2 pr-3">{isZh ? "版本" : "Version"}</th>
                        <th className="py-2 pr-3">{isZh ? "通过率 (基线 → 候选)" : "Pass rate"}</th>
                        <th className="py-2 pr-3">{isZh ? "均分变化" : "Δ mean"}</th>
                        <th className="py-2 pr-3">{isZh ? "P95 延迟" : "P95 latency"}</th>
                        <th className="py-2 !text-right">{isZh ? "回归 / 缺失" : "Regr / Miss"}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {detail.evaluators.map((ev) => (
                        <tr key={ev.evaluatorName}>
                          <td className="py-2.5 pr-3 font-medium text-foreground">
                            <div className="flex items-center gap-1.5">
                              <span>{ev.evaluatorName}</span>
                              {ev.required ? (
                                <span className="rounded bg-secondary px-1.5 py-0.2 text-[10px] text-muted-foreground">
                                  {isZh ? "必需" : "Required"}
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-[11px]">
                            v{ev.baselineVersion ?? "—"} → v{ev.candidateVersion ?? "—"}
                            {ev.versionMismatch ? (
                              <span className="ml-1.5 rounded bg-amber-500/15 px-1.5 py-0.2 text-[10px] text-amber-800 dark:text-amber-300">
                                {isZh ? "版本不一致" : "Mismatch"}
                              </span>
                            ) : null}
                          </td>
                          <td className="py-2.5 pr-3 tabular-nums">
                            {formatPct(ev.baselinePassRate)} →{" "}
                            <strong>{formatPct(ev.candidatePassRate)}</strong>
                            {ev.passRateDelta !== null ? (
                              <span
                                className={`ml-1.5 text-[11px] ${
                                  ev.passRateDelta < 0
                                    ? "text-red-600 dark:text-red-400"
                                    : ev.passRateDelta > 0
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : "text-muted-foreground"
                                }`}
                              >
                                ({ev.passRateDelta >= 0 ? "+" : ""}
                                {(ev.passRateDelta * 100).toFixed(1)} pts)
                              </span>
                            ) : null}
                          </td>
                          <td className="py-2.5 pr-3 tabular-nums">
                            {ev.meanDelta === null ? (
                              <span className="text-muted-foreground">—</span>
                            ) : (
                              <span
                                className={
                                  ev.meanDelta < 0
                                    ? "text-red-600 dark:text-red-400"
                                    : ev.meanDelta > 0
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : "text-muted-foreground"
                                }
                              >
                                {ev.meanDelta >= 0 ? "+" : ""}
                                {ev.meanDelta.toFixed(3)}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 tabular-nums text-muted-foreground">
                            {ev.baselineP95LatencyMs !== null
                              ? `${Math.round(ev.baselineP95LatencyMs)}ms`
                              : "—"}{" "}
                            →{" "}
                            {ev.candidateP95LatencyMs !== null
                              ? `${Math.round(ev.candidateP95LatencyMs)}ms`
                              : "—"}
                          </td>
                          <td className="py-2.5 text-right tabular-nums">
                            <span
                              className={
                                ev.regressedPairs > 0
                                  ? "font-semibold text-red-600 dark:text-red-400"
                                  : "text-muted-foreground"
                              }
                            >
                              {ev.regressedPairs}
                            </span>{" "}
                            /{" "}
                            <span
                              className={
                                ev.missingPairs > 0
                                  ? "font-semibold text-amber-700 dark:text-amber-300"
                                  : "text-muted-foreground"
                              }
                            >
                              {ev.missingPairs}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="flex flex-col gap-4">
                <div className="rounded-xl border border-border bg-card p-4">
                  <h2 className="mb-2.5 text-sm font-semibold text-foreground">
                    {isZh ? "关联来源问题" : "Linked source issues"}
                  </h2>
                  {detail.sourceIssues.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      {isZh
                        ? "当前数据集用例未关联到问题中心条目。"
                        : "No source issues linked to cases in this dataset."}
                    </p>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {detail.sourceIssues.map((issue) => (
                        <div
                          key={issue.issueId}
                          className="flex flex-col gap-1 rounded-lg border border-border bg-secondary/25 p-2.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <strong className="truncate text-foreground">
                              {issue.title}
                            </strong>
                            <button
                              type="button"
                              className="shrink-0 text-primary hover:underline"
                              onClick={() => onOpenIssue(issue.issueId)}
                            >
                              {isZh ? "查看问题" : "Open issue"}
                            </button>
                          </div>
                          <span className="text-[11px] text-muted-foreground">
                            {isZh ? "关联用例：" : "Cases: "}
                            {issue.caseIds.join(", ")}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-border bg-card p-4 text-xs">
                  <h2 className="mb-2 text-sm font-semibold text-foreground">
                    {isZh ? "策略快照（不可变）" : "Policy snapshot (immutable)"}
                  </h2>
                  <dl className="grid grid-cols-2 gap-y-1.5 text-[11px]">
                    <dt className="text-muted-foreground">
                      {isZh ? "允许均分下降" : "Max score drop"}
                    </dt>
                    <dd className="text-right font-mono">
                      ≤ {detail.policy.maxScoreDrop.toFixed(3)}
                    </dd>
                    <dt className="text-muted-foreground">
                      {isZh ? "允许通过率下降" : "Max pass drop"}
                    </dt>
                    <dd className="text-right font-mono">
                      ≤ {(detail.policy.maxPassRateDrop * 100).toFixed(1)} pts
                    </dd>
                    <dt className="text-muted-foreground">
                      {isZh ? "允许回归结果对" : "Max regressions"}
                    </dt>
                    <dd className="text-right font-mono">
                      ≤ {detail.policy.maxRegressions}
                    </dd>
                    <dt className="text-muted-foreground">
                      {isZh ? "最低有效覆盖" : "Min coverage"}
                    </dt>
                    <dd className="text-right font-mono">
                      ≥ {(detail.policy.minCoverage * 100).toFixed(0)}%
                    </dd>
                  </dl>
                  {detail.promptDiff.changed ? (
                    <div className="mt-3 rounded border border-border bg-secondary/30 p-2 text-[11px]">
                      <strong className="text-foreground">
                        {isZh ? "检测到 Prompt 变更" : "Prompt snapshot changed"}
                      </strong>
                      <div className="mt-1 font-mono text-muted-foreground">
                        {detail.promptDiff.baselineHash?.slice(0, 8)} →{" "}
                        {detail.promptDiff.candidateHash?.slice(0, 8)}
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Fold 3: Case breakdown & side-by-side pair comparison */}
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-foreground">
                  {isZh ? "逐用例变化详情" : "Per-case breakdown"}
                </h2>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ["all", isZh ? "全部" : "All", detail.cases.length],
                      [
                        "regressed",
                        isZh ? "回归" : "Regressed",
                        detail.metrics.regressedCaseCount,
                      ],
                      [
                        "missing",
                        isZh ? "缺失" : "Missing",
                        detail.metrics.missingCaseCount,
                      ],
                      [
                        "improved",
                        isZh ? "改善" : "Improved",
                        detail.metrics.improvedCaseCount,
                      ],
                      [
                        "unchanged",
                        isZh ? "未变化" : "Unchanged",
                        detail.metrics.unchangedCaseCount,
                      ],
                    ] as Array<[CaseFilter, string, number]>
                  ).map(([key, label, count]) => (
                    <button
                      key={key}
                      type="button"
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                        caseFilter === key
                          ? "bg-primary text-primary-foreground"
                          : "bg-secondary/60 text-muted-foreground hover:bg-secondary hover:text-foreground"
                      }`}
                      onClick={() => setCaseFilter(key)}
                    >
                      <span>{label}</span>
                      <span className="tabular-nums opacity-85">{count}</span>
                    </button>
                  ))}
                </div>
              </div>

              {visibleCases.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  {isZh ? "该分类下暂无用例" : "No cases in this category"}
                </p>
              ) : (
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border text-[11px] text-muted-foreground">
                      <th className="py-2 pr-3">{isZh ? "用例 ID" : "Case ID"}</th>
                      <th className="py-2 pr-3">{isZh ? "变化类别" : "Category"}</th>
                      <th className="py-2 pr-3">{isZh ? "回归 / 缺失 / 改善" : "Regr / Miss / Impr"}</th>
                      <th className="py-2 !text-right">{isZh ? "一键排障" : "Traces"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {visibleCases.map((item) => {
                      const expanded = expandedCaseId === item.caseId;
                      return (
                        <CaseBreakdownRows
                          key={item.caseId}
                          item={item}
                          expanded={expanded}
                          isZh={isZh}
                          onToggle={() =>
                            setExpandedCaseId(expanded ? null : item.caseId)
                          }
                          onInspectTrace={onInspectTrace}
                        />
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </>
        ) : null}

        {createOpen ? (
          <CreateReportDialog
            isZh={isZh}
            experiments={experiments}
            candidateId={candidateId}
            baselineId={baselineId}
            reportTitle={reportTitle}
            mode={mode}
            maxScoreDrop={maxScoreDrop}
            maxPassRateDrop={maxPassRateDrop}
            maxRegressions={maxRegressions}
            minCoverage={minCoverage}
            criticalCasesCsv={criticalCasesCsv}
            requiredEvaluatorsCsv={requiredEvaluatorsCsv}
            gitCommit={gitCommit}
            submitting={submitting}
            error={createError}
            onCandidateId={setCandidateId}
            onBaselineId={setBaselineId}
            onReportTitle={setReportTitle}
            onMode={setMode}
            onMaxScoreDrop={setMaxScoreDrop}
            onMaxPassRateDrop={setMaxPassRateDrop}
            onMaxRegressions={setMaxRegressions}
            onMinCoverage={setMinCoverage}
            onCriticalCasesCsv={setCriticalCasesCsv}
            onRequiredEvaluatorsCsv={setRequiredEvaluatorsCsv}
            onGitCommit={setGitCommit}
            onClose={() => setCreateOpen(false)}
            onSubmit={handleCreate}
          />
        ) : null}
      </section>
    );
  }

  const items = listData?.items ?? [];

  return (
    <section className="page flex flex-col gap-5 pb-10">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            {t("reports.title")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t("reports.subtitle")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onOpenExperiments}
          >
            <span>{t("nav.experiments")}</span>
          </Button>
          {canWrite ? (
            <Button
              type="button"
              size="sm"
              onClick={() => void openCreateModal()}
            >
              <Plus size={14} />
              <span>{t("reports.generateReport")}</span>
            </Button>
          ) : null}
        </div>
      </header>

      {listError !== null ? <ErrorAlert message={listError} /> : null}

      {listLoading && listData === null ? (
        <div className="rounded-xl border border-border bg-card p-8 text-sm text-muted-foreground">
          {t("common.loading")}
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-card/50 px-6 py-12 text-center">
          <FileCheck2 size={24} className="text-muted-foreground" />
          <div className="flex flex-col gap-1">
            <strong className="text-sm font-medium text-foreground">
              {t("reports.emptyTitle")}
            </strong>
            <p className="max-w-md text-xs text-muted-foreground">
              {t("reports.emptyHelp")}
            </p>
          </div>
          {canWrite ? (
            <Button
              type="button"
              size="sm"
              onClick={() => void openCreateModal()}
            >
              <Plus size={14} />
              <span>{t("reports.generateReport")}</span>
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-secondary/40 text-[11px] font-medium text-muted-foreground">
                <th className="px-4 py-2.5">{isZh ? "报告" : "Report"}</th>
                <th className="px-3 py-2.5">{isZh ? "结论" : "Verdict"}</th>
                <th className="px-3 py-2.5">{isZh ? "有效覆盖" : "Coverage"}</th>
                <th className="px-3 py-2.5">{isZh ? "回归 / 缺失" : "Regr / Miss"}</th>
                <th className="px-3 py-2.5">{isZh ? "模式" : "Mode"}</th>
                <th className="px-3 py-2.5">{isZh ? "生成时间" : "Created"}</th>
                <th className="px-4 py-2.5 !text-right">{isZh ? "操作" : "Action"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((item) => (
                <ReportListRow
                  key={item.reportId}
                  item={item}
                  isZh={isZh}
                  onOpen={() => onSelectReport(item.reportId)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {createOpen ? (
        <CreateReportDialog
          isZh={isZh}
          experiments={experiments}
          candidateId={candidateId}
          baselineId={baselineId}
          reportTitle={reportTitle}
          mode={mode}
          maxScoreDrop={maxScoreDrop}
          maxPassRateDrop={maxPassRateDrop}
          maxRegressions={maxRegressions}
          minCoverage={minCoverage}
          criticalCasesCsv={criticalCasesCsv}
          requiredEvaluatorsCsv={requiredEvaluatorsCsv}
          gitCommit={gitCommit}
          submitting={submitting}
          error={createError}
          onCandidateId={setCandidateId}
          onBaselineId={setBaselineId}
          onReportTitle={setReportTitle}
          onMode={setMode}
          onMaxScoreDrop={setMaxScoreDrop}
          onMaxPassRateDrop={setMaxPassRateDrop}
          onMaxRegressions={setMaxRegressions}
          onMinCoverage={setMinCoverage}
          onCriticalCasesCsv={setCriticalCasesCsv}
          onRequiredEvaluatorsCsv={setRequiredEvaluatorsCsv}
          onGitCommit={setGitCommit}
          onClose={() => setCreateOpen(false)}
          onSubmit={handleCreate}
        />
      ) : null}
    </section>
  );
}

function ReportListRow({
  item,
  isZh,
  onOpen,
}: {
  item: ReleaseReportSummary;
  isZh: boolean;
  onOpen: () => void;
}) {
  return (
    <tr
      className="cursor-pointer transition-colors hover:bg-secondary/35"
      onClick={onOpen}
    >
      <td className="max-w-[360px] px-4 py-3">
        <div className="flex flex-col gap-0.5">
          <strong className="truncate text-foreground">{item.title}</strong>
          <span className="text-[11px] text-muted-foreground">
            {item.datasetName ?? "—"}
            {item.datasetRevision !== null ? ` · r${item.datasetRevision}` : ""}
            {" · "}
            <code>{item.reportId.slice(0, 8)}</code>
          </span>
        </div>
      </td>
      <td className="px-3 py-3">
        <VerdictBadge verdict={item.verdict} isZh={isZh} />
      </td>
      <td className="px-3 py-3 tabular-nums">
        {item.effectiveCoverage === null
          ? "—"
          : `${(item.effectiveCoverage * 100).toFixed(1)}%`}
        <span className="ml-1 text-[11px] text-muted-foreground">
          ({item.comparablePairCount}/{item.expectedPairCount})
        </span>
      </td>
      <td className="px-3 py-3 tabular-nums">
        <span
          className={
            item.regressedCaseCount > 0
              ? "font-semibold text-red-600 dark:text-red-400"
              : "text-muted-foreground"
          }
        >
          {item.regressedCaseCount} ({item.regressedPairCount})
        </span>
        {" / "}
        <span
          className={
            item.missingPairCount > 0
              ? "font-semibold text-amber-700 dark:text-amber-300"
              : "text-muted-foreground"
          }
        >
          {item.missingPairCount}
        </span>
      </td>
      <td className="px-3 py-3 text-muted-foreground">
        {item.enforcementMode === "enforce"
          ? isZh
            ? "强制门禁"
            : "Enforce"
          : isZh
            ? "观察模式"
            : "Observe"}
      </td>
      <td className="px-3 py-3 tabular-nums text-muted-foreground">
        {formatCompactTime(item.createdAt)}
      </td>
      <td
        className="px-4 py-3 text-right"
        onClick={(event) => event.stopPropagation()}
      >
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 px-2.5 text-xs"
          onClick={onOpen}
        >
          {isZh ? "查看报告" : "Open"}
        </Button>
      </td>
    </tr>
  );
}

function CaseBreakdownRows({
  item,
  expanded,
  isZh,
  onToggle,
  onInspectTrace,
}: {
  item: ReleaseCaseSummary;
  expanded: boolean;
  isZh: boolean;
  onToggle: () => void;
  onInspectTrace: (traceId: string) => void;
}) {
  return (
    <Fragment>
      <tr
        className="cursor-pointer transition-colors hover:bg-secondary/35"
        onClick={onToggle}
      >
        <td className="py-2.5 pr-3 font-mono font-medium text-foreground">
          <div className="flex items-center gap-1.5">
            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <span>{item.caseId}</span>
            {item.isCritical ? (
              <span className="rounded bg-red-500/15 px-1.5 py-0.2 font-sans text-[10px] font-semibold text-red-700 dark:text-red-300">
                {isZh ? "关键用例" : "Critical"}
              </span>
            ) : null}
          </div>
        </td>
        <td className="py-2.5 pr-3">
          <CaseCategoryBadge category={item.category} isZh={isZh} />
        </td>
        <td className="py-2.5 pr-3 tabular-nums text-muted-foreground">
          <span className={item.regressedCount > 0 ? "font-semibold text-red-600 dark:text-red-400" : ""}>
            {item.regressedCount}
          </span>
          {" / "}
          <span className={item.missingCount > 0 ? "font-semibold text-amber-700 dark:text-amber-300" : ""}>
            {item.missingCount}
          </span>
          {" / "}
          <span className={item.improvedCount > 0 ? "font-semibold text-emerald-600 dark:text-emerald-400" : ""}>
            {item.improvedCount}
          </span>
        </td>
        <td
          className="py-2.5 text-right"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="flex items-center justify-end gap-1.5">
            {item.baselineTraceId ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => onInspectTrace(item.baselineTraceId!)}
              >
                {isZh ? "基线 Trace" : "Baseline"}
              </Button>
            ) : null}
            {item.candidateTraceId ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => onInspectTrace(item.candidateTraceId!)}
              >
                <ExternalLink size={11} />
                <span>{isZh ? "候选 Trace" : "Candidate"}</span>
              </Button>
            ) : null}
          </div>
        </td>
      </tr>
      {expanded ? (
        <tr className="bg-secondary/20">
          <td colSpan={4} className="px-4 py-3">
            <div className="flex flex-col gap-2">
              {item.pairs.map((pair) => (
                <div
                  key={`${pair.caseId}:${pair.evaluatorName}`}
                  className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-card p-3 sm:grid-cols-3"
                >
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-1.5">
                      <strong className="text-xs text-foreground">
                        {pair.evaluatorName}
                      </strong>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        v{pair.baselineVersion ?? "—"} → v{pair.candidateVersion ?? "—"}
                      </span>
                    </div>
                    <PairStatusBadge status={pair.status} isZh={isZh} />
                    {pair.missingReason ? (
                      <span className="text-[11px] text-amber-800 dark:text-amber-300">
                        {pair.missingReason}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-col gap-0.5 text-[11px]">
                    <span className="font-medium text-muted-foreground">
                      {isZh ? "基线结果" : "Baseline"}
                    </span>
                    <span className="text-foreground">
                      {pair.baselinePassed === null
                        ? pair.baselineStatus ?? "—"
                        : pair.baselinePassed
                          ? isZh
                            ? "通过"
                            : "Pass"
                          : isZh
                            ? "失败"
                            : "Fail"}
                      {pair.baselineScore !== null
                        ? ` (${pair.baselineScore.toFixed(3)})`
                        : ""}
                    </span>
                    {pair.baselineReason ? (
                      <span className="text-muted-foreground">
                        {pair.baselineReason}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-col gap-0.5 text-[11px]">
                    <span className="font-medium text-muted-foreground">
                      {isZh ? "候选结果" : "Candidate"}
                    </span>
                    <span className="text-foreground">
                      {pair.candidatePassed === null
                        ? pair.candidateStatus ?? "—"
                        : pair.candidatePassed
                          ? isZh
                            ? "通过"
                            : "Pass"
                          : isZh
                            ? "失败"
                            : "Fail"}
                      {pair.candidateScore !== null
                        ? ` (${pair.candidateScore.toFixed(3)})`
                        : ""}
                    </span>
                    {pair.candidateReason ? (
                      <span className="text-muted-foreground">
                        {pair.candidateReason}
                      </span>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </td>
        </tr>
      ) : null}
    </Fragment>
  );
}

function CreateReportDialog({
  isZh,
  experiments,
  candidateId,
  baselineId,
  reportTitle,
  mode,
  maxScoreDrop,
  maxPassRateDrop,
  maxRegressions,
  minCoverage,
  criticalCasesCsv,
  requiredEvaluatorsCsv,
  gitCommit,
  submitting,
  error,
  onCandidateId,
  onBaselineId,
  onReportTitle,
  onMode,
  onMaxScoreDrop,
  onMaxPassRateDrop,
  onMaxRegressions,
  onMinCoverage,
  onCriticalCasesCsv,
  onRequiredEvaluatorsCsv,
  onGitCommit,
  onClose,
  onSubmit,
}: {
  isZh: boolean;
  experiments: ExperimentSummary[];
  candidateId: string;
  baselineId: string;
  reportTitle: string;
  mode: ReleaseEnforcementMode;
  maxScoreDrop: string;
  maxPassRateDrop: string;
  maxRegressions: string;
  minCoverage: string;
  criticalCasesCsv: string;
  requiredEvaluatorsCsv: string;
  gitCommit: string;
  submitting: boolean;
  error: string | null;
  onCandidateId: (v: string) => void;
  onBaselineId: (v: string) => void;
  onReportTitle: (v: string) => void;
  onMode: (v: ReleaseEnforcementMode) => void;
  onMaxScoreDrop: (v: string) => void;
  onMaxPassRateDrop: (v: string) => void;
  onMaxRegressions: (v: string) => void;
  onMinCoverage: (v: string) => void;
  onCriticalCasesCsv: (v: string) => void;
  onRequiredEvaluatorsCsv: (v: string) => void;
  onGitCommit: (v: string) => void;
  onClose: () => void;
  onSubmit: (event: React.FormEvent) => Promise<void>;
}) {
  const experimentOptions = experiments.map((exp) => ({
    value: exp.experimentId,
    label: `${exp.name} (${exp.datasetName} · r${exp.datasetRevision})`,
  }));

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting) {
          onClose();
        }
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[540px]">
        <DialogTitle>
          {isZh ? "生成不可变发布验证报告" : "Generate immutable release report"}
        </DialogTitle>
        <DialogDescription>
          {isZh
            ? "固定基线、候选实验与策略快照并持久化在服务端（含固定 reportId），供 Web、CLI 与 PR 共享同一结论。"
            : "Evaluates baseline vs candidate under a frozen policy snapshot and persists an immutable reportId shared across Web, CLI, and PR."}
        </DialogDescription>
        {error !== null ? <ErrorAlert message={error} /> : null}
        <form
          className="flex flex-col gap-3 pt-2"
          onSubmit={(event) => void onSubmit(event)}
        >
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            <span>{isZh ? "候选实验（必选）" : "Candidate experiment (required)"}</span>
            <SelectControl
              value={candidateId}
              onValueChange={onCandidateId}
              options={
                experimentOptions.length > 0
                  ? experimentOptions
                  : [{ value: "", label: isZh ? "暂无实验" : "No experiments" }]
              }
            />
          </label>

          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            <span>{isZh ? "基线实验（可选，空则按无基线待复核处理）" : "Baseline experiment (optional)"}</span>
            <SelectControl
              value={baselineId}
              onValueChange={onBaselineId}
              options={[
                {
                  value: "",
                  label: isZh ? "无基线（首次运行）" : "No baseline (initial run)",
                },
                ...experimentOptions.filter((opt) => opt.value !== candidateId),
              ]}
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
              <span>{isZh ? "门禁模式" : "Enforcement mode"}</span>
              <SelectControl
                value={mode}
                onValueChange={(v) => onMode(v as ReleaseEnforcementMode)}
                options={[
                  {
                    value: "observe",
                    label: isZh ? "观察模式（不自动阻断）" : "Observe (non-blocking)",
                  },
                  {
                    value: "enforce",
                    label: isZh ? "强制模式（仅 Passed 放行）" : "Enforce (Pass only)",
                  },
                ]}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
              <span>{isZh ? "Git Commit（可选）" : "Git commit (optional)"}</span>
              <Input
                value={gitCommit}
                onChange={(e) => onGitCommit(e.target.value)}
                placeholder="a576b3f"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
              <span>{isZh ? "均分降幅 ≤" : "Max score drop"}</span>
              <Input
                value={maxScoreDrop}
                onChange={(e) => onMaxScoreDrop(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
              <span>{isZh ? "通过率降幅 ≤" : "Max pass drop"}</span>
              <Input
                value={maxPassRateDrop}
                onChange={(e) => onMaxPassRateDrop(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
              <span>{isZh ? "回归结果对 ≤" : "Max regressions"}</span>
              <Input
                value={maxRegressions}
                onChange={(e) => onMaxRegressions(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
              <span>{isZh ? "最低覆盖 ≥" : "Min coverage"}</span>
              <Input
                value={minCoverage}
                onChange={(e) => onMinCoverage(e.target.value)}
              />
            </label>
          </div>

          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            <span>{isZh ? "关键用例 ID（逗号分隔，失败即阻断）" : "Critical case IDs (comma-separated)"}</span>
            <Input
              value={criticalCasesCsv}
              onChange={(e) => onCriticalCasesCsv(e.target.value)}
              placeholder="case-1, case-refund-timeout"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            <span>{isZh ? "必需评估器名称（留空则检查全部）" : "Required evaluator names (empty = all)"}</span>
            <Input
              value={requiredEvaluatorsCsv}
              onChange={(e) => onRequiredEvaluatorsCsv(e.target.value)}
              placeholder="tool-success, accuracy"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            <span>{isZh ? "报告标题（可选）" : "Report title (optional)"}</span>
            <Input
              value={reportTitle}
              onChange={(e) => onReportTitle(e.target.value)}
              placeholder={
                isZh ? "留空将自动按候选与基线名称生成" : "Auto-generated from experiment names"
              }
            />
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={onClose}
            >
              {isZh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={submitting || candidateId === ""}
            >
              {isZh ? "生成并保存报告" : "Generate report"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function VerdictBadge({
  verdict,
  isZh,
  large,
}: {
  verdict: ReleaseVerdict;
  isZh: boolean;
  large?: boolean;
}) {
  const base = large
    ? "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
    : "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap";

  if (verdict === "passed") {
    return (
      <span className={`${base} bg-emerald-500/15 text-emerald-700 dark:text-emerald-300`}>
        <ShieldCheck size={large ? 14 : 11} />
        <span>{isZh ? "Passed · 通过" : "Passed"}</span>
      </span>
    );
  }
  if (verdict === "blocked") {
    return (
      <span className={`${base} bg-red-500/15 text-red-700 dark:text-red-300`}>
        <ShieldX size={large ? 14 : 11} />
        <span>{isZh ? "Blocked · 阻断" : "Blocked"}</span>
      </span>
    );
  }
  return (
    <span className={`${base} bg-amber-500/15 text-amber-800 dark:text-amber-300`}>
      <ShieldAlert size={large ? 14 : 11} />
      <span>{isZh ? "Needs review · 待复核" : "Needs review"}</span>
    </span>
  );
}

function verdictSurfaceClass(verdict: ReleaseVerdict): string {
  if (verdict === "passed") {
    return "border-emerald-500/35 bg-emerald-500/[0.06]";
  }
  if (verdict === "blocked") {
    return "border-red-500/35 bg-red-500/[0.06]";
  }
  return "border-amber-500/35 bg-amber-500/[0.06]";
}

function SummaryTile({
  label,
  value,
  sub,
  tone = "neutral",
}: {
  label: string;
  value: string;
  sub: string;
  tone?: "neutral" | "danger" | "warning" | "success";
}) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border border-border bg-card px-3.5 py-3">
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <strong
        className={`text-lg font-semibold tabular-nums ${
          tone === "danger"
            ? "text-red-600 dark:text-red-400"
            : tone === "warning"
              ? "text-amber-700 dark:text-amber-300"
              : tone === "success"
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-foreground"
        }`}
      >
        {value}
      </strong>
      <span className="text-[11px] text-muted-foreground">{sub}</span>
    </div>
  );
}

function CaseCategoryBadge({
  category,
  isZh,
}: {
  category: ReleaseCaseCategory;
  isZh: boolean;
}) {
  switch (category) {
    case "regressed":
      return (
        <span className="inline-flex items-center gap-1 rounded bg-red-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 dark:text-red-300">
          {isZh ? "回归" : "Regressed"}
        </span>
      );
    case "missing":
      return (
        <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
          <AlertTriangle size={10} />
          {isZh ? "缺失" : "Missing"}
        </span>
      );
    case "improved":
      return (
        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 size={10} />
          {isZh ? "改善" : "Improved"}
        </span>
      );
    case "unchanged":
      return (
        <span className="inline-flex items-center rounded bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
          {isZh ? "未变化" : "Unchanged"}
        </span>
      );
  }
}

function PairStatusBadge({
  status,
  isZh,
}: {
  status: ReleaseCaseSummary["pairs"][number]["status"];
  isZh: boolean;
}) {
  switch (status) {
    case "regressed":
      return (
        <span className="w-fit rounded bg-red-500/15 px-1.5 py-0.2 text-[10px] font-semibold text-red-700 dark:text-red-300">
          {isZh ? "回归（通过 → 失败）" : "Regressed (pass → fail)"}
        </span>
      );
    case "improved":
      return (
        <span className="w-fit rounded bg-emerald-500/15 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
          {isZh ? "改善（失败 → 通过）" : "Improved (fail → pass)"}
        </span>
      );
    case "missing":
      return (
        <span className="w-fit rounded bg-amber-500/15 px-1.5 py-0.2 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
          {isZh ? "缺失 / 不可评分" : "Missing / Unscorable"}
        </span>
      );
    case "unchanged_pass":
      return (
        <span className="w-fit rounded bg-secondary px-1.5 py-0.2 text-[10px] text-muted-foreground">
          {isZh ? "保持通过" : "Unchanged pass"}
        </span>
      );
    case "unchanged_fail":
      return (
        <span className="w-fit rounded bg-secondary px-1.5 py-0.2 text-[10px] text-muted-foreground">
          {isZh ? "保持失败" : "Unchanged fail"}
        </span>
      );
  }
}

function splitCsv(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

function formatPct(value: number | null): string {
  return value === null ? "—" : `${(value * 100).toFixed(1)}%`;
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
