import {
  ArrowLeft,
  ChevronRight,
  CircleCheck,
  CircleX,
  Clock3,
  CopyPlus,
  FileText,
  FlaskConical,
  ListChecks,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Square,
  Target,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type {
  DatasetDetail,
  DatasetSummary,
  EvaluationAutomation,
  EvaluationAutomationPreviewResponse,
  EvaluationDeepReviewRule,
  EvaluationExecutionSummary,
  EvaluationComparison,
  EvaluationDetail,
  EvaluationPreflight,
  EvaluationPreflightRequest,
  EvaluationStatus,
  EvaluationSummary,
  EvaluationTraceSelector,
  EvaluationTrialResult,
  EvaluatorCalibration,
  EvaluatorDefinition,
  EvaluatorTemplate,
  ExperimentComparison,
  ExperimentSummary,
} from "@runprism/contracts";

import { fetchDataset, fetchDatasets } from "../datasets/api.js";
import { fetchContentText } from "../../shared/content.js";
import { formatCost, Metric } from "../traces/TracePrimitives.js";
import { useI18n, type TranslationKey } from "../../i18n.js";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SelectControl } from "@/components/ui/field";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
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
import { TooltipHint } from "@/components/ui/tooltip";
import { ErrorAlert } from "@/components/ui/error-alert";
import { Progress } from "@/components/ui/progress";
import {
  cancelEvaluation,
  compareExperiments,
  backfillEvaluationAutomation,
  createDeepReviewRule,
  fetchEvaluationExecutions,
  createExperiment,
  createEvaluatorTemplate,
  fetchEvaluation,
  fetchExperiments,
  fetchEvaluationComparison,
  fetchEvaluationPreflight,
  fetchEvaluationAutomations,
  fetchDeepReviewRules,
  fetchEvaluatorTemplates,
  fetchEvaluatorCalibration,
  fetchEvaluations,
  runEvaluatorTrial,
  saveEvaluationAutomation,
  previewEvaluationAutomation,
  retryEvaluationExecution,
  updateEvaluationAutomation,
  deleteDeepReviewRule,
} from "./api.js";

const EVALUATOR_OPTIONS: Array<{
  value: EvaluatorDefinition["kind"];
  label: string;
}> = [
  { value: "exact", label: "Exact output" },
  { value: "contains", label: "Contains text" },
  { value: "regex", label: "Regular expression" },
  { value: "json_valid", label: "Valid JSON" },
  { value: "max_latency_ms", label: "Maximum latency" },
  { value: "max_cost_micros", label: "Maximum cost" },
  { value: "max_tool_errors", label: "Maximum tool errors" },
  { value: "max_steps", label: "Maximum steps" },
  { value: "required_tool", label: "Require tool call" },
  { value: "forbidden_tool", label: "Forbid tool call" },
  {
    value: "max_duplicate_tool_calls",
    label: "Maximum duplicate tool calls",
  },
  { value: "llm_judge", label: "DeepSeek LLM Judge" },
];

const TRAJECTORY_EVALUATOR_TEMPLATES: EvaluatorTemplate[] = [
  {
    evaluatorId: "builtin:tool-selection",
    evaluator: {
      name: "tool-selection",
      version: 1,
      kind: "llm_judge",
      config: {
        model: "deepseek-flash",
        rubric:
          "Evaluate whether the agent selected the tools required by the task, avoided irrelevant or unsafe tools, and recovered sensibly from tool errors. Judge the execution trajectory and the final answer together.",
        allowExternalContent: true,
        temperature: 0,
        includeTrajectory: true,
      },
    },
    createdBy: "Runprism",
    createdAt: "2026-12-11T00:00:00.000Z",
  },
  {
    evaluatorId: "builtin:trajectory-correctness",
    evaluator: {
      name: "trajectory-correctness",
      version: 1,
      kind: "llm_judge",
      config: {
        model: "deepseek-flash",
        rubric:
          "Evaluate the full tool trajectory for correct ordering, necessary arguments, redundant repeated calls, unresolved errors, and whether the agent verified facts before acting. The final output alone is insufficient.",
        allowExternalContent: true,
        temperature: 0,
        includeTrajectory: true,
      },
    },
    createdBy: "Runprism",
    createdAt: "2026-12-11T00:00:00.000Z",
  },
];

export function EvaluatorsPage({
  canManage,
  canJudge,
  onOpenExperiments,
}: {
  canManage: boolean;
  canJudge: boolean;
  onOpenExperiments: () => void;
}) {
  const { t } = useI18n();
  return (
    <EvaluationWorkspace
      view="evaluators"
      canManage={canManage}
      canJudge={canJudge}
      onOpenTrace={() => undefined}
      onOpenDatasetItem={() => undefined}
      onOpenExperiments={onOpenExperiments}
    />
  );
}

export function ExperimentsPage({
  canManage,
  canJudge,
  initialDatasetId,
  initialRevisionId,
  initialPromptVersion,
  onOpenTrace,
  onOpenDatasetItem,
  onOpenEvaluators,
}: {
  canManage: boolean;
  canJudge: boolean;
  initialDatasetId?: string;
  initialRevisionId?: string;
  initialPromptVersion?: string;
  onOpenTrace: (traceId: string) => void;
  onOpenDatasetItem: (selection: {
    datasetId: string;
    revisionId: string;
    itemId: string;
  }) => void;
  onOpenEvaluators: () => void;
}) {
  return (
    <EvaluationWorkspace
      view="experiments"
      canManage={canManage}
      canJudge={canJudge}
      initialDatasetId={initialDatasetId}
      initialRevisionId={initialRevisionId}
      initialPromptVersion={initialPromptVersion}
      onOpenTrace={onOpenTrace}
      onOpenDatasetItem={onOpenDatasetItem}
      onOpenEvaluators={onOpenEvaluators}
    />
  );
}

function EvaluationWorkspace({
  view,
  canManage,
  canJudge,
  initialDatasetId,
  initialRevisionId,
  initialPromptVersion,
  onOpenTrace,
  onOpenDatasetItem,
  onOpenEvaluators,
  onOpenExperiments,
}: {
  view: "evaluators" | "experiments";
  canManage: boolean;
  canJudge: boolean;
  initialDatasetId?: string;
  initialRevisionId?: string;
  initialPromptVersion?: string;
  onOpenTrace: (traceId: string) => void;
  onOpenDatasetItem: (selection: {
    datasetId: string;
    revisionId: string;
    itemId: string;
  }) => void;
  onOpenEvaluators?: () => void;
  onOpenExperiments?: () => void;
}) {
  const { locale, t } = useI18n();
  const [evaluations, setEvaluations] = useState<EvaluationSummary[]>([]);
  const [experiments, setExperiments] = useState<ExperimentSummary[]>([]);
  const [selectedExperimentIds, setSelectedExperimentIds] = useState<
    Set<string>
  >(() => new Set());
  const [experimentComparison, setExperimentComparison] =
    useState<ExperimentComparison | null>(null);
  const [experimentComparisonLoading, setExperimentComparisonLoading] =
    useState(false);
  const [evaluatorTemplates, setEvaluatorTemplates] = useState<
    EvaluatorTemplate[]
  >([]);
  const [automations, setAutomations] = useState<EvaluationAutomation[]>([]);
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [experimentSearch, setExperimentSearch] = useState("");
  const [showComparison, setShowComparison] = useState(false);
  const [detail, setDetail] = useState<EvaluationDetail | null>(null);
  const [baselineId, setBaselineId] = useState("");
  const [candidateId, setCandidateId] = useState("");
  const [comparison, setComparison] =
    useState<EvaluationComparison | null>(null);
  const [datasetDetail, setDatasetDetail] = useState<DatasetDetail | null>(
    null,
  );
  const [datasetId, setDatasetId] = useState(initialDatasetId ?? "");
  const [revisionId, setRevisionId] = useState(initialRevisionId ?? "");
  const [evaluatorName, setEvaluatorName] = useState("output-rule");
  const [evaluatorVersion, setEvaluatorVersion] = useState("1");
  const [evaluatorKind, setEvaluatorKind] =
    useState<EvaluatorDefinition["kind"]>("exact");
  const [judgeModel, setJudgeModel] = useState("deepseek-flash");
  const [judgeRubric, setJudgeRubric] = useState(
    "Pass only when the candidate output fully satisfies the user request and is grounded in the available evidence.",
  );
  const [allowExternalContent, setAllowExternalContent] = useState(false);
  const [includeTrajectory, setIncludeTrajectory] = useState(false);
  const [configValue, setConfigValue] = useState("");
  const [duplicateToolName, setDuplicateToolName] = useState("");
  const [appName, setAppName] = useState("");
  const [promptVersion, setPromptVersion] = useState(
    initialPromptVersion ?? "",
  );
  const [serviceVersion, setServiceVersion] = useState("");
  const [environment, setEnvironment] = useState("test");
  const [timeRange, setTimeRange] = useState("24");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [experimentEvaluatorIds, setExperimentEvaluatorIds] = useState<
    Set<string>
  >(() => new Set());
  const [experimentPromptName, setExperimentPromptName] = useState("");
  const [experimentPromptContent, setExperimentPromptContent] = useState("");
  const [templateNotice, setTemplateNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preflight, setPreflight] = useState<EvaluationPreflight | null>(null);
  const [preflightInput, setPreflightInput] =
    useState<EvaluationPreflightRequest | null>(null);
  const [preflightLoading, setPreflightLoading] = useState(false);
  const [preflightError, setPreflightError] = useState<string | null>(null);
  const [candidateSelections, setCandidateSelections] = useState<
    Record<string, string>
  >({});
  const [trialCaseId, setTrialCaseId] = useState("");
  const [trialResult, setTrialResult] =
    useState<EvaluationTrialResult | null>(null);
  const [trialLoading, setTrialLoading] = useState(false);
  const [trialError, setTrialError] = useState<string | null>(null);
  const [automationAppName, setAutomationAppName] = useState("");
  const [automationPromptVersion, setAutomationPromptVersion] = useState("");
  const [automationServiceVersion, setAutomationServiceVersion] =
    useState("");
  const [automationEnvironment, setAutomationEnvironment] =
    useState("prod");
  const [automationRunStatus, setAutomationRunStatus] = useState("all");
  const [automationSampleRate, setAutomationSampleRate] = useState("100");
  const [automationSaving, setAutomationSaving] = useState(false);
  const [automationBackfilling, setAutomationBackfilling] = useState(false);
  const [automationNotice, setAutomationNotice] = useState<string | null>(
    null,
  );
  const [deepReviewRules, setDeepReviewRules] = useState<
    EvaluationDeepReviewRule[]
  >([]);
  const [selectedDeepEvaluatorId, setSelectedDeepEvaluatorId] = useState("");
  const [evaluatorSearch, setEvaluatorSearch] = useState("");
  const [selectedEvaluatorIds, setSelectedEvaluatorIds] = useState<
    Set<string>
  >(() => new Set());
  const [showEvaluatorGallery, setShowEvaluatorGallery] = useState(false);
  const [evaluatorGallerySearch, setEvaluatorGallerySearch] = useState("");
  const [calibration, setCalibration] =
    useState<EvaluatorCalibration | null>(null);
  const [calibrationLoading, setCalibrationLoading] = useState(false);
  const [calibrationError, setCalibrationError] = useState<string | null>(null);
  const [deepTriggerOn, setDeepTriggerOn] = useState<
    "failed" | "unscorable"
  >("failed");
  const [deepSampleRate, setDeepSampleRate] = useState("100");
  const [deepReviewSaving, setDeepReviewSaving] = useState(false);
  const [deepReviewError, setDeepReviewError] = useState<string | null>(null);
  const [automationTargetType, setAutomationTargetType] = useState<
    "trace" | "span"
  >("trace");
  const [automationSpanType, setAutomationSpanType] = useState("llm.call");
  const [automationSpanName, setAutomationSpanName] = useState("");
  const [automationSpanStatus, setAutomationSpanStatus] = useState("all");
  const [automationPreview, setAutomationPreview] =
    useState<EvaluationAutomationPreviewResponse | null>(null);
  const [automationPreviewLoading, setAutomationPreviewLoading] =
    useState(false);
  const [executions, setExecutions] = useState<EvaluationExecutionSummary[]>(
    [],
  );
  const [executionRetryingId, setExecutionRetryingId] = useState<string | null>(
    null,
  );
  const [evaluatorTab, setEvaluatorTab] = useState<
    "overview" | "configuration" | "test" | "activity"
  >("overview");
  const [showEvaluatorDialog, setShowEvaluatorDialog] = useState(false);
  const [showExperimentDialog, setShowExperimentDialog] = useState(false);
  const [experimentStep, setExperimentStep] = useState(0);
  const [auditCase, setAuditCase] =
    useState<EvaluationDetail["cases"][number] | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const preferredRevisionRef = useRef<string | null>(
    initialRevisionId ?? null,
  );
  const preflightGeneration = useRef(0);
  const evaluatorKindLabel = (kind: EvaluatorDefinition["kind"]) =>
    t(`evaluator.kind.${kind}` as TranslationKey);

  const loadEvaluations = async (preferredId?: string) => {
    setLoading(true);
    try {
      const next = await fetchEvaluations();
      setEvaluations(next);
      const completed = next.filter(
        (evaluation) => evaluation.status === "completed",
      );
      setCandidateId((current) =>
        completed.some((evaluation) => evaluation.evaluationId === current)
          ? current
          : completed[0]?.evaluationId ?? "",
      );
      setBaselineId((current) =>
        completed.some((evaluation) => evaluation.evaluationId === current)
          ? current
          : completed[1]?.evaluationId ?? "",
      );
      const nextSelected =
        preferredId ??
        (selectedId !== null &&
        next.some((evaluation) => evaluation.evaluationId === selectedId)
          ? selectedId
          : null);
      setSelectedId(nextSelected);
      setError(null);
    } catch (loadError) {
      setError(message(loadError, "Unable to load evaluations"));
    } finally {
      setLoading(false);
    }
  };

  const loadDetail = async (evaluationId: string) => {
    try {
      setDetail(await fetchEvaluation(evaluationId));
      setError(null);
    } catch (loadError) {
      setDetail(null);
      setError(message(loadError, "Unable to load evaluation"));
    }
  };

  useEffect(() => {
    void Promise.all([
      loadEvaluations(),
      fetchDatasets()
        .then((next) => {
          setDatasets(next);
          setDatasetId(
            (current) =>
              current ||
              initialDatasetId ||
              next[0]?.datasetId ||
              "",
          );
        })
        .catch((loadError: unknown) => {
          setError(message(loadError, "Unable to load datasets"));
        }),
      fetchEvaluatorTemplates()
        .then(setEvaluatorTemplates)
        .catch((loadError: unknown) => {
          setError(message(loadError, "Unable to load evaluator templates"));
        }),
      fetchEvaluationAutomations()
        .then(setAutomations)
        .catch((loadError: unknown) => {
          setError(message(loadError, "Unable to load automations"));
        }),
      fetchExperiments()
        .then(setExperiments)
        .catch((loadError: unknown) => {
          setError(message(loadError, "Unable to load experiments"));
        }),
    ]);
  }, [initialDatasetId]);

  useEffect(() => {
    if (view === "evaluators" || selectedId === null) {
      setDetail(null);
      return;
    }
    void loadDetail(selectedId);
  }, [selectedId, view]);

  useEffect(() => {
    if (
      view === "evaluators" ||
      selectedId === null ||
      (detail?.status !== "queued" && detail?.status !== "running")
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      void loadDetail(selectedId);
      void loadEvaluations(selectedId);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [detail?.status, selectedId, view]);

  useEffect(() => {
    if (datasetId === "") {
      setDatasetDetail(null);
      setRevisionId("");
      return;
    }
    void fetchDataset(datasetId)
      .then((next) => {
        setDatasetDetail(next);
        const preferredRevision = preferredRevisionRef.current;
        preferredRevisionRef.current = null;
        setRevisionId(
          next.revisions.some(
            (revision) => revision.revisionId === preferredRevision,
          )
            ? (preferredRevision as string)
            : next.revisions[0]?.revisionId ?? "",
        );
      })
      .catch((loadError: unknown) => {
        setError(message(loadError, "Unable to load dataset revisions"));
      });
  }, [datasetId]);

  useEffect(() => {
    if (!canManage || revisionId === "") {
      setPreflight(null);
      setPreflightInput(null);
      setPreflightLoading(false);
      setPreflightError(null);
      return;
    }
    const generation = ++preflightGeneration.current;
    setPreflight(null);
    setPreflightInput(null);
    setPreflightError(null);
    setPreflightLoading(true);
    const input: EvaluationPreflightRequest = {
      datasetRevisionId: revisionId,
      traceSelector: traceSelectorFromFilters(
        {
          appName,
          promptVersion,
          serviceVersion,
          environment,
          timeRange,
        },
        new Date(),
      ),
    };
    const timer = window.setTimeout(() => {
      void fetchEvaluationPreflight(input)
        .then((result) => {
          if (generation !== preflightGeneration.current) {
            return;
          }
          setPreflight(result);
          setPreflightInput(input);
          setCandidateSelections((current) => {
            const next: Record<string, string> = {};
            for (const evaluationCase of result.cases) {
              const selected = current[evaluationCase.caseId];
              if (
                selected !== undefined &&
                evaluationCase.candidates.some(
                  (candidate) => candidate.traceId === selected,
                )
              ) {
                next[evaluationCase.caseId] = selected;
              }
            }
            return next;
          });
          setTrialCaseId((current) =>
            result.cases.some(
              (evaluationCase) =>
                evaluationCase.caseId === current &&
                evaluationCase.candidates.length > 0,
            )
              ? current
              : result.cases.find(
                    (evaluationCase) =>
                      evaluationCase.candidates.length === 1,
                  )?.caseId ??
                  result.cases.find(
                    (evaluationCase) =>
                      evaluationCase.candidates.length > 0,
                  )?.caseId ??
                  "",
          );
        })
        .catch((loadError: unknown) => {
          if (generation === preflightGeneration.current) {
            setPreflightError(
              message(loadError, "Unable to check candidate coverage"),
            );
          }
        })
        .finally(() => {
          if (generation === preflightGeneration.current) {
            setPreflightLoading(false);
          }
        });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [
    appName,
    canManage,
    environment,
    promptVersion,
    revisionId,
    serviceVersion,
    timeRange,
  ]);

  useEffect(() => {
    setTrialResult(null);
    setTrialError(null);
  }, [
    allowExternalContent,
    configValue,
    evaluatorKind,
    evaluatorName,
    evaluatorVersion,
    judgeModel,
    judgeRubric,
    trialCaseId,
  ]);

  useEffect(() => {
    const existing = automations.find(
      (automation) => automation.evaluatorId === selectedTemplateId,
    );
    const template = evaluatorTemplates.find(
      (candidate) => candidate.evaluatorId === selectedTemplateId,
    );
    setAutomationAppName(existing?.selector.appName ?? "");
    setAutomationPromptVersion(existing?.selector.promptVersion ?? "");
    setAutomationServiceVersion(existing?.selector.serviceVersion ?? "");
    setAutomationEnvironment(existing?.selector.environment ?? "prod");
    setAutomationRunStatus(existing?.selector.runStatus ?? "all");
    setAutomationTargetType(existing?.targetType ?? "trace");
    setAutomationSpanType(
      existing?.spanSelector.spanType ?? "llm.call",
    );
    setAutomationSpanName(existing?.spanSelector.name ?? "");
    setAutomationSpanStatus(existing?.spanSelector.status ?? "all");
    setAutomationSampleRate(
      String(
        Math.round(
          (existing?.sampleRate ??
            (template?.evaluator.kind === "llm_judge" ? 0.1 : 1)) * 100,
        ),
      ),
    );
  }, [automations, evaluatorTemplates, selectedTemplateId]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (experimentEvaluatorIds.size === 0) {
      setError("Select at least one evaluator before starting an experiment.");
      return;
    }
    const experimentHasJudge = evaluatorTemplates.some(
      (template) =>
        experimentEvaluatorIds.has(template.evaluatorId) &&
        template.evaluator.kind === "llm_judge",
    );
    if (
      experimentHasJudge &&
      (!canJudge || !allowExternalContent)
    ) {
      setError(
        "Allow external content for every LLM Judge selected in this experiment.",
      );
      return;
    }
    if (revisionId === "") {
      setError("Create a dataset revision before starting an experiment.");
      return;
    }
    if (preflight === null || preflightInput === null) {
      setError("Check candidate coverage before starting an experiment.");
      return;
    }
    const unresolved = preflight.cases.filter(
      (evaluationCase) =>
        evaluationCase.status === "ambiguous" &&
        !evaluationCase.candidates.some(
          (candidate) =>
            candidate.traceId === candidateSelections[evaluationCase.caseId],
        ),
    );
    if (unresolved.length > 0) {
      setError(
        `Select a candidate trace for ${unresolved.length} ambiguous case${
          unresolved.length === 1 ? "" : "s"
        }.`,
      );
      return;
    }
    setSubmitting(true);
    try {
      const selectedNames = evaluatorTemplates
        .filter((template) => experimentEvaluatorIds.has(template.evaluatorId))
        .map((template) => `${template.evaluator.name} v${template.evaluator.version}`);
      const created = await createExperiment({
        name:
          selectedNames.length === 1
            ? selectedNames[0] ?? "Experiment"
            : `Experiment · ${selectedNames.length} evaluators`,
        datasetRevisionId: revisionId,
        evaluatorIds: [...experimentEvaluatorIds],
        traceSelector: preflightInput.traceSelector,
        candidateSelections: Object.entries(candidateSelections).map(
          ([caseId, traceId]) => ({ caseId, traceId }),
        ),
        ...(experimentPromptContent.trim() === ""
          ? {}
          : {
              prompt: {
                name: experimentPromptName.trim() || "prompt",
                content: experimentPromptContent,
              },
            }),
      });
      const firstEvaluation = created.evaluations[0] ?? null;
      setExperiments(await fetchExperiments());
      await loadEvaluations(firstEvaluation?.evaluationId);
      setSelectedId(firstEvaluation?.evaluationId ?? null);
      setShowExperimentDialog(false);
      setError(null);
    } catch (submitError) {
      setError(message(submitError, "Unable to start experiment"));
    } finally {
      setSubmitting(false);
    }
  };

  const cancel = async () => {
    if (selectedId === null) {
      return;
    }
    try {
      setDetail(await cancelEvaluation(selectedId));
      await loadEvaluations(selectedId);
    } catch (cancelError) {
      setError(message(cancelError, "Unable to cancel evaluation"));
    }
  };

  const compare = async () => {
    if (baselineId === "" || candidateId === "") {
      setError("Select two completed evaluation runs.");
      return;
    }
    try {
      setComparison(
        await fetchEvaluationComparison(baselineId, candidateId),
      );
      setError(null);
    } catch (compareError) {
      setComparison(null);
      setError(message(compareError, "Unable to compare evaluations"));
    }
  };

  const compareExperimentSet = async () => {
    if (selectedExperimentIds.size < 2 || selectedExperimentIds.size > 5) {
      setError("Select 2-5 experiments to compare.");
      return;
    }
    setExperimentComparisonLoading(true);
    try {
      setExperimentComparison(
        await compareExperiments([...selectedExperimentIds]),
      );
      setError(null);
    } catch (comparisonError) {
      setError(message(comparisonError, "Unable to compare experiments"));
    } finally {
      setExperimentComparisonLoading(false);
    }
  };

  const runTrial = async () => {
    const evaluationCase = preflight?.cases.find(
      (candidate) => candidate.caseId === trialCaseId,
    );
    if (evaluationCase === undefined) {
      setTrialError("Select a case with a matched candidate trace.");
      return;
    }
    const candidateTraceId =
      candidateSelections[evaluationCase.caseId] ??
      (evaluationCase.candidates.length === 1
        ? evaluationCase.candidates[0]?.traceId
        : undefined);
    if (candidateTraceId === undefined) {
      setTrialError("Resolve the candidate trace before running a trial.");
      return;
    }
    try {
      const evaluator = evaluatorFromForm({
        name: evaluatorName,
        version: evaluatorVersion,
        kind: evaluatorKind,
        configValue,
        judgeModel,
        judgeRubric,
        allowExternalContent,
        includeTrajectory,
        duplicateToolName,
      });
      if (evaluator.kind === "llm_judge") {
        setTrialError("Use a full evaluation run to test the LLM Judge.");
        return;
      }
      setTrialLoading(true);
      setTrialError(null);
      setTrialResult(
        await runEvaluatorTrial({
          datasetRevisionId: revisionId,
          caseId: evaluationCase.caseId,
          candidateTraceId,
          evaluator,
        }),
      );
    } catch (trialFailure) {
      setTrialResult(null);
      setTrialError(
        message(trialFailure, "Unable to test this evaluator"),
      );
    } finally {
      setTrialLoading(false);
    }
  };

  const applyEvaluatorDefinition = (evaluator: EvaluatorDefinition) => {
    setEvaluatorName(evaluator.name);
    setEvaluatorVersion(String(evaluator.version));
    setEvaluatorKind(evaluator.kind);
    setConfigValue(evaluatorConfigValue(evaluator));
    setJudgeModel(
      evaluator.kind === "llm_judge"
        ? evaluator.config.model
        : "deepseek-flash",
    );
    setJudgeRubric(
      evaluator.kind === "llm_judge"
        ? evaluator.config.rubric
        : "Pass only when the candidate output fully satisfies the user request and is grounded in the available evidence.",
    );
    setAllowExternalContent(false);
    setIncludeTrajectory(
      evaluator.kind === "llm_judge" &&
        evaluator.config.includeTrajectory === true,
    );
    setDuplicateToolName(
      evaluator.kind === "max_duplicate_tool_calls"
        ? evaluator.config.toolName ?? ""
        : "",
    );
  };

  const saveEvaluatorTemplate = async () => {
    setSavingTemplate(true);
    try {
      const definition = evaluatorFromForm({
        name: evaluatorName,
        version: evaluatorVersion,
        kind: evaluatorKind,
        configValue,
        judgeModel,
        judgeRubric,
        allowExternalContent,
        includeTrajectory,
        duplicateToolName,
        requireExternalConsent: false,
      });
      const sameName = evaluatorTemplates.filter(
        (template) => template.evaluator.name === definition.name,
      );
      const sameVersion = sameName.find(
        (template) => template.evaluator.version === definition.version,
      );
      const evaluator =
        sameVersion === undefined ||
        evaluatorDefinitionsEqual(sameVersion.evaluator, definition)
          ? definition
          : {
              ...definition,
              version:
                Math.max(
                  definition.version,
                  ...sameName.map((template) => template.evaluator.version),
                ) + 1,
            };
      const created = await createEvaluatorTemplate({
        evaluator,
      });
      const next = await fetchEvaluatorTemplates();
      setEvaluatorTemplates(next);
      setSelectedTemplateId(created.evaluatorId);
      setEvaluatorVersion(String(created.evaluator.version));
      setTemplateNotice(
        `Saved ${created.evaluator.name} v${created.evaluator.version}`,
      );
      setShowEvaluatorDialog(false);
      setEvaluatorTab("overview");
      setError(null);
    } catch (saveError) {
      setTemplateNotice(null);
      setError(
        message(saveError, "Unable to save evaluator template"),
      );
    } finally {
      setSavingTemplate(false);
    }
  };

  const currentAutomation =
    automations.find(
      (automation) => automation.evaluatorId === selectedTemplateId,
    ) ?? null;
  const deepReviewEvaluatorOptions = evaluatorTemplates.filter(
    (template) =>
      template.evaluatorId !== selectedTemplateId &&
      template.evaluator.kind !== "exact" &&
      (template.evaluator.kind !== "llm_judge" || canJudge),
  );

  useEffect(() => {
    if (selectedTemplateId === "") {
      setCalibration(null);
      setCalibrationError(null);
      setCalibrationLoading(false);
      return;
    }
    let active = true;
    setCalibrationLoading(true);
    void fetchEvaluatorCalibration(selectedTemplateId)
      .then((result) => {
        if (active) {
          setCalibration(result);
          setCalibrationError(null);
        }
      })
      .catch((loadError: unknown) => {
        if (active) {
          setCalibration(null);
          setCalibrationError(
            message(loadError, "Unable to load Judge calibration"),
          );
        }
      })
      .finally(() => {
        if (active) {
          setCalibrationLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [selectedTemplateId]);

  useEffect(() => {
    if (currentAutomation?.mode !== "realtime") {
      setDeepReviewRules([]);
      setDeepReviewError(null);
      return;
    }
    setDeepReviewRules([]);
    let cancelled = false;
    void fetchDeepReviewRules(currentAutomation.automationId)
      .then((rules) => {
        if (!cancelled) {
          setDeepReviewRules(rules);
          setDeepReviewError(null);
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setDeepReviewError(
            message(loadError, "Unable to load deep review rules"),
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [currentAutomation?.automationId, currentAutomation?.mode]);

  useEffect(() => {
    if (currentAutomation === null) {
      setExecutions([]);
      return;
    }
    let cancelled = false;
    void fetchEvaluationExecutions(currentAutomation.automationId, 20)
      .then((next) => {
        if (!cancelled) {
          setExecutions(next);
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setError(message(loadError, "Unable to load evaluation executions"));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [currentAutomation?.automationId]);

  useEffect(() => {
    setSelectedDeepEvaluatorId((current) =>
      deepReviewEvaluatorOptions.some(
        (template) => template.evaluatorId === current,
      )
        ? current
        : deepReviewEvaluatorOptions[0]?.evaluatorId ?? "",
    );
  }, [evaluatorTemplates, selectedTemplateId]);

  const saveAutomation = async () => {
    if (selectedTemplateId === "") {
      setError("Select a saved evaluator before enabling online evaluation.");
      return;
    }
    const sampleRatePercent = Number(automationSampleRate);
    if (
      !Number.isFinite(sampleRatePercent) ||
      sampleRatePercent < 0 ||
      sampleRatePercent > 100
    ) {
      setError("Sample rate must be between 0 and 100 percent.");
      return;
    }
    setAutomationSaving(true);
    try {
      const saved = await saveEvaluationAutomation({
        evaluatorId: selectedTemplateId,
        targetType: automationTargetType,
        ...(automationTargetType === "span"
          ? {
              spanSelector: {
                ...(automationSpanType === ""
                  ? {}
                  : {
                      spanType: automationSpanType as NonNullable<
                        EvaluationAutomation["spanSelector"]["spanType"]
                      >,
                    }),
                ...(automationSpanName.trim() === ""
                  ? {}
                  : { name: automationSpanName.trim() }),
                ...(automationSpanStatus === "all"
                  ? {}
                  : {
                      status: automationSpanStatus as NonNullable<
                        EvaluationAutomation["spanSelector"]["status"]
                      >,
                    }),
              },
            }
          : {}),
        selector: {
          ...(automationAppName.trim() === ""
            ? {}
            : { appName: automationAppName.trim() }),
          ...(automationPromptVersion.trim() === ""
            ? {}
            : { promptVersion: automationPromptVersion.trim() }),
          ...(automationServiceVersion.trim() === ""
            ? {}
            : { serviceVersion: automationServiceVersion.trim() }),
          ...(automationEnvironment === "all"
            ? {}
            : {
                environment: automationEnvironment as NonNullable<
                  EvaluationAutomation["selector"]["environment"]
                >,
              }),
          ...(automationRunStatus === "all"
            ? {}
            : {
                runStatus: automationRunStatus as NonNullable<
                  EvaluationAutomation["selector"]["runStatus"]
                >,
              }),
        },
        sampleRate: sampleRatePercent / 100,
        enabled: true,
      });
      setAutomations((current) => [
        saved,
        ...current.filter(
          (automation) => automation.automationId !== saved.automationId,
        ),
      ]);
      setAutomationNotice(
        saved.mode === "realtime"
          ? "Live check enabled for incoming traces."
          : "Async review enabled for sampled traces.",
      );
      setError(null);
    } catch (saveError) {
      setAutomationNotice(null);
      setError(
        message(saveError, "Unable to save online evaluation settings"),
      );
    } finally {
      setAutomationSaving(false);
    }
  };

  const toggleAutomation = async () => {
    if (currentAutomation === null) {
      return;
    }
    setAutomationSaving(true);
    try {
      const updated = await updateEvaluationAutomation(
        currentAutomation.automationId,
        !currentAutomation.enabled,
      );
      setAutomations((current) =>
        current.map((automation) =>
          automation.automationId === updated.automationId
            ? updated
            : automation,
        ),
      );
      setAutomationNotice(
        updated.enabled ? "Online evaluation enabled." : "Online evaluation disabled.",
      );
      setError(null);
    } catch (toggleError) {
      setAutomationNotice(null);
      setError(message(toggleError, "Unable to update online evaluation"));
    } finally {
      setAutomationSaving(false);
    }
  };

  const runBackfill = async () => {
    if (currentAutomation === null) {
      return;
    }
    const startedBefore = new Date();
    const startedAfter = new Date(
      startedBefore.getTime() - 7 * 24 * 60 * 60 * 1000,
    );
    setAutomationBackfilling(true);
    try {
      const result = await backfillEvaluationAutomation(
        currentAutomation.automationId,
        {
          startedAfter: startedAfter.toISOString(),
          startedBefore: startedBefore.toISOString(),
        },
      );
      setAutomationNotice(
        `${result.queued} matching trace${result.queued === 1 ? "" : "s"} queued for backfill.`,
      );
      setError(null);
    } catch (backfillError) {
      setAutomationNotice(null);
      setError(message(backfillError, "Unable to start historical backfill"));
    } finally {
      setAutomationBackfilling(false);
    }
  };

  const previewAutomation = async () => {
    if (selectedTemplateId === "") {
      return;
    }
    setAutomationPreviewLoading(true);
    try {
      setAutomationPreview(
        await previewEvaluationAutomation({
          evaluatorId: selectedTemplateId,
          targetType: automationTargetType,
          ...(automationTargetType === "span"
            ? {
                spanSelector: {
                  ...(automationSpanType === ""
                    ? {}
                    : {
                        spanType: automationSpanType as NonNullable<
                          EvaluationAutomation["spanSelector"]["spanType"]
                        >,
                      }),
                  ...(automationSpanName.trim() === ""
                    ? {}
                    : { name: automationSpanName.trim() }),
                  ...(automationSpanStatus === "all"
                    ? {}
                    : {
                        status: automationSpanStatus as NonNullable<
                          EvaluationAutomation["spanSelector"]["status"]
                        >,
                      }),
                },
              }
            : {}),
          selector: {
            ...(automationAppName.trim() === ""
              ? {}
              : { appName: automationAppName.trim() }),
            ...(automationPromptVersion.trim() === ""
              ? {}
              : { promptVersion: automationPromptVersion.trim() }),
            ...(automationServiceVersion.trim() === ""
              ? {}
              : { serviceVersion: automationServiceVersion.trim() }),
            ...(automationEnvironment === "all"
              ? {}
              : {
                  environment: automationEnvironment as NonNullable<
                    EvaluationAutomation["selector"]["environment"]
                  >,
                }),
            ...(automationRunStatus === "all"
              ? {}
              : {
                  runStatus: automationRunStatus as NonNullable<
                    EvaluationAutomation["selector"]["runStatus"]
                  >,
                }),
          },
          sampleRate: Math.min(
            1,
            Math.max(0, Number(automationSampleRate) / 100),
          ),
        }),
      );
      setError(null);
    } catch (previewError) {
      setAutomationPreview(null);
      setError(message(previewError, "Unable to preview automation volume"));
    } finally {
      setAutomationPreviewLoading(false);
    }
  };

  const retryExecution = async (executionId: string) => {
    setExecutionRetryingId(executionId);
    try {
      await retryEvaluationExecution(executionId);
      setExecutions((current) =>
        current.map((execution) =>
          execution.executionId === executionId
            ? {
                ...execution,
                status: "pending",
                score: null,
                passed: null,
                reason: null,
                error: null,
                completedAt: null,
              }
            : execution,
        ),
      );
      setError(null);
    } catch (retryError) {
      setError(message(retryError, "Unable to retry execution"));
    } finally {
      setExecutionRetryingId(null);
    }
  };

  const addDeepReviewRule = async () => {
    if (currentAutomation === null || selectedDeepEvaluatorId === "") {
      return;
    }
    const sampleRate = Number(deepSampleRate);
    if (!Number.isFinite(sampleRate) || sampleRate < 0 || sampleRate > 100) {
      setDeepReviewError("Deep review sample rate must be between 0 and 100.");
      return;
    }
    setDeepReviewSaving(true);
    try {
      const created = await createDeepReviewRule({
        sourceAutomationId: currentAutomation.automationId,
        evaluatorId: selectedDeepEvaluatorId,
        triggerOn: deepTriggerOn,
        sampleRate: sampleRate / 100,
      });
      setDeepReviewRules((current) => [
        created,
        ...current.filter((rule) => rule.ruleId !== created.ruleId),
      ]);
      setDeepReviewError(null);
    } catch (createError) {
      setDeepReviewError(
        message(createError, "Unable to add deep review rule"),
      );
    } finally {
      setDeepReviewSaving(false);
    }
  };

  const removeDeepReviewRule = async (ruleId: string) => {
    setDeepReviewSaving(true);
    try {
      await deleteDeepReviewRule(ruleId);
      setDeepReviewRules((current) =>
        current.filter((rule) => rule.ruleId !== ruleId),
      );
      setDeepReviewError(null);
    } catch (deleteError) {
      setDeepReviewError(
        message(deleteError, "Unable to remove deep review rule"),
      );
    } finally {
      setDeepReviewSaving(false);
    }
  };

  const reuseConfiguration = async () => {
    if (detail === null) {
      return;
    }
    try {
      const nextDataset = await fetchDataset(detail.datasetId);
      const evaluator = detail.evaluator;
      applyEvaluatorDefinition(evaluator);
      const matchingTemplate = evaluatorTemplates.find(
        (template) =>
          template.evaluator.name === evaluator.name &&
          template.evaluator.version === evaluator.version,
      );
      setSelectedTemplateId(matchingTemplate?.evaluatorId ?? "");
      setTemplateNotice(
        matchingTemplate === undefined
          ? null
          : `Loaded ${evaluator.name} v${evaluator.version}`,
      );
      setAppName(detail.traceSelector.appName ?? "");
      setPromptVersion(detail.traceSelector.promptVersion ?? "");
      setServiceVersion(detail.traceSelector.serviceVersion ?? "");
      setEnvironment(detail.traceSelector.environment ?? "all");
      setTimeRange(
        selectorTimeRange(
          detail.traceSelector.startedAfter,
          detail.traceSelector.startedBefore,
        ),
      );
      if (detail.datasetId !== datasetId) {
        preferredRevisionRef.current = detail.datasetRevisionId;
        setDatasetId(detail.datasetId);
      } else {
        setDatasetDetail(nextDataset);
        setRevisionId(detail.datasetRevisionId);
      }
      setError(null);
      openExperimentWizard();
    } catch (reuseError) {
      setError(message(reuseError, "Unable to reuse evaluation configuration"));
    }
  };

  const unresolvedCases =
    preflight?.cases.filter(
      (evaluationCase) =>
        evaluationCase.status === "ambiguous" &&
        !evaluationCase.candidates.some(
          (candidate) =>
            candidate.traceId === candidateSelections[evaluationCase.caseId],
        ),
    ) ?? [];
  const trialCases =
    preflight?.cases.filter(
      (evaluationCase) => evaluationCase.candidates.length > 0,
    ) ?? [];
  const selectedTrialCase = trialCases.find(
    (evaluationCase) => evaluationCase.caseId === trialCaseId,
  );
  const selectedTrialTraceId =
    selectedTrialCase === undefined
      ? ""
      : candidateSelections[selectedTrialCase.caseId] ??
        (selectedTrialCase.candidates.length === 1
          ? selectedTrialCase.candidates[0]?.traceId ?? ""
          : "");
  const trialAvailable =
    selectedTrialTraceId !== "" && evaluatorKind !== "llm_judge";
  const selectedTemplate =
    evaluatorTemplates.find(
      (template) => template.evaluatorId === selectedTemplateId,
    ) ?? null;
  const selectedExperimentTemplates = evaluatorTemplates.filter((template) =>
    experimentEvaluatorIds.has(template.evaluatorId),
  );
  const selectedExperimentHasJudge = selectedExperimentTemplates.some(
    (template) => template.evaluator.kind === "llm_judge",
  );
  const automationSupported =
    selectedTemplate === null ||
    (selectedTemplate.evaluator.kind !== "exact" &&
      (selectedTemplate.evaluator.kind !== "llm_judge" || canJudge));
  const selectedTemplateUsage =
    selectedTemplate === null
      ? 0
      : evaluations.filter(
          (evaluation) =>
            evaluation.evaluatorName === selectedTemplate.evaluator.name &&
            evaluation.evaluatorVersion ===
              selectedTemplate.evaluator.version,
        ).length;
  const filteredEvaluatorTemplates = evaluatorTemplates.filter((template) => {
    const query = evaluatorSearch.trim().toLowerCase();
    if (query === "") {
      return true;
    }
    return (
      template.evaluator.name.toLowerCase().includes(query) ||
      evaluatorKindLabel(template.evaluator.kind).toLowerCase().includes(query)
    );
  });
  const selectedEvaluatorTemplates = filteredEvaluatorTemplates.filter(
    (template) => selectedEvaluatorIds.has(template.evaluatorId),
  );
  const allEvaluatorTemplatesSelected =
    filteredEvaluatorTemplates.length > 0 &&
    filteredEvaluatorTemplates.every((template) =>
      selectedEvaluatorIds.has(template.evaluatorId),
    );
  const galleryEvaluatorTemplates = [
    ...TRAJECTORY_EVALUATOR_TEMPLATES,
    ...evaluatorTemplates,
  ].filter((template) => {
    const query = evaluatorGallerySearch.trim().toLowerCase();
    return (
      query === "" ||
      template.evaluator.name.toLowerCase().includes(query) ||
      evaluatorKindLabel(template.evaluator.kind).toLowerCase().includes(query)
    );
  });
  const galleryEvaluatorOptions = EVALUATOR_OPTIONS.filter((option) => {
    const query = evaluatorGallerySearch.trim().toLowerCase();
    return (
      query === "" ||
      evaluatorKindLabel(option.value).toLowerCase().includes(query)
    );
  });
  const automationForEvaluator = (evaluatorId: string) =>
    automations.find((automation) => automation.evaluatorId === evaluatorId);
  const usageForEvaluator = (template: EvaluatorTemplate) =>
    evaluations.filter(
      (evaluation) =>
        evaluation.evaluatorName === template.evaluator.name &&
        evaluation.evaluatorVersion === template.evaluator.version,
    ).length;
  const filteredEvaluations = evaluations.filter((evaluation) => {
    const query = experimentSearch.trim().toLowerCase();
    return (
      query === "" ||
      evaluation.evaluatorName.toLowerCase().includes(query) ||
      evaluation.datasetName.toLowerCase().includes(query) ||
      evaluationVersionLabel(evaluation).toLowerCase().includes(query)
    );
  });
  const evaluatorPagination = useTablePagination(
    filteredEvaluatorTemplates.length,
    {
      resetKey: evaluatorSearch,
    },
  );
  const evaluationPagination = useTablePagination(
    filteredEvaluations.length,
    {
      resetKey: experimentSearch,
    },
  );
  const pageEvaluatorTemplates = filteredEvaluatorTemplates.slice(
    evaluatorPagination.startIndex,
    evaluatorPagination.endIndex,
  );
  const pageEvaluations = filteredEvaluations.slice(
    evaluationPagination.startIndex,
    evaluationPagination.endIndex,
  );

  const selectEvaluatorTemplate = (template: EvaluatorTemplate) => {
    setSelectedTemplateId(template.evaluatorId);
    applyEvaluatorDefinition(template.evaluator);
    setAutomationNotice(null);
    setTemplateNotice(
      `Loaded ${template.evaluator.name} v${template.evaluator.version}`,
    );
    setEvaluatorTab("overview");
    setError(null);
  };

  const toggleEvaluatorSelection = (
    evaluatorId: string,
    selected: boolean,
  ) => {
    setSelectedEvaluatorIds((current) => {
      const next = new Set(current);
      if (selected) {
        next.add(evaluatorId);
      } else {
        next.delete(evaluatorId);
      }
      return next;
    });
  };

  const toggleAllEvaluatorTemplates = (selected: boolean) => {
    setSelectedEvaluatorIds(
      selected
        ? new Set(
            filteredEvaluatorTemplates.map(
              (template) => template.evaluatorId,
            ),
          )
        : new Set(),
    );
  };

  const startBlankEvaluator = (kind: EvaluatorDefinition["kind"]) => {
    setSelectedTemplateId("");
    setEvaluatorName("");
    setEvaluatorVersion("1");
    setEvaluatorKind(kind);
    setConfigValue("");
    setJudgeModel("deepseek-flash");
    setJudgeRubric(t("evaluator.editor.defaultRubric"));
    setAllowExternalContent(false);
    setIncludeTrajectory(false);
    setDuplicateToolName("");
    setTemplateNotice(null);
    setShowEvaluatorGallery(false);
    setShowEvaluatorDialog(true);
  };

  const openNewEvaluator = () => {
    setEvaluatorGallerySearch("");
    setShowEvaluatorGallery(true);
  };

  const openExperimentWizard = () => {
    setExperimentStep(0);
    setExperimentEvaluatorIds(
      selectedTemplateId === ""
        ? new Set()
        : new Set([selectedTemplateId]),
    );
    setShowExperimentDialog(true);
  };

  const startFromEvaluatorTemplate = (template: EvaluatorTemplate) => {
    setSelectedTemplateId("");
    applyEvaluatorDefinition(template.evaluator);
    const nextVersion =
      Math.max(
        1,
        ...evaluatorTemplates
          .filter(
            (candidate) =>
              candidate.evaluator.name === template.evaluator.name,
          )
          .map((candidate) => candidate.evaluator.version),
      ) + 1;
    setEvaluatorVersion(String(nextVersion));
    setTemplateNotice(null);
    setShowEvaluatorGallery(false);
    setShowEvaluatorDialog(true);
  };

  if (view === "evaluators") {
    const ruleCount = evaluatorTemplates.filter(
      (template) => template.evaluator.kind !== "llm_judge",
    ).length;
    const judgeCount = evaluatorTemplates.length - ruleCount;
    return (
      <div className="page">
        <div className="page-actions-only">
          <div className="evaluator-page-actions">
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={onOpenExperiments}
            >
              <FlaskConical size={14} />
              {t("evaluators.openExperiments")}
            </Button>
            {canManage ? (
              <Button
                size="sm"
                type="button"
                onClick={openNewEvaluator}
              >
                <CopyPlus size={14} />
                {t("evaluators.new")}
              </Button>
            ) : null}
          </div>
        </div>

        {error === null ? null : (
          <ErrorAlert message={error} />
        )}

        <section className="metrics-strip evaluation-kpis">
          <Metric
            icon={<ListChecks size={16} />}
            label={t("evaluators.metric.versions")}
            value={evaluatorTemplates.length.toLocaleString()}
            detail={t("evaluators.metric.versionsDetail")}
          />
          <Metric
            icon={<FileText size={16} />}
            label={t("evaluators.metric.rules")}
            value={ruleCount.toLocaleString()}
            detail={t("evaluators.metric.rulesDetail")}
          />
          <Metric
            icon={<ShieldCheck size={16} />}
            label={t("evaluators.metric.judges")}
            value={judgeCount.toLocaleString()}
            detail={t("evaluators.metric.judgesDetail")}
          />
        </section>

        <section
          className={`entity-layout evaluator-layout ${
            selectedTemplate === null ? "is-directory" : "is-detail"
          }`}
        >
          <aside className="entity-sidebar">
            <div className="panel-heading">
              <div>
                <strong>{t("evaluators.saved")}</strong>
                <small>{t("evaluators.savedDetail")}</small>
              </div>
            </div>
            {canManage ? (
              <Button
                variant="outline"
                size="sm"
                className="evaluator-create-button"
                type="button"
                onClick={openNewEvaluator}
              >
                <CopyPlus size={13} />
                {t("evaluators.new")}
              </Button>
            ) : null}
            <div className="entity-list">
              {evaluatorTemplates.length === 0 ? (
                <p className="empty-copy">{t("evaluators.empty")}</p>
              ) : (
                evaluatorTemplates.map((template) => (
                  <Button
                    variant="ghost"
                    className={`entity-list-item ${
                      template.evaluatorId === selectedTemplateId
                        ? "active"
                        : ""
                    }`}
                    type="button"
                    key={template.evaluatorId}
                    onClick={() => selectEvaluatorTemplate(template)}
                  >
                    <span>
                      <strong>{template.evaluator.name}</strong>
                      <small>
                        v{template.evaluator.version} ·{" "}
                        {evaluatorKindLabel(template.evaluator.kind)}
                        {" · "}
                        {automations.find(
                          (automation) =>
                            automation.evaluatorId === template.evaluatorId &&
                            automation.enabled,
                        ) === undefined
                          ? t("common.manual")
                          : automations.find(
                                (automation) =>
                                  automation.evaluatorId ===
                                  template.evaluatorId,
                              )?.mode === "realtime"
                            ? t("common.live")
                            : t("common.async")}
                      </small>
                    </span>
                    <FileText size={14} />
                  </Button>
                ))
              )}
            </div>

            {canManage ? (
              <>
              <Sheet
                open={showEvaluatorDialog}
                onOpenChange={setShowEvaluatorDialog}
              >
                <SheetContent
                  side="right"
                  showCloseButton={false}
                  className="evaluator-builder-sheet p-0"
                >
                  <div className="evaluator-builder-shell">
                    <header className="evaluator-builder-header">
                      <div>
                        <span className="eyebrow">{t("evaluators.eyebrow")}</span>
                        <SheetTitle>{t("evaluator.editor.title")}</SheetTitle>
                        <SheetDescription>
                          {t("evaluator.editor.description")}
                        </SheetDescription>
                      </div>
                      <Badge variant="outline">
                        {evaluatorKindLabel(evaluatorKind)}
                      </Badge>
                    </header>

                    <div className="evaluator-builder-body">
                      <div className="evaluator-builder-main">
                        <section className="evaluator-builder-step">
                          <span className="evaluator-step-number">1</span>
                          <div className="evaluator-step-content">
                            <div className="evaluator-step-heading">
                              <strong>{t("evaluator.editor.methodTitle")}</strong>
                              <small>{t("evaluator.editor.methodHelp")}</small>
                            </div>
                            <Field label={t("evaluator.editor.rule")}>
                              <SelectControl
                                value={evaluatorKind}
                                ariaLabel={t("evaluator.editor.rule")}
                                onValueChange={(value) =>
                                  setEvaluatorKind(
                                    value as EvaluatorDefinition["kind"],
                                  )
                                }
                                options={EVALUATOR_OPTIONS.map((option) => ({
                                  value: option.value,
                                  disabled:
                                    option.value === "llm_judge" && !canJudge,
                                  label:
                                    option.value === "llm_judge" && !canJudge
                                      ? t("evaluator.editor.adminOnly")
                                      : evaluatorKindLabel(option.value),
                                }))}
                              />
                            </Field>
                            {evaluatorKind === "llm_judge" ? (
                              <>
                                <Field label={t("evaluator.editor.model")}>
                                  <Input
                                    value={judgeModel}
                                    onChange={(event) =>
                                      setJudgeModel(event.target.value)
                                    }
                                    required
                                  />
                                </Field>
                                <Field label={t("evaluator.editor.rubric")}>
                                  <Textarea
                                    value={judgeRubric}
                                    onChange={(event) =>
                                      setJudgeRubric(event.target.value)
                                    }
                                    minLength={20}
                                    maxLength={8000}
                                    rows={5}
                                    required
                                  />
                                  <small className="field-help">
                                    {t("evaluator.editor.rubricHelp")}
                                  </small>
                                </Field>
                                <label className="judge-consent">
                                  <Checkbox
                                    checked={allowExternalContent}
                                    onCheckedChange={(checked) =>
                                      setAllowExternalContent(checked === true)
                                    }
                                  />
                                  <span>{t("evaluator.editor.consent")}</span>
                                </label>
                                <label className="judge-consent">
                                  <Checkbox
                                    checked={includeTrajectory}
                                    onCheckedChange={(checked) =>
                                      setIncludeTrajectory(checked === true)
                                    }
                                  />
                                  <span>
                                    {t("evaluator.editor.includeTrajectory")}
                                  </span>
                                </label>
                                <small className="field-help">
                                  {t(
                                    "evaluator.editor.includeTrajectoryHelp",
                                  )}
                                </small>
                              </>
                            ) : null}
                            {evaluatorKind === "contains" ||
                            evaluatorKind === "regex" ||
                            evaluatorKind === "max_latency_ms" ||
                            evaluatorKind === "max_cost_micros" ||
                            evaluatorKind === "max_tool_errors" ||
                            evaluatorKind === "max_steps" ||
                            evaluatorKind === "required_tool" ||
                            evaluatorKind === "forbidden_tool" ||
                            evaluatorKind ===
                              "max_duplicate_tool_calls" ? (
                              <Field
                                label={
                                  evaluatorKind === "regex"
                                    ? t("evaluator.editor.pattern")
                                    : evaluatorKind === "contains"
                                      ? t("evaluator.editor.requiredText")
                                      : evaluatorKind === "required_tool" ||
                                          evaluatorKind ===
                                            "forbidden_tool"
                                        ? t("evaluator.editor.toolName")
                                        : evaluatorKind ===
                                            "max_duplicate_tool_calls"
                                          ? t(
                                              "evaluator.editor.maxRepeats",
                                            )
                                          : t("evaluator.editor.threshold")
                                }
                              >
                                <Input
                                  value={configValue}
                                  onChange={(event) =>
                                    setConfigValue(event.target.value)
                                  }
                                  required
                                />
                              </Field>
                            ) : null}
                            {evaluatorKind ===
                            "max_duplicate_tool_calls" ? (
                              <Field
                                label={t(
                                  "evaluator.editor.optionalToolName",
                                )}
                              >
                                <Input
                                  value={duplicateToolName}
                                  onChange={(event) =>
                                    setDuplicateToolName(event.target.value)
                                  }
                                />
                              </Field>
                            ) : null}
                          </div>
                        </section>

                        <section className="evaluator-builder-step">
                          <span className="evaluator-step-number">2</span>
                          <div className="evaluator-step-content">
                            <div className="evaluator-step-heading">
                              <strong>
                                {t("evaluator.editor.mappingTitle")}
                              </strong>
                              <small>{t("evaluator.editor.mappingHelp")}</small>
                            </div>
                            <div className="evaluator-variable-map">
                              <span>
                                <code>{"{{input}}"}</code>
                                <small>
                                  {t("evaluator.editor.inputBinding")}
                                </small>
                              </span>
                              <span aria-hidden="true">→</span>
                              <code>trace.input</code>
                            </div>
                            <div className="evaluator-variable-map">
                              <span>
                                <code>{"{{output}}"}</code>
                                <small>
                                  {t("evaluator.editor.outputBinding")}
                                </small>
                              </span>
                              <span aria-hidden="true">→</span>
                              <code>trace.output</code>
                            </div>
                          </div>
                        </section>

                        <section className="evaluator-builder-step">
                          <span className="evaluator-step-number">3</span>
                          <div className="evaluator-step-content">
                            <div className="evaluator-step-heading">
                              <strong>
                                {t("evaluator.editor.nameStepTitle")}
                              </strong>
                              <small>
                                {t("evaluator.editor.nameStepHelp")}
                              </small>
                            </div>
                            <div className="entity-form-row">
                              <Field label={t("evaluator.editor.name")}>
                                <Input
                                  value={evaluatorName}
                                  onChange={(event) =>
                                    setEvaluatorName(event.target.value)
                                  }
                                  required
                                />
                              </Field>
                              <Field label={t("evaluator.editor.version")}>
                                <Input
                                  type="number"
                                  min={1}
                                  value={evaluatorVersion}
                                  onChange={(event) =>
                                    setEvaluatorVersion(event.target.value)
                                  }
                                  required
                                />
                              </Field>
                            </div>
                          </div>
                        </section>
                      </div>

                      <aside className="evaluator-builder-preview">
                        <div className="evaluator-preview-heading">
                          <div>
                            <strong>
                              {t("evaluator.editor.previewTitle")}
                            </strong>
                            <small>
                              {t("evaluator.editor.previewHelp")}
                            </small>
                          </div>
                          <Badge variant="outline">
                            {t("evaluator.editor.previewStatus")}
                          </Badge>
                        </div>
                        <div className="evaluator-preview-block">
                          <span>{t("evaluator.editor.inputBinding")}</span>
                          <code>trace.input</code>
                        </div>
                        <div className="evaluator-preview-block">
                          <span>{t("evaluator.editor.outputBinding")}</span>
                          <code>trace.output</code>
                        </div>
                        <div className="evaluator-preview-config">
                          <span>{t("evaluator.editor.methodTitle")}</span>
                          <pre>
                            {evaluatorKind === "llm_judge"
                              ? `${judgeModel}\n\n${judgeRubric}`
                              : configValue ||
                                evaluatorKindLabel(evaluatorKind)}
                          </pre>
                        </div>
                      </aside>
                    </div>

                    <footer className="evaluator-builder-footer">
                      <SheetClose asChild>
                        <Button variant="outline" type="button">
                          {t("evaluator.editor.closeAction")}
                        </Button>
                      </SheetClose>
                      {templateNotice === null ? null : (
                        <span>{templateNotice}</span>
                      )}
                      <Button
                        type="button"
                        onClick={() => void saveEvaluatorTemplate()}
                        disabled={
                          savingTemplate ||
                          evaluatorName.trim() === "" ||
                          !Number.isInteger(Number(evaluatorVersion)) ||
                          Number(evaluatorVersion) <= 0
                        }
                      >
                        {savingTemplate
                          ? t("evaluator.editor.saving")
                          : t("evaluator.editor.save")}
                      </Button>
                    </footer>
                  </div>
                </SheetContent>
              </Sheet>
              </>
            ) : (
              <p className="permission-note">
                {t("evaluators.permission")}
              </p>
            )}
          </aside>

          <div className="entity-main">
            {selectedTemplate === null ? null : (
              <Button
                variant="ghost"
                size="sm"
                className="evaluator-back"
                type="button"
                onClick={() => {
                  setSelectedTemplateId("");
                  setEvaluatorTab("overview");
                }}
              >
                <ArrowLeft size={14} />
                {t("evaluators.back")}
              </Button>
            )}
            {selectedTemplate === null ? null : (
            <div className="entity-header">
              <div>
                <p className="eyebrow">{t("evaluators.eyebrow")}</p>
                <h2>{selectedTemplate?.evaluator.name ?? evaluatorName}</h2>
                <p>
                  {selectedTemplate === null
                    ? t("evaluators.newDefinition")
                    : t("evaluators.versionSummary", {
                        version: selectedTemplate.evaluator.version,
                        kind: evaluatorKindLabel(
                          selectedTemplate.evaluator.kind,
                        ),
                      })}
                </p>
              </div>
              {selectedTemplate === null ? null : (
                <Badge
                  variant="outline"
                  className="evaluation-status completed"
                >
                  {t("evaluators.versionSaved")}
                </Badge>
              )}
            </div>
            )}

            {selectedTemplate === null ? null : (
            <div className="evaluation-summary-grid">
              <SummaryValue
                label={t("common.type")}
                value={evaluatorKindLabel(evaluatorKind)}
              />
              <SummaryValue
                label={t("common.version")}
                value={evaluatorVersion}
              />
              <SummaryValue
                label={t("evaluators.usedInExperiments")}
                value={String(selectedTemplateUsage)}
              />
              <SummaryValue
                label={t("common.created")}
                value={
                  selectedTemplate === null
                    ? t("evaluators.notSaved")
                    : new Date(
                        selectedTemplate.createdAt,
                      ).toLocaleDateString(locale)
                }
              />
            </div>
            )}

            {selectedTemplate === null ? (
              <section className="evaluator-directory">
                <div className="evaluator-directory-toolbar">
                  <label className="search-field">
                    <Search size={15} />
                    <Input
                      className="h-full border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
                      type="search"
                      value={evaluatorSearch}
                      onChange={(event) => {
                        setEvaluatorSearch(event.target.value);
                        setSelectedEvaluatorIds(new Set());
                      }}
                      placeholder={t("evaluators.searchPlaceholder")}
                      aria-label={t("evaluators.searchPlaceholder")}
                    />
                  </label>
                  <span>
                    {selectedEvaluatorTemplates.length > 0
                      ? `${t("evaluators.selectedCount", {
                          count: selectedEvaluatorTemplates.length,
                        })} · ${t("evaluators.resultCount", {
                          count: filteredEvaluatorTemplates.length,
                        })}`
                      : t("evaluators.resultCount", {
                          count: filteredEvaluatorTemplates.length,
                        })}
                  </span>
                </div>
                {filteredEvaluatorTemplates.length === 0 ? (
                  <section className="evaluator-empty-state">
                    <ListChecks size={24} />
                    <strong>{t("evaluators.empty")}</strong>
                    <span>{t("evaluators.selectBody")}</span>
                  </section>
                ) : (
                  <>
                  <Table className="console-table evaluator-table">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="evaluator-select-cell">
                          <Checkbox
                            checked={allEvaluatorTemplatesSelected}
                            onCheckedChange={(checked) =>
                              toggleAllEvaluatorTemplates(checked === true)
                            }
                            aria-label={t("evaluators.selectAll")}
                            disabled={filteredEvaluatorTemplates.length === 0}
                          />
                        </TableHead>
                        <TableHead>{t("evaluator.editor.name")}</TableHead>
                        <TableHead>{t("common.type")}</TableHead>
                        <TableHead>{t("evaluators.mode")}</TableHead>
                        <TableHead>{t("common.version")}</TableHead>
                        <TableHead>{t("evaluators.usage")}</TableHead>
                        <TableHead>{t("common.created")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pageEvaluatorTemplates.map((template) => {
                        const automation = automationForEvaluator(
                          template.evaluatorId,
                        );
                        return (
                          <TableRow
                            className={
                              selectedEvaluatorIds.has(template.evaluatorId)
                                ? "selected"
                                : ""
                            }
                            key={template.evaluatorId}
                          >
                            <TableCell className="evaluator-select-cell">
                              <Checkbox
                                checked={selectedEvaluatorIds.has(
                                  template.evaluatorId,
                                )}
                                onCheckedChange={(checked) =>
                                  toggleEvaluatorSelection(
                                    template.evaluatorId,
                                    checked === true,
                                  )
                                }
                                aria-label={t("evaluators.selectOne", {
                                  name: template.evaluator.name,
                                })}
                              />
                            </TableCell>
                            <TableCell>
                              <Button
                                variant="link"
                                className="evaluator-table-name"
                                type="button"
                                onClick={() =>
                                  selectEvaluatorTemplate(template)
                                }
                              >
                                <strong>{template.evaluator.name}</strong>
                              </Button>
                            </TableCell>
                            <TableCell className="text-muted-foreground">
                              {evaluatorKindLabel(template.evaluator.kind)}
                            </TableCell>
                            <TableCell>
                              <span
                                className={`evaluator-mode ${
                                  automation?.enabled ? "enabled" : "manual"
                                }`}
                              >
                                <i />
                                {automation?.enabled
                                  ? automation.mode === "realtime"
                                    ? t("common.live")
                                    : t("common.async")
                                  : t("common.manual")}
                              </span>
                            </TableCell>
                            <TableCell>v{template.evaluator.version}</TableCell>
                            <TableCell>
                              {usageForEvaluator(template)}
                            </TableCell>
                            <TableCell>
                              {new Date(
                                template.createdAt,
                              ).toLocaleDateString(locale)}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                  <TablePagination
                    pageIndex={evaluatorPagination.pageIndex}
                    pageCount={evaluatorPagination.pageCount}
                    pageSize={evaluatorPagination.pageSize}
                    totalItems={filteredEvaluatorTemplates.length}
                    onPageChange={evaluatorPagination.setPageIndex}
                    onPageSizeChange={evaluatorPagination.setPageSize}
                  />
                  </>
                )}
              </section>
            ) : (
              <ToggleGroup
                className="evaluator-tabs"
                type="single"
                size="sm"
                variant="outline"
                value={evaluatorTab}
                aria-label={t("evaluators.sections")}
                onValueChange={(value) => {
                  if (
                    value === "overview" ||
                    value === "configuration" ||
                    value === "test" ||
                    value === "activity"
                  ) {
                    setEvaluatorTab(value);
                  }
                }}
              >
                {[
                  ["overview", t("common.overview"), ListChecks],
                  ["configuration", t("common.configuration"), FileText],
                  ["test", t("common.test"), Play],
                  ["activity", t("common.activity"), Clock3],
                ].map(([value, label, Icon]) => (
                  <ToggleGroupItem
                    key={String(value)}
                    value={String(value)}
                  >
                    {typeof Icon === "function" ? (
                      <Icon size={14} />
                    ) : null}
                    {String(label)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )}

            {selectedTemplate !== null && evaluatorTab === "overview" ? (
              <>
                <div className="evaluator-overview-grid">
                  <article>
                    <span>{t("evaluator.overview.automation")}</span>
                    <strong>
                      {currentAutomation === null
                        ? t("evaluator.overview.manualOnly")
                        : currentAutomation.enabled
                          ? t("evaluator.overview.active", {
                              mode:
                                currentAutomation.mode === "realtime"
                                  ? t("common.live")
                                  : t("common.async"),
                            })
                          : t("evaluator.overview.disabled")}
                    </strong>
                    <small>
                      {currentAutomation === null
                        ? t("evaluator.overview.experimentOnly")
                        : t("evaluator.overview.target", {
                            target:
                              currentAutomation.targetType === "span"
                                ? "Span"
                                : "Trace",
                            rate: Math.round(
                              currentAutomation.sampleRate * 100,
                            ),
                          })}
                    </small>
                  </article>
                  <article>
                    <span>{t("evaluator.overview.executions")}</span>
                    <strong>
                      {t("evaluator.overview.completed", {
                        count: currentAutomation?.stats.completed ?? 0,
                      })}
                    </strong>
                    <small>
                      {t("evaluator.overview.pendingFailed", {
                        pending: currentAutomation?.stats.pending ?? 0,
                        failed: currentAutomation?.stats.failed ?? 0,
                      })}
                    </small>
                  </article>
                  <article>
                    <span>{t("evaluator.overview.deepReviews")}</span>
                    <strong>
                      {currentAutomation?.stats.deepReviews ?? 0}
                    </strong>
                    <small>
                      {t(
                        deepReviewRules.length === 1
                          ? "evaluator.overview.triggers"
                          : "evaluator.overview.triggers_plural",
                        { count: deepReviewRules.length },
                      )}
                    </small>
                  </article>
                  <article>
                    <span>{t("evaluator.overview.experiments")}</span>
                    <strong>{selectedTemplateUsage}</strong>
                    <small>{t("evaluator.overview.versionsUsing")}</small>
                  </article>
                </div>
                <section className="evaluator-calibration">
                  <div className="panel-heading">
                    <div>
                      <strong>{t("evaluator.calibration.title")}</strong>
                      <small>{t("evaluator.calibration.help")}</small>
                    </div>
                    {calibration?.agreementRate === null ||
                    calibration?.agreementRate === undefined ? null : (
                      <Badge variant="outline">
                        {t("evaluator.calibration.agreement", {
                          rate: Math.round(calibration.agreementRate * 100),
                        })}
                      </Badge>
                    )}
                  </div>
                  {calibrationLoading ? (
                    <p className="empty-copy">
                      {t("evaluator.calibration.loading")}
                    </p>
                  ) : calibrationError !== null ? (
                    <ErrorAlert message={calibrationError} />
                  ) : calibration === null ||
                    calibration.totalJudged === 0 ? (
                    <p className="empty-copy">
                      {t("evaluator.calibration.empty")}
                    </p>
                  ) : (
                    <>
                      <div className="evaluator-calibration-matrix">
                        <span>
                          <small>
                            {t("evaluator.calibration.humanJudgePass")}
                          </small>
                          <strong>
                            {calibration.confusionMatrix.humanPassJudgePass}
                          </strong>
                        </span>
                        <span>
                          <small>
                            {t("evaluator.calibration.humanPassJudgeFail")}
                          </small>
                          <strong>
                            {calibration.confusionMatrix.humanPassJudgeFail}
                          </strong>
                        </span>
                        <span>
                          <small>
                            {t("evaluator.calibration.humanFailJudgePass")}
                          </small>
                          <strong>
                            {calibration.confusionMatrix.humanFailJudgePass}
                          </strong>
                        </span>
                        <span>
                          <small>
                            {t("evaluator.calibration.humanFailJudgeFail")}
                          </small>
                          <strong>
                            {calibration.confusionMatrix.humanFailJudgeFail}
                          </strong>
                        </span>
                      </div>
                      <div className="evaluator-calibration-samples">
                        <strong>
                          {t("evaluator.calibration.disagreements", {
                            count: calibration.disagreementSamples.length,
                          })}
                        </strong>
                        {calibration.disagreementSamples.length === 0 ? (
                          <p className="empty-copy">
                            {t("evaluator.calibration.noDisagreements")}
                          </p>
                        ) : (
                          calibration.disagreementSamples.map((sample) => (
                            <article key={sample.traceId}>
                              <div>
                                <strong>{sample.runName}</strong>
                                <small>
                                  {t("evaluator.calibration.scores", {
                                    human: sample.humanScore.toFixed(2),
                                    judge: sample.judgeScore.toFixed(2),
                                  })}
                                </small>
                              </div>
                              <p>
                                {sample.humanComment ?? sample.judgeReason ?? "—"}
                              </p>
                              <Button
                                variant="outline"
                                size="sm"
                                type="button"
                                onClick={() => onOpenTrace(sample.traceId)}
                              >
                                {t("evaluator.calibration.openTrace")}
                              </Button>
                            </article>
                          ))
                        )}
                      </div>
                    </>
                  )}
                </section>
                <div className="evaluator-quick-actions">
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    onClick={() => setEvaluatorTab("configuration")}
                  >
                    {t("evaluator.overview.configure")}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    onClick={() => setEvaluatorTab("test")}
                  >
                    {t("evaluator.overview.test")}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    onClick={onOpenExperiments}
                  >
                    {t("evaluators.openExperiments")}
                  </Button>
                </div>
              </>
            ) : null}

            {selectedTemplate !== null &&
            evaluatorTab === "configuration" ? (
              <div className="evaluator-tab-panel">
            <section className="entity-table evaluator-automation">
              <div className="panel-heading">
                <div>
                  <strong>{t("evaluatorConfig.onlineTitle")}</strong>
                  <small>
                    {selectedTemplate === null
                      ? t("evaluatorConfig.selectFirst")
                      : !automationSupported
                        ? selectedTemplate.evaluator.kind === "exact"
                          ? t("evaluatorConfig.exactOnly")
                          : t("evaluatorConfig.llmAdmin")
                      : currentAutomation?.mode === "realtime"
                        ? t("evaluatorConfig.realtimeHelp")
                        : t("evaluatorConfig.asyncHelp")}
                  </small>
                </div>
                {currentAutomation === null ? null : (
                  <Badge
                    variant="outline"
                    className={`evaluation-status ${
                      currentAutomation.enabled ? "completed" : "cancelled"
                    }`}
                  >
                    {currentAutomation.enabled
                      ? t("evaluatorConfig.active")
                      : t("evaluatorConfig.disabled")}
                  </Badge>
                )}
              </div>
              {selectedTemplate === null ? (
                <p className="empty-copy">
                  {t("evaluatorConfig.saveFirst")}
                </p>
              ) : canManage ? (
                <div className="evaluation-builder">
                  {!automationSupported ? (
                    <p className="evaluator-automation-meta">
                      {t("evaluatorConfig.unsupported")}
                    </p>
                  ) : null}
                  <div className="entity-form-row">
                    <Field label={t("evaluatorConfig.target")}>
                      <SelectControl
                        value={automationTargetType}
                        ariaLabel={t("evaluatorConfig.target")}
                        onValueChange={(value) =>
                          setAutomationTargetType(value as "trace" | "span")
                        }
                        options={[
                          {
                            value: "trace",
                            label: t("evaluatorConfig.finalOutput"),
                          },
                          {
                            value: "span",
                            label: t("evaluatorConfig.spanTarget"),
                          },
                        ]}
                      />
                    </Field>
                    <Field label={t("evaluatorConfig.spanType")}>
                      <SelectControl
                        value={automationSpanType}
                        ariaLabel={t("evaluatorConfig.spanType")}
                        disabled={automationTargetType !== "span"}
                        onValueChange={setAutomationSpanType}
                        options={[
                          {
                            value: "",
                            label: t("evaluatorConfig.anySpanType"),
                          },
                          { value: "llm.call", label: t("evaluatorConfig.llmCall") },
                          { value: "tool.call", label: t("evaluatorConfig.toolCall") },
                          {
                            value: "retrieval",
                            label: t("evaluatorConfig.retrieval"),
                          },
                          {
                            value: "agent.run",
                            label: t("evaluatorConfig.agentRun"),
                          },
                          {
                            value: "sub_agent",
                            label: t("evaluatorConfig.subAgent"),
                          },
                          {
                            value: "agent.step",
                            label: t("evaluatorConfig.agentStep"),
                          },
                          { value: "custom", label: t("evaluatorConfig.custom") },
                        ]}
                      />
                    </Field>
                  </div>
                  {automationTargetType === "span" ? (
                    <div className="entity-form-row">
                      <Field label={t("evaluatorConfig.spanName")}>
                        <Input
                          value={automationSpanName}
                          onChange={(event) =>
                            setAutomationSpanName(event.target.value)
                          }
                          placeholder={t("evaluatorConfig.anySpanName")}
                        />
                      </Field>
                      <Field label={t("evaluatorConfig.spanStatus")}>
                        <SelectControl
                          value={automationSpanStatus}
                          ariaLabel={t("evaluatorConfig.spanStatus")}
                          onValueChange={setAutomationSpanStatus}
                          options={[
                            {
                              value: "all",
                              label: t("evaluatorConfig.anyStatus"),
                            },
                            { value: "OK", label: "OK" },
                            {
                              value: "ERROR",
                              label: t("evaluatorConfig.error"),
                            },
                            {
                              value: "UNSET",
                              label: t("evaluatorConfig.unset"),
                            },
                          ]}
                        />
                      </Field>
                    </div>
                  ) : null}
                  <div className="entity-form-row">
                    <Field label={t("common.application")}>
                      <Input
                        value={automationAppName}
                        onChange={(event) =>
                          setAutomationAppName(event.target.value)
                        }
                        placeholder={t("evaluatorConfig.anyApplication")}
                      />
                    </Field>
                    <Field label={t("common.environment")}>
                      <SelectControl
                        value={automationEnvironment}
                        ariaLabel={t("common.environment")}
                        onValueChange={setAutomationEnvironment}
                        options={[
                          {
                            value: "all",
                            label: t("common.allEnvironments"),
                          },
                          { value: "prod", label: t("common.production") },
                          { value: "staging", label: t("common.staging") },
                          { value: "dev", label: t("common.development") },
                          { value: "test", label: t("common.test") },
                        ]}
                      />
                    </Field>
                  </div>
                  <div className="entity-form-row">
                    <Field label={t("common.prompt")}>
                      <Input
                        value={automationPromptVersion}
                        onChange={(event) =>
                          setAutomationPromptVersion(event.target.value)
                        }
                        placeholder={t("evaluatorConfig.anyPrompt")}
                      />
                    </Field>
                    <Field label={t("traces.status")}>
                      <SelectControl
                        value={automationRunStatus}
                        ariaLabel={t("traces.status")}
                        onValueChange={setAutomationRunStatus}
                        options={[
                          {
                            value: "all",
                            label: t("evaluatorConfig.anyStatus"),
                          },
                          {
                            value: "success",
                            label: t("traceStatus.success"),
                          },
                          {
                            value: "failed",
                            label: t("traceStatus.failed"),
                          },
                          {
                            value: "partial",
                            label: t("traceStatus.partial"),
                          },
                          {
                            value: "cancelled",
                            label: t("traceStatus.cancelled"),
                          },
                          {
                            value: "timeout",
                            label: t("traceStatus.timeout"),
                          },
                        ]}
                      />
                    </Field>
                  </div>
                  <div className="entity-form-row">
                    <Field label={t("evaluatorConfig.serviceVersion")}>
                      <Input
                        value={automationServiceVersion}
                        onChange={(event) =>
                          setAutomationServiceVersion(event.target.value)
                        }
                        placeholder={t("evaluatorConfig.anyService")}
                      />
                    </Field>
                    <Field label={t("evaluatorConfig.sampleRate")}>
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        value={automationSampleRate}
                        onChange={(event) =>
                          setAutomationSampleRate(event.target.value)
                        }
                      />
                    </Field>
                  </div>
                  <div className="evaluator-template-actions">
                    <Button
                      size="sm"
                      type="button"
                      onClick={() => void saveAutomation()}
                      disabled={automationSaving || !automationSupported}
                    >
                      {automationSaving
                        ? t("evaluatorConfig.saving")
                        : currentAutomation === null
                          ? t("evaluatorConfig.enableOnline")
                          : t("evaluatorConfig.saveAutomation")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      onClick={() => void previewAutomation()}
                      disabled={
                        automationPreviewLoading || !automationSupported
                      }
                    >
                      {automationPreviewLoading
                        ? t("evaluatorConfig.checking")
                        : t("evaluatorConfig.previewVolume")}
                    </Button>
                    {currentAutomation === null ? null : (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          type="button"
                          onClick={() => void toggleAutomation()}
                          disabled={automationSaving}
                        >
                          {currentAutomation.enabled
                            ? t("evaluatorConfig.disable")
                            : t("evaluatorConfig.enable")}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          type="button"
                          onClick={() => void runBackfill()}
                          disabled={automationBackfilling}
                        >
                          {automationBackfilling
                            ? t("evaluatorConfig.queueing")
                            : t("evaluatorConfig.runBackfill")}
                        </Button>
                      </>
                    )}
                  </div>
                  {automationPreview === null ? null : (
                    <div className="automation-preview">
                      <span>
                        {t("evaluatorConfig.matched")}{" "}
                        <strong>{automationPreview.matched}</strong>
                      </span>
                      <span>
                        {t("evaluatorConfig.eligible")}{" "}
                        <strong>{automationPreview.eligible}</strong>
                      </span>
                      <span>
                        {t("evaluatorConfig.sampled")}{" "}
                        <strong>{automationPreview.sampled}</strong>
                      </span>
                      <span>
                        {t("evaluatorConfig.estimatedCost")}{" "}
                        <strong>
                          {automationPreview.estimatedJudgeCostMicros === null
                            ? "—"
                            : formatCost(
                                automationPreview.estimatedJudgeCostMicros,
                              )}
                        </strong>
                      </span>
                    </div>
                  )}
                  {currentAutomation === null ? null : (
                    <>
                      <div className="automation-stats">
                        <span>
                          {t("evaluatorConfig.pending")}{" "}
                          {currentAutomation.stats.pending}
                        </span>
                        <span>
                          {t("evaluatorConfig.running")}{" "}
                          {currentAutomation.stats.running}
                        </span>
                        <span>
                          {t("evaluatorConfig.completed")}{" "}
                          {currentAutomation.stats.completed}
                        </span>
                        <span>
                          {t("evaluatorConfig.unscorable")}{" "}
                          {currentAutomation.stats.unscorable}
                        </span>
                        <span>
                          {t("evaluatorConfig.failed")}{" "}
                          {currentAutomation.stats.failed}
                        </span>
                        <span>
                          {t("evaluatorConfig.deepReviews")}{" "}
                          {currentAutomation.stats.deepReviews}
                        </span>
                      </div>
                      <small className="evaluator-automation-meta">
                        {t("evaluatorConfig.lastScan")}{" "}
                        {new Date(
                          currentAutomation.lastScanAt,
                        ).toLocaleString(locale)}{" "}
                        · {currentAutomation.mode} ·{" "}
                        {currentAutomation.targetType}
                      </small>
                    </>
                  )}
                  {automationNotice === null ? null : (
                    <small className="evaluator-automation-notice">
                      {automationNotice}
                    </small>
                  )}
                </div>
              ) : (
                <p className="permission-note">
                  {t("evaluatorConfig.onlinePermission")}
                </p>
              )}
            </section>

            {currentAutomation?.mode === "realtime" && canManage ? (
              <section className="entity-table evaluator-deep-review">
                <div className="panel-heading">
                  <div>
                    <strong>{t("evaluatorConfig.deepTitle")}</strong>
                    <small>{t("evaluatorConfig.deepHelp")}</small>
                  </div>
                </div>
                <div className="evaluation-builder">
                  <div className="entity-form-row">
                    <Field label={t("evaluatorConfig.deepEvaluator")}>
                      <SelectControl
                        value={selectedDeepEvaluatorId}
                        ariaLabel={t("evaluatorConfig.deepEvaluator")}
                        onValueChange={setSelectedDeepEvaluatorId}
                        disabled={deepReviewEvaluatorOptions.length === 0}
                        options={
                          deepReviewEvaluatorOptions.length === 0
                            ? [
                                {
                                  value: "",
                                  label: t("evaluatorConfig.noCompatible"),
                                },
                              ]
                            : deepReviewEvaluatorOptions.map((template) => ({
                                value: template.evaluatorId,
                                label: `${template.evaluator.name} v${template.evaluator.version} · ${template.evaluator.kind}`,
                              }))
                        }
                      />
                    </Field>
                    <Field label={t("evaluatorConfig.trigger")}>
                      <SelectControl
                        value={deepTriggerOn}
                        ariaLabel={t("evaluatorConfig.trigger")}
                        onValueChange={(value) =>
                          setDeepTriggerOn(value as "failed" | "unscorable")
                        }
                        options={[
                          {
                            value: "failed",
                            label: t("evaluatorConfig.liveFailed"),
                          },
                          {
                            value: "unscorable",
                            label: t("evaluatorConfig.liveUnscorable"),
                          },
                        ]}
                      />
                    </Field>
                  </div>
                  <div className="entity-form-row">
                    <Field label={t("evaluatorConfig.sampleRate")}>
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        value={deepSampleRate}
                        onChange={(event) =>
                          setDeepSampleRate(event.target.value)
                        }
                      />
                    </Field>
                    <div className="evaluator-action-row">
                      <Button
                        size="sm"
                        type="button"
                        onClick={() => void addDeepReviewRule()}
                        disabled={
                          deepReviewSaving ||
                          selectedDeepEvaluatorId === ""
                        }
                      >
                        {deepReviewSaving
                          ? t("evaluatorConfig.saving")
                          : t("evaluatorConfig.addDeep")}
                      </Button>
                    </div>
                  </div>
                  {deepReviewRules.length > 0 ? (
                    <div className="deep-review-rules">
                      {deepReviewRules.map((rule) => (
                        <article key={rule.ruleId}>
                          <div>
                            <strong>
                              {rule.evaluatorName} v{rule.evaluatorVersion}
                            </strong>
                            <small>
                              {rule.triggerOn} ·{" "}
                              {Math.round(rule.sampleRate * 100)}%
                            </small>
                          </div>
                          <Button
                            variant="outline"
                            size="sm"
                            className="case-action"
                            type="button"
                            onClick={() =>
                              void removeDeepReviewRule(rule.ruleId)
                            }
                            disabled={deepReviewSaving}
                          >
                            {t("evaluatorConfig.remove")}
                          </Button>
                        </article>
                      ))}
                    </div>
                  ) : null}
                  {deepReviewError === null ? null : (
                    <small className="evaluator-automation-notice error">
                      {deepReviewError}
                    </small>
                  )}
                </div>
              </section>
            ) : null}
              </div>
            ) : null}

            {selectedTemplate !== null && evaluatorTab === "test" ? (
              <div className="evaluator-tab-panel">
            <section className="entity-table">
              <div className="panel-heading">
                <div>
                  <strong>{t("evaluatorConfig.testTitle")}</strong>
                  <small>
                    Match a dataset case to a sealed candidate trace before
                    starting an experiment
                  </small>
                </div>
              </div>
              <div className="evaluation-builder">
                <div className="entity-form-row">
                  <Field label={t("evaluatorConfig.dataset")}>
                    <SelectControl
                      value={datasetId}
                      ariaLabel={t("evaluatorConfig.dataset")}
                      onValueChange={setDatasetId}
                      options={[
                        {
                          value: "",
                          label: t("evaluatorConfig.selectDataset"),
                        },
                        ...datasets.map((dataset) => ({
                          value: dataset.datasetId,
                          label: dataset.name,
                        })),
                      ]}
                    />
                  </Field>
                  <Field label={t("evaluatorConfig.revision")}>
                    <SelectControl
                      value={revisionId}
                      ariaLabel={t("evaluatorConfig.revision")}
                      onValueChange={setRevisionId}
                      options={(datasetDetail?.revisions ?? []).map(
                        (revision) => ({
                          value: revision.revisionId,
                          label: t("datasets.revisionSummary", {
                            revision: revision.revision,
                            count: revision.itemCount,
                          }),
                        }),
                      )}
                    />
                  </Field>
                </div>
                <div className="entity-form-row">
                  <Field label={t("common.application")}>
                    <Input
                      value={appName}
                      onChange={(event) => setAppName(event.target.value)}
                      placeholder={t("evaluatorConfig.anyApplication")}
                    />
                  </Field>
                  <Field label={t("common.prompt")}>
                    <Input
                      value={promptVersion}
                      onChange={(event) =>
                        setPromptVersion(event.target.value)
                      }
                      placeholder={t("evaluatorConfig.anyPrompt")}
                    />
                  </Field>
                </div>
                <div className="entity-form-row">
                  <Field label={t("common.environment")}>
                    <SelectControl
                      value={environment}
                      ariaLabel={t("common.environment")}
                      onValueChange={setEnvironment}
                      options={[
                        {
                          value: "all",
                          label: t("common.allEnvironments"),
                        },
                        { value: "test", label: t("common.test") },
                        { value: "dev", label: t("common.development") },
                        { value: "staging", label: t("common.staging") },
                        { value: "prod", label: t("common.production") },
                      ]}
                    />
                  </Field>
                  <Field label={t("evaluatorConfig.timeWindow")}>
                    <SelectControl
                      value={timeRange}
                      ariaLabel={t("evaluatorConfig.timeWindow")}
                      onValueChange={setTimeRange}
                      options={[
                        { value: "24", label: t("dashboard.last24") },
                        { value: "168", label: t("dashboard.last7") },
                        { value: "720", label: t("dashboard.last30") },
                      ]}
                    />
                  </Field>
                </div>
                <CandidatePreflight
                  context="evaluator"
                  preflight={preflight}
                  loading={preflightLoading}
                  error={preflightError}
                  selections={candidateSelections}
                  onSelect={(caseId, traceId) =>
                    setCandidateSelections((current) => ({
                      ...current,
                      [caseId]: traceId,
                    }))
                  }
                />
                <EvaluatorTrialPanel
                  cases={trialCases}
                  caseId={trialCaseId}
                  onCase={setTrialCaseId}
                  result={trialResult}
                  loading={trialLoading}
                  error={trialError}
                  available={trialAvailable}
                  onRun={() => void runTrial()}
                  judgeSelected={evaluatorKind === "llm_judge"}
                />
              </div>
            </section>
              </div>
            ) : null}

            {selectedTemplate !== null && evaluatorTab === "activity" ? (
              <div className="evaluator-tab-panel">
                <section className="entity-table">
                  <div className="panel-heading">
                    <div>
                      <strong>{t("evaluatorConfig.recent")}</strong>
                      <small>
                        {t("evaluatorConfig.recentHelp")}
                      </small>
                    </div>
                  </div>
                  {executions.length === 0 ? (
                    <p className="empty-copy">
                      {t("evaluatorConfig.noOnline")}
                    </p>
                  ) : (
                    <div className="execution-history-list">
                      {executions.map((execution) => (
                        <article key={execution.executionId}>
                          <div>
                            <strong>
                              {execution.spanId === null
                                ? t("evaluatorConfig.runOutput")
                                : execution.spanId}
                            </strong>
                            <small>
                              {execution.trigger} ·{" "}
                              {new Date(
                                execution.createdAt,
                              ).toLocaleString(locale)}
                            </small>
                          </div>
                          <code>{execution.status}</code>
                          <span>
                            {execution.score === null
                              ? "—"
                              : execution.score.toFixed(2)}
                          </span>
                          <small>
                            {execution.reason ??
                              execution.error ??
                              t("evaluatorConfig.noResult")}
                          </small>
                          {execution.status === "failed" ||
                          execution.status === "unscorable" ? (
                            <Button
                              variant="outline"
                              size="sm"
                              type="button"
                              onClick={() =>
                                void retryExecution(execution.executionId)
                              }
                              disabled={
                                executionRetryingId === execution.executionId
                              }
                            >
                              {t("evaluatorConfig.retry")}
                            </Button>
                          ) : null}
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            ) : null}
          </div>
        </section>

        <Dialog
          open={showEvaluatorGallery}
          onOpenChange={setShowEvaluatorGallery}
        >
          <DialogContent
            showCloseButton={false}
            className="evaluator-gallery-dialog p-0"
          >
            <div className="evaluator-gallery-shell">
              <header className="evaluator-gallery-header">
                <div>
                  <DialogTitle>{t("evaluator.picker.title")}</DialogTitle>
                  <DialogDescription>
                    {t("evaluator.picker.description")}
                  </DialogDescription>
                </div>
                <DialogClose asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    type="button"
                    aria-label={t("evaluator.editor.close")}
                  >
                    <X size={14} />
                  </Button>
                </DialogClose>
              </header>
              <div className="evaluator-gallery-search">
                <Search size={15} />
                <Input
                  value={evaluatorGallerySearch}
                  onChange={(event) =>
                    setEvaluatorGallerySearch(event.target.value)
                  }
                  placeholder={t("evaluator.picker.search")}
                  aria-label={t("evaluator.picker.search")}
                  className="border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
                />
              </div>
              <div className="evaluator-gallery-body">
                <section className="evaluator-gallery-section">
                  <div className="evaluator-gallery-section-heading">
                    <strong>{t("evaluator.picker.scratch")}</strong>
                    <small>{t("evaluator.picker.scratchHelp")}</small>
                  </div>
                  <div className="evaluator-gallery-grid">
                    {galleryEvaluatorOptions.map((option) => {
                      const disabled =
                        option.value === "llm_judge" && !canJudge;
                      return (
                        <Button
                          variant="outline"
                          className="evaluator-gallery-option"
                          type="button"
                          key={option.value}
                          disabled={disabled}
                          onClick={() => startBlankEvaluator(option.value)}
                        >
                          <span className="evaluator-gallery-option-icon">
                            <FileText size={16} />
                          </span>
                          <span>
                            <strong>
                              {disabled
                                ? t("evaluator.editor.adminOnly")
                                : evaluatorKindLabel(option.value)}
                            </strong>
                            <small>
                              {t("evaluator.editor.methodHelp")}
                            </small>
                          </span>
                        </Button>
                      );
                    })}
                  </div>
                </section>

                <section className="evaluator-gallery-section">
                  <div className="evaluator-gallery-section-heading">
                    <strong>{t("evaluator.picker.templates")}</strong>
                    <small>{t("evaluator.picker.templatesHelp")}</small>
                  </div>
                  {galleryEvaluatorTemplates.length === 0 ? (
                    <p className="evaluator-gallery-empty">
                      {t("evaluator.picker.empty")}
                    </p>
                  ) : (
                    <div className="evaluator-gallery-grid">
                      {galleryEvaluatorTemplates.map((template) => (
                        <Button
                          variant="outline"
                          className="evaluator-gallery-option"
                          type="button"
                          key={template.evaluatorId}
                          onClick={() =>
                            startFromEvaluatorTemplate(template)
                          }
                        >
                          <span className="evaluator-gallery-option-icon">
                            <ListChecks size={16} />
                          </span>
                          <span>
                            <strong>{template.evaluator.name}</strong>
                            <small>
                              v{template.evaluator.version} ·{" "}
                              {evaluatorKindLabel(template.evaluator.kind)}
                            </small>
                          </span>
                        </Button>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-actions-only">
        <div className="evaluation-header-actions">
          <Button
            variant="outline"
            size="sm"
            type="button"
            onClick={onOpenEvaluators}
          >
            <ListChecks size={14} />
            {t("experiments.manageEvaluators")}
          </Button>
          {canManage ? (
            <Button
              size="sm"
              type="button"
              onClick={openExperimentWizard}
            >
              <Play size={14} />
              {t("experiments.new")}
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            type="button"
            onClick={() => {
              void loadEvaluations();
              void fetchExperiments().then(setExperiments);
            }}
            disabled={loading}
          >
            <RefreshCw size={14} />
            {loading
              ? t("dashboard.refreshing")
              : t("common.refresh")}
          </Button>
        </div>
      </div>

      {error === null ? null : (
        <ErrorAlert message={error} />
      )}

      <section className="entity-layout experiment-layout">
        <aside className="entity-sidebar">
          <div className="panel-heading">
            <div>
              <strong>{t("experiments.listTitle")}</strong>
              <small>{t("experiments.listHelp")}</small>
            </div>
          </div>
          <div className="entity-list">
            {evaluations.length === 0 ? (
              <p className="empty-copy">{t("experiments.none")}</p>
            ) : (
              evaluations.map((evaluation) => (
                <Button
                  variant="ghost"
                  className={`entity-list-item ${
                    evaluation.evaluationId === selectedId ? "active" : ""
                  }`}
                  type="button"
                  key={evaluation.evaluationId}
                  onClick={() => setSelectedId(evaluation.evaluationId)}
                >
                  <span>
                    <strong>{evaluation.evaluatorName}</strong>
                    <small>
                      {evaluation.datasetName} · {evaluation.passedCases}/
                      {evaluation.scoredCases} passed ·{" "}
                      {evaluationVersionLabel(evaluation)}
                    </small>
                  </span>
                  <StatusBadge status={evaluation.status} />
                </Button>
              ))
            )}
          </div>

          {canManage ? (
            <>
              <Button
                variant="outline"
                size="sm"
                className="evaluator-create-button"
                type="button"
                onClick={openExperimentWizard}
              >
                <Play size={13} />
                {t("experiments.new")}
              </Button>
              <Sheet
                open={showExperimentDialog}
                onOpenChange={setShowExperimentDialog}
              >
                <SheetContent
                  side="right"
                  showCloseButton={false}
                  className="experiment-builder-sheet overflow-hidden p-0"
                >
                <form
                  className="experiment-wizard-form"
                  ref={formRef}
                  onSubmit={submit}
                >
                <header className="experiment-wizard-header">
                  <div>
                    <SheetTitle>{t("experiments.start")}</SheetTitle>
                    <SheetDescription>
                      {t("experiments.startHelp")}
                    </SheetDescription>
                  </div>
                  <SheetClose asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      type="button"
                      aria-label={t("experiments.closeEditor")}
                    >
                      <X size={14} />
                    </Button>
                  </SheetClose>
                </header>
              <nav
                className="experiment-wizard-steps"
                aria-label={t("experiments.start")}
              >
                {[
                  t("experiments.datasetRevision"),
                  t("experiments.evaluator"),
                  t("experiments.candidateTraces"),
                  t("experiments.reviewStep"),
                ].map((label, index) => (
                  <button
                    type="button"
                    className={index === experimentStep ? "active" : ""}
                    disabled={index > experimentStep}
                    onClick={() => setExperimentStep(index)}
                    key={label}
                  >
                    <span>{index + 1}</span>
                    {label}
                  </button>
                ))}
              </nav>
              <div className="experiment-wizard-body">
              {experimentStep === 0 ? (
              <section className="experiment-wizard-step">
              <WorkbenchStep
                number="1"
                title={t("experiments.datasetRevision")}
                detail={t("experiments.datasetHelp")}
              />
              <Field label={t("evaluatorConfig.dataset")}>
                <SelectControl
                  value={datasetId}
                  ariaLabel={t("evaluatorConfig.dataset")}
                  onValueChange={setDatasetId}
                  required
                  options={[
                    {
                      value: "",
                      label: t("evaluatorConfig.selectDataset"),
                    },
                    ...datasets.map((dataset) => ({
                      value: dataset.datasetId,
                      label: dataset.name,
                    })),
                  ]}
                />
              </Field>
              <Field label={t("evaluatorConfig.revision")}>
                <SelectControl
                  value={revisionId}
                  ariaLabel={t("evaluatorConfig.revision")}
                  onValueChange={setRevisionId}
                  required
                  options={(datasetDetail?.revisions ?? []).map(
                    (revision) => ({
                      value: revision.revisionId,
                      label: t("datasets.revisionSummary", {
                        revision: revision.revision,
                        count: revision.itemCount,
                      }),
                    }),
                  )}
                />
              </Field>
              </section>
              ) : null}
              {experimentStep === 1 ? (
              <section className="experiment-wizard-step">
              <WorkbenchStep
                number="2"
                title={t("experiments.evaluator")}
                detail={t("experiments.evaluatorHelp")}
              />
              <Field label={t("experiments.savedEvaluator")}>
                <SelectControl
                  value={selectedTemplateId}
                  ariaLabel={t("experiments.savedEvaluator")}
                  onValueChange={(evaluatorId) => {
                    const template = evaluatorTemplates.find(
                      (candidate) =>
                        candidate.evaluatorId === evaluatorId,
                    );
                    if (template !== undefined) {
                      selectEvaluatorTemplate(template);
                      setExperimentEvaluatorIds(
                        new Set([template.evaluatorId]),
                      );
                    } else {
                      setSelectedTemplateId("");
                      setExperimentEvaluatorIds(new Set());
                      setTemplateNotice(null);
                    }
                  }}
                  options={[
                    {
                      value: "",
                      label: t("experiments.selectEvaluator"),
                    },
                    ...evaluatorTemplates.map((template) => ({
                      value: template.evaluatorId,
                      disabled:
                        template.evaluator.kind === "llm_judge" && !canJudge,
                      label: `${template.evaluator.name} v${template.evaluator.version} · ${evaluatorKindLabel(template.evaluator.kind)}${
                        template.evaluator.kind === "llm_judge" && !canJudge
                          ? ` (${t("evaluator.editor.adminOnly")})`
                          : ""
                      }`,
                    })),
                  ]}
                />
              </Field>
              <div className="evaluator-selection-summary">
                <div>
                  <strong>
                    {selectedExperimentTemplates.length} evaluator
                    {selectedExperimentTemplates.length === 1 ? "" : "s"} selected
                  </strong>
                  <small>
                    Each evaluator runs over the same dataset revision and
                    candidate traces.
                  </small>
                </div>
              </div>
              <div className="judge-consent-list">
                {evaluatorTemplates.map((template) => {
                  const disabled =
                    template.evaluator.kind === "llm_judge" && !canJudge;
                  return (
                    <label className="judge-consent" key={template.evaluatorId}>
                      <Checkbox
                        checked={experimentEvaluatorIds.has(
                          template.evaluatorId,
                        )}
                        disabled={disabled}
                        onCheckedChange={(checked) =>
                          setExperimentEvaluatorIds((current) => {
                            const next = new Set(current);
                            if (checked === true) {
                              next.add(template.evaluatorId);
                            } else {
                              next.delete(template.evaluatorId);
                            }
                            return next;
                          })
                        }
                      />
                      <span>
                        {template.evaluator.name} v
                        {template.evaluator.version} ·{" "}
                        {evaluatorKindLabel(template.evaluator.kind)}
                      </span>
                    </label>
                  );
                })}
              </div>
              <div className="entity-form-row">
                <Field label="Prompt snapshot name">
                  <Input
                    value={experimentPromptName}
                    onChange={(event) =>
                      setExperimentPromptName(event.target.value)
                    }
                    placeholder="support-system-prompt"
                  />
                </Field>
              </div>
              <Field label="Prompt snapshot content">
                <Textarea
                  value={experimentPromptContent}
                  onChange={(event) =>
                    setExperimentPromptContent(event.target.value)
                  }
                  placeholder="Optional. The content is stored immutably and hashed into the experiment version."
                />
              </Field>
              {selectedTemplate === null ? (
                <div className="evaluator-selection-empty">
                  <span>{t("experiments.createEvaluatorFirst")}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    onClick={onOpenEvaluators}
                  >
                    {t("experiments.openEvaluators")}
                  </Button>
                </div>
              ) : (
                <div className="evaluator-selection-summary">
                  <div>
                    <strong>
                      {selectedTemplate.evaluator.name} v
                      {selectedTemplate.evaluator.version}
                    </strong>
                    <small>
                      {evaluatorKindLabel(
                        selectedTemplate.evaluator.kind,
                      )}
                    </small>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="case-action"
                    type="button"
                    onClick={onOpenEvaluators}
                  >
                    {t("prompts.manage")}
                  </Button>
                </div>
              )}
              {evaluatorKind === "llm_judge" ? (
                <label className="judge-consent">
                  <Checkbox
                    checked={allowExternalContent}
                    onCheckedChange={(checked) =>
                      setAllowExternalContent(checked === true)
                    }
                  />
                  <span>
                    {t("evaluator.editor.consent")}
                  </span>
                </label>
              ) : null}
              </section>
              ) : null}
              {experimentStep === 2 ? (
              <section className="experiment-wizard-step">
              <WorkbenchStep
                number="3"
                title={t("experiments.candidateTraces")}
                detail={t("experiments.candidateHelp")}
              />
              <div className="entity-form-row">
                <Field label={t("common.application")}>
                  <Input
                    value={appName}
                    onChange={(event) => setAppName(event.target.value)}
                    placeholder={t("evaluatorConfig.anyApplication")}
                  />
                </Field>
                <Field label={t("common.prompt")}>
                  <Input
                    value={promptVersion}
                    onChange={(event) => setPromptVersion(event.target.value)}
                    placeholder={t("experiments.candidateVersion")}
                  />
                </Field>
              </div>
              <Field label={t("common.serviceVersion")}>
                <Input
                  value={serviceVersion}
                  onChange={(event) => setServiceVersion(event.target.value)}
                  placeholder={t("evaluatorConfig.anyService")}
                />
              </Field>
              <div className="entity-form-row">
                <Field label={t("common.environment")}>
                  <SelectControl
                    value={environment}
                    ariaLabel={t("common.environment")}
                    onValueChange={setEnvironment}
                    options={[
                      {
                        value: "all",
                        label: t("common.allEnvironments"),
                      },
                      { value: "test", label: t("common.test") },
                      { value: "dev", label: t("common.development") },
                      { value: "staging", label: t("common.staging") },
                      { value: "prod", label: t("common.production") },
                    ]}
                  />
                </Field>
                <Field label={t("evaluatorConfig.timeWindow")}>
                  <SelectControl
                    value={timeRange}
                    ariaLabel={t("evaluatorConfig.timeWindow")}
                    onValueChange={setTimeRange}
                    options={[
                      { value: "24", label: t("dashboard.last24") },
                      { value: "168", label: t("dashboard.last7") },
                      { value: "720", label: t("dashboard.last30") },
                    ]}
                  />
                </Field>
              </div>
              <CandidatePreflight
                context="experiment"
                preflight={preflight}
                loading={preflightLoading}
                error={preflightError}
                selections={candidateSelections}
                onSelect={(caseId, traceId) =>
                  setCandidateSelections((current) => ({
                    ...current,
                    [caseId]: traceId,
                  }))
                }
              />
              <EvaluatorTrialPanel
                cases={trialCases}
                caseId={trialCaseId}
                onCase={setTrialCaseId}
                result={trialResult}
                loading={trialLoading}
                error={trialError}
                available={trialAvailable}
                onRun={() => void runTrial()}
                judgeSelected={evaluatorKind === "llm_judge"}
              />
              </section>
              ) : null}
              {experimentStep === 3 ? (
              <section className="experiment-wizard-step">
                <WorkbenchStep
                  number="4"
                  title={t("experiments.reviewStep")}
                  detail={t("experiments.startHelp")}
                />
                <div className="experiment-review-grid">
                  <div>
                    <span>{t("evaluatorConfig.dataset")}</span>
                    <strong>
                      {datasets.find((dataset) => dataset.datasetId === datasetId)
                        ?.name ?? t("evaluatorConfig.selectDataset")}
                    </strong>
                    <small>
                      {datasetDetail?.revisions.find(
                        (revision) => revision.revisionId === revisionId,
                      )?.revision ?? t("evaluatorConfig.revision")}
                    </small>
                  </div>
                  <div>
                    <span>{t("experiments.evaluator")}</span>
                    <strong>{selectedExperimentTemplates.length}</strong>
                    <small>
                      {selectedExperimentTemplates.length === 0
                        ? t("experiments.selectEvaluator")
                        : selectedExperimentTemplates
                            .map(
                              (template) =>
                                `${template.evaluator.name} v${template.evaluator.version}`,
                            )
                            .join(", ")}
                    </small>
                  </div>
                  <div>
                    <span>{t("experiments.candidateTraces")}</span>
                    <strong>{preflight?.cases.length ?? 0}</strong>
                    <small>
                      {t("experiments.coverage")}:{" "}
                      {preflightCoverage(preflight, candidateSelections)}
                    </small>
                  </div>
                </div>
              </section>
              ) : null}
              </div>
              <footer className="experiment-wizard-footer">
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  onClick={() =>
                    setExperimentStep((current) => Math.max(0, current - 1))
                  }
                  disabled={experimentStep === 0}
                >
                  {t("common.previous")}
                </Button>
                {experimentStep < 3 ? (
                  <Button
                    size="sm"
                    type="button"
                    onClick={() =>
                      setExperimentStep((current) => Math.min(3, current + 1))
                    }
                    disabled={
                      (experimentStep === 0 &&
                        (datasetId === "" || revisionId === "")) ||
                      (experimentStep === 1 &&
                        (experimentEvaluatorIds.size === 0 ||
                          (selectedExperimentHasJudge &&
                            !allowExternalContent))) ||
                      (experimentStep === 2 &&
                        (preflight === null ||
                          preflightLoading ||
                          unresolvedCases.length > 0))
                    }
                  >
                    {t("common.next")}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    type="submit"
                    disabled={
                      submitting ||
                      experimentEvaluatorIds.size === 0 ||
                      preflight === null ||
                      preflightLoading ||
                      unresolvedCases.length > 0 ||
                      (selectedExperimentHasJudge && !allowExternalContent)
                    }
                  >
                    <Play size={14} />
                    {unresolvedCases.length === 0
                      ? t("experiments.start")
                      : t(
                          unresolvedCases.length === 1
                            ? "experiments.resolveCase"
                            : "experiments.resolveCases",
                          { count: unresolvedCases.length },
                        )}
                  </Button>
                )}
              </footer>
              </form>
                </SheetContent>
              </Sheet>
            </>
          ) : (
            <p className="permission-note">
              {t("evaluatorConfig.onlinePermission")}
            </p>
          )}
        </aside>

        <div className="entity-main">
          {selectedId === null ? (
            <section className="experiment-directory">
              <div className="experiment-directory-toolbar">
                <label className="search-field">
                  <Search size={15} />
                  <Input
                    value={experimentSearch}
                    onChange={(event) =>
                      setExperimentSearch(event.target.value)
                    }
                    placeholder={t("experiments.searchPlaceholder")}
                    aria-label={t("experiments.searchPlaceholder")}
                    className="h-full border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
                  />
                </label>
                <span>
                  {t("experiments.loadedCount", {
                    count: filteredEvaluations.length,
                  })}
                </span>
                <Button
                  variant={showComparison ? "secondary" : "outline"}
                  size="sm"
                  type="button"
                  onClick={() => setShowComparison((current) => !current)}
                >
                  <Target size={14} />
                  {t("experiments.compareRuns")}
                </Button>
              </div>

              {experiments.length > 0 ? (
                <section className="comparison-panel experiment-comparison">
                  <div className="experiment-comparison-picker">
                    <div className="experiment-comparison-heading">
                      <strong>Experiment comparison</strong>
                      <small>
                        Select 2-5 experiments on the same dataset revision to
                        compare scores, prompt snapshots, and individual cases.
                      </small>
                    </div>
                    <div className="judge-consent-list">
                      {experiments.slice(0, 20).map((experiment) => (
                        <label
                          className="judge-consent"
                          key={experiment.experimentId}
                        >
                          <Checkbox
                            checked={selectedExperimentIds.has(
                              experiment.experimentId,
                            )}
                            onCheckedChange={(checked) =>
                              setSelectedExperimentIds((current) => {
                                const next = new Set(current);
                                if (checked === true) {
                                  if (current.size >= 5) {
                                    return current;
                                  }
                                  next.add(experiment.experimentId);
                                } else {
                                  next.delete(experiment.experimentId);
                                }
                                setExperimentComparison(null);
                                return next;
                              })
                            }
                          />
                          <span>
                            {experiment.name} · {experiment.datasetName} revision{" "}
                            {experiment.datasetRevision} ·{" "}
                            {experiment.evaluatorCount} evaluators
                          </span>
                        </label>
                      ))}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      disabled={
                        experimentComparisonLoading ||
                        selectedExperimentIds.size < 2 ||
                        selectedExperimentIds.size > 5
                      }
                      onClick={() => void compareExperimentSet()}
                    >
                      <Target size={14} />
                      {experimentComparisonLoading
                        ? "Comparing…"
                        : "Compare experiments"}
                    </Button>
                  </div>
                  {experimentComparison === null ? null : (
                    <div className="experiment-score-comparison">
                      {experimentComparison.scores.map((score) => (
                        <div key={score.name}>
                          <strong>{score.name}</strong>
                          <small>
                            {score.experimentMeans
                              .map((mean) =>
                                mean === null ? "—" : mean.toFixed(2),
                              )
                              .join(" / ")}
                            {score.deltas.some((delta) => delta !== null)
                              ? ` · Δ ${score.deltas
                                  .map((delta) =>
                                    delta === null
                                      ? "—"
                                      : delta.toFixed(2),
                                  )
                                  .join(" / ")}`
                              : ""}
                          </small>
                        </div>
                      ))}
                      <ExperimentComparisonResults
                        comparison={experimentComparison}
                      />
                    </div>
                  )}
                </section>
              ) : null}

              {showComparison ? (
                <section className="comparison-panel experiment-comparison">
                  <div className="comparison-controls">
                    <div>
                      <p className="eyebrow">
                        {t("experiments.compareEyebrow")}
                      </p>
                      <strong>{t("experiments.compareTitle")}</strong>
                      <small>{t("experiments.compareHelp")}</small>
                    </div>
                    <Field label={t("experiments.baseline")}>
                      <SelectControl
                        value={baselineId}
                        ariaLabel={t("experiments.baseline")}
                        onValueChange={setBaselineId}
                        options={[
                          {
                            value: "",
                            label: t("experiments.selectBaseline"),
                          },
                          ...evaluations
                            .filter(
                              (evaluation) =>
                                evaluation.status === "completed",
                            )
                            .map((evaluation) => ({
                              value: evaluation.evaluationId,
                              label: `${evaluationVersionLabel(evaluation)} · ${evaluation.evaluatorName}`,
                            })),
                        ]}
                      />
                    </Field>
                    <Field label={t("experiments.candidate")}>
                      <SelectControl
                        value={candidateId}
                        ariaLabel={t("experiments.candidate")}
                        onValueChange={setCandidateId}
                        options={[
                          {
                            value: "",
                            label: t("experiments.selectCandidate"),
                          },
                          ...evaluations
                            .filter(
                              (evaluation) =>
                                evaluation.status === "completed",
                            )
                            .map((evaluation) => ({
                              value: evaluation.evaluationId,
                              label: `${evaluationVersionLabel(evaluation)} · ${evaluation.evaluatorName}`,
                            })),
                        ]}
                      />
                    </Field>
                    <Button
                      size="sm"
                      type="button"
                      onClick={() => void compare()}
                      disabled={baselineId === "" || candidateId === ""}
                    >
                      {t("experiments.compareRuns")}
                    </Button>
                  </div>
                  {comparison === null ? null : (
                    <ComparisonResult
                      comparison={comparison}
                      onOpenTrace={onOpenTrace}
                    />
                  )}
                </section>
              ) : null}

              {filteredEvaluations.length === 0 ? (
                <div className="experiment-directory-empty">
                  <FlaskConical size={22} />
                  <strong>
                    {evaluations.length === 0
                      ? t("experiments.none")
                      : t("experiments.selectExperiment")}
                  </strong>
                  <span>{t("experiments.resultsHelp")}</span>
                </div>
              ) : (
                <>
                <Table className="console-table experiment-table">
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("experiments.experiment")}</TableHead>
                      <TableHead>{t("evaluatorConfig.dataset")}</TableHead>
                      <TableHead>{t("experiments.evaluator")}</TableHead>
                      <TableHead>{t("traces.status")}</TableHead>
                      <TableHead>{t("experiments.passed")}</TableHead>
                      <TableHead>{t("experiments.averageScore")}</TableHead>
                      <TableHead>{t("experiments.candidateTraces")}</TableHead>
                      <TableHead>{t("common.created")}</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pageEvaluations.map((evaluation) => (
                      <TableRow key={evaluation.evaluationId}>
                        <TableCell>
                          <Button
                            variant="link"
                            className="experiment-table-name"
                            type="button"
                            onClick={() =>
                              setSelectedId(evaluation.evaluationId)
                            }
                          >
                            <strong>
                              {evaluation.evaluatorName} ·{" "}
                              {evaluation.datasetName}
                            </strong>
                            <small>
                              {evaluationVersionLabel(evaluation)}
                            </small>
                          </Button>
                        </TableCell>
                        <TableCell>{evaluation.datasetName}</TableCell>
                        <TableCell>
                          {evaluation.evaluatorName} · v
                          {evaluation.evaluatorVersion}
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={evaluation.status} />
                        </TableCell>
                        <TableCell>
                          {evaluation.passedCases}/{evaluation.scoredCases}
                        </TableCell>
                        <TableCell>{percentage(evaluation)}</TableCell>
                        <TableCell>
                          {evaluation.candidateAppName ??
                            t("experiments.noCandidate")}
                        </TableCell>
                        <TableCell>
                          {evaluation.createdAt === undefined
                            ? "—"
                            : new Date(
                                evaluation.createdAt,
                              ).toLocaleDateString(locale)}
                        </TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            type="button"
                            aria-label={evaluation.evaluationId}
                            onClick={() =>
                              setSelectedId(evaluation.evaluationId)
                            }
                          >
                            <ChevronRight size={14} />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <TablePagination
                  pageIndex={evaluationPagination.pageIndex}
                  pageCount={evaluationPagination.pageCount}
                  pageSize={evaluationPagination.pageSize}
                  totalItems={filteredEvaluations.length}
                  onPageChange={evaluationPagination.setPageIndex}
                  onPageSizeChange={evaluationPagination.setPageSize}
                />
                </>
              )}
            </section>
          ) : detail === null ? (
            <div className="detail-loading">
              {t("common.loading")}
            </div>
          ) : (
            <>
              <Button
                variant="ghost"
                size="sm"
                className="experiment-back"
                type="button"
                onClick={() => setSelectedId(null)}
              >
                <ArrowLeft size={14} />
                {t("experiments.backToDirectory")}
              </Button>
              <div className="entity-header">
                <div>
                  <p className="eyebrow">{t("experiments.experiment")}</p>
                  <h2>{detail.evaluatorName}</h2>
                  <p>
                    {detail.datasetName} · {t("evaluatorConfig.revision")}{" "}
                    {detail.datasetRevision} ·{" "}
                    {evaluatorKindLabel(detail.evaluatorKind)}
                  </p>
                </div>
                <div className="evaluation-header-actions">
                  {canManage ? (
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      onClick={() => void reuseConfiguration()}
                    >
                      <CopyPlus size={13} />
                      {t("experiments.reuseConfig")}
                    </Button>
                  ) : null}
                  <StatusBadge status={detail.status} />
                </div>
              </div>

              <div className="evaluation-summary-grid">
                <SummaryValue
                  label={t("experiments.passed")}
                  value={`${detail.passedCases}/${detail.scoredCases}`}
                />
                <SummaryValue
                  label={t("experiments.averageScore")}
                  value={
                    detail.averageScore === null
                      ? "—"
                      : detail.averageScore.toFixed(2)
                  }
                />
                <SummaryValue
                  label={t("experiments.missing")}
                  value={detail.missingCases.toLocaleString()}
                />
                <SummaryValue
                  label={t("evaluatorConfig.unscorable")}
                  value={detail.unscorableCases.toLocaleString()}
                />
                <SummaryValue
                  label={t("experiments.errors")}
                  value={detail.erroredCases.toLocaleString()}
                />
              </div>

              {detail.status === "queued" || detail.status === "running" ? (
                <div className="evaluation-progress">
                  <Clock3 size={15} />
                  {t("experiments.workerProcessing", {
                    count: detail.totalCases,
                  })}
                  <Progress
                    className="min-w-24 flex-1"
                    value={
                      detail.totalCases === 0
                        ? 0
                        : (detail.scoredCases / detail.totalCases) * 100
                    }
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    onClick={() => void cancel()}
                  >
                    <Square size={12} />
                    {t("experiments.cancel")}
                  </Button>
                </div>
              ) : null}

              <section className="entity-table">
                <div className="panel-heading">
                  <div>
                    <strong>{t("experiments.caseResults")}</strong>
                    <small>
                      {t("experiments.caseResultsHelp", {
                        count: detail.cases.length,
                        version: evaluationVersionLabel(detail),
                      })}
                    </small>
                  </div>
                </div>
                <div className="case-list evaluation-case-list">
                  {detail.cases.map((evaluationCase) => (
                    <article key={evaluationCase.evaluationCaseId}>
                      <div>
                        <strong>{evaluationCase.caseId}</strong>
                        <small>
                          {evaluationCase.candidateTraceId ??
                            t("experiments.noCandidate")}
                          {evaluationCase.judgeCall === null
                            ? ""
                            : ` · ${evaluationCase.judgeCall.model} · ${evaluationCase.judgeCall.status}`}
                        </small>
                      </div>
                      <StatusBadge status={evaluationCase.status} />
                      <span>
                        {evaluationCase.reason ??
                          evaluationCase.error ??
                          t("experiments.waiting")}
                      </span>
                      <strong>
                        {evaluationCase.score === null
                          ? "—"
                          : evaluationCase.score.toFixed(2)}
                      </strong>
                      <div className="evaluation-case-actions">
                        {evaluationCase.candidateTraceId === null ? null : (
                          <Button
                            variant="outline"
                            size="sm"
                            className="case-action"
                            type="button"
                            onClick={() =>
                              onOpenTrace(
                                evaluationCase.candidateTraceId as string,
                              )
                            }
                          >
                            {t("experiments.openCandidate")}
                          </Button>
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          className="case-action"
                          type="button"
                          onClick={() =>
                            onOpenDatasetItem({
                              datasetId: detail.datasetId,
                              revisionId: detail.datasetRevisionId,
                              itemId: evaluationCase.datasetItemId,
                            })
                          }
                        >
                          {t("experiments.openDatasetItem")}
                        </Button>
                        {evaluationCase.judgeCall === null ||
                        (evaluationCase.judgeCall.promptContentRef === null &&
                          evaluationCase.judgeCall.responseContentRef ===
                            null) ? null : (
                          <Button
                            variant="outline"
                            size="sm"
                            className="case-action audit"
                            type="button"
                            onClick={() => setAuditCase(evaluationCase)}
                          >
                            <ShieldCheck size={12} />
                            {t("experiments.judgeAudit")}
                          </Button>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            </>
          )}
        </div>
      </section>
      {auditCase?.judgeCall === null ||
      auditCase?.judgeCall === undefined ? null : (
        <JudgeAuditDialog
          judgeCall={auditCase.judgeCall}
          caseId={auditCase.caseId}
          onClose={() => setAuditCase(null)}
        />
      )}
    </div>
  );
}

function JudgeAuditDialog({
  judgeCall,
  caseId,
  onClose,
}: {
  judgeCall: NonNullable<EvaluationDetail["cases"][number]["judgeCall"]>;
  caseId: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [prompt, setPrompt] = useState<AuditContent>({
    text: null,
    error: null,
  });
  const [response, setResponse] = useState<AuditContent>({
    text: null,
    error: null,
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    Promise.all([
      loadAuditContent(judgeCall.promptContentRef),
      loadAuditContent(judgeCall.responseContentRef),
    ]).then(([nextPrompt, nextResponse]) => {
      if (!active) {
        return;
      }
      setPrompt(nextPrompt);
      setResponse(nextResponse);
      setLoading(false);
    });
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      active = false;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [judgeCall, onClose]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="max-h-[calc(100vh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-[980px]"
      >
        <header className="dataset-dialog-header">
          <div>
            <span className="dataset-dialog-icon">
              <ShieldCheck size={17} />
            </span>
            <div>
              <DialogTitle>
                {t("judgeAudit.title", { caseId })}
              </DialogTitle>
              <DialogDescription>
                {judgeCall.provider} · {judgeCall.model} ·{" "}
                {judgeCall.status} · {judgeCall.inputTokens ?? "—"} input tokens
                · {judgeCall.outputTokens ?? "—"} output tokens
              </DialogDescription>
            </div>
          </div>
          <DialogClose asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              type="button"
              aria-label={t("judgeAudit.close")}
            >
              <X size={16} />
            </Button>
          </DialogClose>
        </header>
        <div className="dataset-content-grid judge-audit-grid">
          <AuditPanel
            icon={<FileText size={14} />}
            label={t("judgeAudit.prompt")}
            content={prompt}
            loading={loading}
          />
          <AuditPanel
            icon={<ListChecks size={14} />}
            label={t("judgeAudit.response")}
            content={response}
            loading={loading}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface AuditContent {
  text: string | null;
  error: string | null;
}

function AuditPanel({
  icon,
  label,
  content,
  loading,
}: {
  icon: React.ReactNode;
  label: string;
  content: AuditContent;
  loading: boolean;
}) {
  const { t } = useI18n();
  return (
    <article className="dataset-content-panel">
      <header>
        {icon}
        <strong>{label}</strong>
      </header>
      {loading ? (
        <p className="dataset-content-state">{t("judgeAudit.loading")}</p>
      ) : content.error !== null ? (
        <p className="dataset-content-error">
          <CircleX size={13} />
          {content.error}
        </p>
      ) : content.text === null ? (
        <p className="dataset-content-state">
          {t("judgeAudit.noContent")}
        </p>
      ) : (
        <pre>{content.text}</pre>
      )}
    </article>
  );
}

async function loadAuditContent(
  contentId: string | null,
): Promise<AuditContent> {
  if (contentId === null) {
    return { text: null, error: null };
  }
  try {
    return {
      text: await fetchContentText(contentId),
      error: null,
    };
  } catch (error) {
    return {
      text: null,
      error: error instanceof Error ? error.message : "Content unavailable",
    };
  }
}

function evaluatorFromForm({
  name,
  version,
  kind,
  configValue,
  judgeModel,
  judgeRubric,
  allowExternalContent,
  includeTrajectory,
  duplicateToolName,
  requireExternalConsent = true,
}: {
  name: string;
  version: string;
  kind: EvaluatorDefinition["kind"];
  configValue: string;
  judgeModel: string;
  judgeRubric: string;
  allowExternalContent: boolean;
  includeTrajectory: boolean;
  duplicateToolName: string;
  requireExternalConsent?: boolean;
}): EvaluatorDefinition {
  const base = {
    name: name.trim(),
    version: Number(version),
  };
  switch (kind) {
    case "exact":
      return { ...base, kind, config: {} };
    case "contains":
      return { ...base, kind, config: { value: configValue } };
    case "regex":
      return { ...base, kind, config: { pattern: configValue } };
    case "json_valid":
      return { ...base, kind, config: {} };
    case "max_latency_ms":
    case "max_cost_micros":
    case "max_tool_errors":
    case "max_steps":
      return { ...base, kind, config: { value: Number(configValue) } };
    case "required_tool":
    case "forbidden_tool":
      return { ...base, kind, config: { toolName: configValue.trim() } };
    case "max_duplicate_tool_calls":
      return {
        ...base,
        kind,
        config: {
          maxRepeats: Number(configValue),
          ...(duplicateToolName.trim() === ""
            ? {}
            : { toolName: duplicateToolName.trim() }),
        },
      };
    case "llm_judge":
      if (requireExternalConsent && !allowExternalContent) {
        throw new Error("External Judge consent is required");
      }
      return {
        ...base,
        kind,
        config: {
          model: judgeModel.trim(),
          rubric: judgeRubric.trim(),
          allowExternalContent: true,
          temperature: 0,
          includeTrajectory,
        },
      };
  }
}

function evaluatorConfigValue(evaluator: EvaluatorDefinition): string {
  switch (evaluator.kind) {
    case "contains":
      return evaluator.config.value;
    case "regex":
      return evaluator.config.pattern;
    case "max_latency_ms":
    case "max_cost_micros":
    case "max_tool_errors":
    case "max_steps":
      return String(evaluator.config.value);
    case "max_duplicate_tool_calls":
      return String(evaluator.config.maxRepeats);
    case "required_tool":
    case "forbidden_tool":
      return evaluator.config.toolName;
    case "exact":
    case "json_valid":
    case "llm_judge":
      return "";
  }
}

function evaluatorDefinitionsEqual(
  left: EvaluatorDefinition,
  right: EvaluatorDefinition,
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function selectorTimeRange(
  startedAfter: string | undefined,
  startedBefore: string | undefined,
): string {
  if (startedAfter === undefined || startedBefore === undefined) {
    return "24";
  }
  const hours =
    (new Date(startedBefore).getTime() - new Date(startedAfter).getTime()) /
    (60 * 60 * 1000);
  if (!Number.isFinite(hours)) {
    return "24";
  }
  if (hours <= 24) {
    return "24";
  }
  return hours <= 24 * 7 ? "168" : "720";
}

function StatusBadge({
  status,
}: {
  status: EvaluationStatus | EvaluationDetail["cases"][number]["status"];
}) {
  return (
    <Badge
      variant="outline"
      className={`evaluation-status ${status}`}
    >
      {status.replace("_", " ")}
    </Badge>
  );
}

function SummaryValue({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function ComparisonResult({
  comparison,
  onOpenTrace,
}: {
  comparison: EvaluationComparison;
  onOpenTrace: (traceId: string) => void;
}) {
  const { t } = useI18n();
  const baselineRate = passRate(comparison.baseline);
  const candidateRate = passRate(comparison.candidate);
  const paired = comparison.cases.filter(
    (evaluationCase) =>
      evaluationCase.baseline !== null &&
      evaluationCase.candidate !== null,
  );
  const improved = paired.filter(
    (evaluationCase) => (evaluationCase.scoreDelta ?? 0) > 0,
  ).length;
  const regressed = paired.filter(
    (evaluationCase) => (evaluationCase.scoreDelta ?? 0) < 0,
  ).length;
  const newlyPassing = paired.filter(
    (evaluationCase) =>
      evaluationCase.baseline?.passed === false &&
      evaluationCase.candidate?.passed === true,
  ).length;
  const newlyFailing = paired.filter(
    (evaluationCase) =>
      evaluationCase.baseline?.passed === true &&
      evaluationCase.candidate?.passed === false,
  ).length;
  return (
    <div className="comparison-result">
      <div className="comparison-deltas">
        <ComparisonDelta
          label={t("comparison.passRate")}
          baseline={baselineRate}
          candidate={candidateRate}
          delta={candidateRate - baselineRate}
          suffix=" pts"
        />
        <ComparisonDelta
          label={t("comparison.averageScore")}
          baseline={comparison.baseline.averageScore}
          candidate={comparison.candidate.averageScore}
          delta={difference(
            comparison.baseline.averageScore,
            comparison.candidate.averageScore,
          )}
        />
        <ComparisonDelta
          label={t("comparison.averageCost")}
          baseline={comparison.baseline.averageCostMicros}
          candidate={comparison.candidate.averageCostMicros}
          delta={difference(
            comparison.baseline.averageCostMicros,
            comparison.candidate.averageCostMicros,
          )}
          format="cost"
        />
        <ComparisonDelta
          label={t("comparison.p95")}
          baseline={comparison.baseline.p95LatencyMs}
          candidate={comparison.candidate.p95LatencyMs}
          delta={difference(
            comparison.baseline.p95LatencyMs,
            comparison.candidate.p95LatencyMs,
          )}
          format="duration"
        />
        <div>
          <span>{t("comparison.paired")}</span>
          <strong>{comparison.pairedCases}</strong>
          <small>
            {t("comparison.baselineOnly", {
              count: comparison.baselineOnlyCases,
            })}{" "}
            ·{" "}
            {t("comparison.candidateOnly", {
              count: comparison.candidateOnlyCases,
            })}
          </small>
        </div>
      </div>
      <div className="comparison-outcomes">
        <div>
          <span>{t("comparison.newPassing")}</span>
          <strong>{newlyPassing}</strong>
        </div>
        <div>
          <span>{t("comparison.newFailing")}</span>
          <strong>{newlyFailing}</strong>
        </div>
        <div>
          <span>{t("comparison.improved")}</span>
          <strong>{improved}</strong>
        </div>
        <div>
          <span>{t("comparison.regressed")}</span>
          <strong>{regressed}</strong>
        </div>
      </div>
      <div className="comparison-cases">
        <div className="comparison-case-heading">
          <span>{t("comparison.case")}</span>
          <span>{t("comparison.baseline")}</span>
          <span>{t("comparison.candidate")}</span>
          <span>{t("comparison.deltaScore")}</span>
          <span>{t("comparison.deltaLatency")}</span>
          <span>{t("comparison.deltaCost")}</span>
        </div>
        {comparison.cases.map((evaluationCase) => (
          <div className="comparison-case-row" key={evaluationCase.caseId}>
            <strong>{evaluationCase.caseId}</strong>
            <CaseScore
              result={evaluationCase.baseline}
              onOpenTrace={onOpenTrace}
            />
            <CaseScore
              result={evaluationCase.candidate}
              onOpenTrace={onOpenTrace}
            />
            <DeltaValue value={evaluationCase.scoreDelta} digits={2} />
            <DeltaValue
              value={evaluationCase.latencyDeltaMs}
              suffix="ms"
              digits={0}
            />
            <DeltaValue
              value={evaluationCase.costDeltaMicros}
              suffix="µ$"
              digits={2}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function ExperimentComparisonResults({
  comparison,
}: {
  comparison: ExperimentComparison;
}) {
  const baselineExperiment = comparison.experiments[0];
  const baselineSnapshot = comparison.promptSnapshots[0] ?? null;
  const snapshots = comparison.promptSnapshots.filter(
    (snapshot) => snapshot !== null,
  );
  const changedSnapshots = comparison.promptSnapshots
    .slice(1)
    .filter(
      (snapshot): snapshot is NonNullable<typeof snapshot> =>
        snapshot !== null &&
        snapshot.contentHash !== baselineSnapshot?.contentHash,
    );

  return (
    <div className="experiment-comparison-results">
      {snapshots.length > 1 ? (
        <div className="experiment-prompt-diff">
          <div className="experiment-comparison-heading">
            <strong>Prompt snapshot differences</strong>
            <small>
              Immutable SHA-256 snapshots, compared with the first selected
              experiment.
            </small>
          </div>
          {changedSnapshots.length === 0 ? (
            <small>All selected experiments use identical prompt content.</small>
          ) : (
            changedSnapshots.map((snapshot) => (
              <div
                className="experiment-prompt-diff-item"
                key={snapshot.contentHash}
              >
                <div>
                  <strong>
                    {baselineSnapshot?.name ?? "No baseline snapshot"} →{" "}
                    {snapshot.name}
                  </strong>
                  <small>
                    {snapshot.contentHash.slice(0, 12)} · against{" "}
                    {baselineSnapshot?.contentHash.slice(0, 12) ?? "no hash"}
                  </small>
                </div>
                <pre>
                  {createPromptDiff(
                    baselineSnapshot?.content ?? "",
                    snapshot.content,
                  ).map((line, lineIndex) => (
                    <span
                      className={`prompt-diff-line prompt-diff-${line.kind}`}
                      key={`${line.kind}-${lineIndex}`}
                    >
                      {line.kind === "added"
                        ? "+"
                        : line.kind === "removed"
                          ? "-"
                          : " "}{" "}
                      {line.text}
                    </span>
                  ))}
                </pre>
              </div>
            ))
          )}
        </div>
      ) : null}
      <div className="experiment-comparison-heading">
        <strong>Case results</strong>
        <small>
          Scores are shown per evaluator; deltas compare with the first selected
          experiment.
        </small>
      </div>
      <Table
        className="experiment-case-comparison"
        style={{
          minWidth: `${Math.max(720, 220 + comparison.experiments.length * 250)}px`,
        }}
      >
        <TableHeader>
          <TableRow>
            <TableHead>Case</TableHead>
            {comparison.experiments.map((experiment, experimentIndex) => (
              <TableHead key={experiment.experimentId}>
                {experiment.name}
                {experimentIndex === 0 ? " · baseline" : ""}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {comparison.cases.map((comparisonCase) => (
            <TableRow key={comparisonCase.caseId}>
              <TableCell>
                <strong>{comparisonCase.caseId}</strong>
              </TableCell>
              {comparison.experiments.map((experiment) => {
                const results = comparisonCase.results.filter(
                  (result) => result.experimentId === experiment.experimentId,
                );
                return (
                  <TableCell key={experiment.experimentId}>
                    {results.length === 0 ? (
                      <span className="experiment-case-missing">No result</span>
                    ) : (
                      <div className="experiment-case-scores">
                        {results.map((result) => {
                          const baselineResult =
                            experiment.experimentId ===
                            baselineExperiment?.experimentId
                              ? undefined
                              : comparisonCase.results.find(
                                  (candidate) =>
                                    candidate.experimentId ===
                                      baselineExperiment?.experimentId &&
                                    candidate.evaluatorName ===
                                      result.evaluatorName,
                                );
                          const scoreDelta =
                            result.score !== null &&
                            baselineResult?.score !== null &&
                            baselineResult?.score !== undefined
                              ? result.score - baselineResult.score
                              : null;
                          return (
                            <span
                              className={
                                result.passed === false
                                  ? "experiment-case-score failed"
                                  : "experiment-case-score passed"
                              }
                              key={`${experiment.experimentId}-${result.evaluatorName}`}
                              title={result.reason ?? result.status}
                            >
                              {result.evaluatorName}{" "}
                              {result.score === null
                                ? result.status
                                : result.score.toFixed(2)}
                              {scoreDelta === null
                                ? ""
                                : ` · ${scoreDelta >= 0 ? "+" : ""}${scoreDelta.toFixed(2)}`}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function createPromptDiff(
  before: string,
  after: string,
): Array<{ kind: "context" | "removed" | "added"; text: string }> {
  const beforeLines = before.split(/\r?\n/);
  const afterLines = after.split(/\r?\n/);
  let prefix = 0;
  while (
    prefix < beforeLines.length &&
    prefix < afterLines.length &&
    beforeLines[prefix] === afterLines[prefix]
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < beforeLines.length - prefix &&
    suffix < afterLines.length - prefix &&
    beforeLines[beforeLines.length - 1 - suffix] ===
      afterLines[afterLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const contextSize = 6;
  const changeLimit = 60;
  const shownBefore = beforeLines.slice(
    Math.max(0, prefix - contextSize),
    beforeLines.length - suffix,
  );
  const shownAfter = afterLines.slice(
    Math.max(0, prefix - contextSize),
    afterLines.length - suffix,
  );
  const lines: Array<{
    kind: "context" | "removed" | "added";
    text: string;
  }> = [
    ...shownBefore.slice(0, changeLimit).map((text) => ({
      kind: "removed" as const,
      text: formatDiffLine(text),
    })),
    ...shownAfter.slice(0, changeLimit).map((text) => ({
      kind: "added" as const,
      text: formatDiffLine(text),
    })),
  ];
  lines.push(
    ...afterLines
      .slice(afterLines.length - suffix)
      .slice(0, 2)
      .map((text) => ({
        kind: "context" as const,
        text: formatDiffLine(text),
      })),
  );
  if (shownBefore.length > changeLimit || shownAfter.length > changeLimit) {
    lines.push({
      kind: "context",
      text: "… diff preview truncated …",
    });
  }
  return lines;
}

function formatDiffLine(text: string): string {
  return text.length > 240 ? `${text.slice(0, 240)}…` : text;
}

function ComparisonDelta({
  label,
  baseline,
  candidate,
  delta,
  suffix = "",
  format,
}: {
  label: string;
  baseline: number | null;
  candidate: number | null;
  delta: number | null;
  suffix?: string;
  format?: "cost" | "duration";
}) {
  return (
    <div>
      <span>{label}</span>
      <strong>{formatDelta(delta, suffix, format)}</strong>
      <small>
        {formatMetric(baseline, format)} → {formatMetric(candidate, format)}
      </small>
    </div>
  );
}

function CaseScore({
  result,
  onOpenTrace,
}: {
  result: EvaluationComparison["cases"][number]["baseline"];
  onOpenTrace: (traceId: string) => void;
}) {
  const { t } = useI18n();
  if (result === null) {
    return <span>—</span>;
  }
  const label =
    result.score === null ? result.status : result.score.toFixed(2);
  return result.candidateTraceId === null ? (
    <span>{label}</span>
  ) : (
    <TooltipHint content={t("comparison.openCandidate")}>
      <Button
        variant="link"
        size="xs"
        className="comparison-case-trace"
        type="button"
        onClick={() => onOpenTrace(result.candidateTraceId as string)}
      >
        {label}
      </Button>
    </TooltipHint>
  );
}

function DeltaValue({
  value,
  suffix = "",
  digits,
}: {
  value: number | null;
  suffix?: string;
  digits: number;
}) {
  const tone =
    value === null || value === 0 ? "" : value > 0 ? "positive" : "negative";
  return (
    <span className={`delta-value ${tone}`}>
      {value === null
        ? "—"
        : `${value > 0 ? "+" : ""}${value.toFixed(digits)}${suffix}`}
    </span>
  );
}

function passRate(evaluation: EvaluationSummary): number {
  return evaluation.scoredCases === 0
    ? 0
    : (evaluation.passedCases / evaluation.scoredCases) * 100;
}

function difference(
  baseline: number | null,
  candidate: number | null,
): number | null {
  return baseline === null || candidate === null
    ? null
    : candidate - baseline;
}

function formatDelta(
  value: number | null,
  suffix: string,
  format?: "cost" | "duration",
): string {
  if (value === null) {
    return "—";
  }
  const prefix = value > 0 ? "+" : "";
  if (format === "cost") {
    return `${prefix}$${(value / 1_000_000).toFixed(4)}`;
  }
  if (format === "duration") {
    return `${prefix}${Math.round(value)}ms`;
  }
  return `${prefix}${value.toFixed(1)}${suffix}`;
}

function formatMetric(
  value: number | null,
  format?: "cost" | "duration",
): string {
  if (value === null) {
    return "—";
  }
  if (format === "cost") {
    return `$${(value / 1_000_000).toFixed(4)}`;
  }
  if (format === "duration") {
    return `${Math.round(value)}ms`;
  }
  return value.toFixed(2);
}

function evaluationVersionLabel(
  evaluation: Pick<
    EvaluationSummary,
    "candidatePromptVersion" | "candidateServiceVersion"
  >,
): string {
  const zh = document.documentElement.lang === "zh-CN";
  const versions = [
    evaluation.candidatePromptVersion === null
      ? null
      : `${zh ? "提示词" : "prompt"} ${evaluation.candidatePromptVersion}`,
    evaluation.candidateServiceVersion === null
      ? null
      : `${zh ? "服务" : "service"} ${evaluation.candidateServiceVersion}`,
  ].filter((value): value is string => value !== null);
  return versions.length === 0
    ? zh
      ? "任意版本"
      : "Any version"
    : versions.join(" · ");
}

function WorkbenchStep({
  number,
  title,
  detail,
}: {
  number: string;
  title: string;
  detail: string;
}) {
  return (
    <div className="workbench-step-heading">
      <span>{number}</span>
      <div>
        <strong>{title}</strong>
        <small>{detail}</small>
      </div>
    </div>
  );
}

function CandidatePreflight({
  context,
  preflight,
  loading,
  error,
  selections,
  onSelect,
}: {
  context: "evaluator" | "experiment";
  preflight: EvaluationPreflight | null;
  loading: boolean;
  error: string | null;
  selections: Record<string, string>;
  onSelect: (caseId: string, traceId: string) => void;
}) {
  const { locale, t } = useI18n();
  if (loading) {
    return (
      <section className="candidate-preflight pending">
        <RefreshCw className="spin" size={15} />
        <div>
          <strong>{t("preflight.checking")}</strong>
          <span>{t("preflight.checkingHelp")}</span>
        </div>
      </section>
    );
  }
  if (error !== null) {
    return (
      <section className="candidate-preflight failed">
        <CircleX size={15} />
        <div>
          <strong>{t("preflight.failed")}</strong>
          <span>{error}</span>
        </div>
      </section>
    );
  }
  if (preflight === null) {
    return (
      <section className="candidate-preflight empty">
        <ListChecks size={15} />
        <div>
          <strong>{t("preflight.empty")}</strong>
          <span>{t("preflight.emptyHelp")}</span>
        </div>
      </section>
    );
  }
  const resolvedAmbiguous = preflight.cases.filter(
    (evaluationCase) =>
      evaluationCase.status === "ambiguous" &&
      evaluationCase.candidates.some(
        (candidate) => candidate.traceId === selections[evaluationCase.caseId],
      ),
  ).length;
  const coveragePercent = Math.round(
    ((preflight.readyCases + resolvedAmbiguous) / preflight.totalCases) * 100,
  );
  const coverageReady =
    preflight.readyCases + resolvedAmbiguous === preflight.totalCases;
  return (
    <section className="candidate-preflight">
      <header>
        <div>
          <strong>{t("preflight.title")}</strong>
          <small>
            {context === "experiment"
              ? t("preflight.experimentHelp")
              : t("preflight.evaluatorHelp")}
          </small>
        </div>
        <span
          className={coverageReady ? "ready" : "attention"}
        >
          {t("preflight.coverage", { percent: coveragePercent })}
        </span>
      </header>
      <div className="preflight-counts">
        <div>
          <span>{t("preflight.ready")}</span>
          <strong>{preflight.readyCases + resolvedAmbiguous}</strong>
        </div>
        <div>
          <span>{t("preflight.ambiguous")}</span>
          <strong>{preflight.ambiguousCases - resolvedAmbiguous}</strong>
        </div>
        <div>
          <span>{t("preflight.missing")}</span>
          <strong>{preflight.missingCases}</strong>
        </div>
        <div>
          <span>{t("preflight.total")}</span>
          <strong>{preflight.totalCases}</strong>
        </div>
      </div>
      <div className="preflight-case-list">
        {preflight.cases.map((evaluationCase) => {
          const selectedTraceId = selections[evaluationCase.caseId];
          const selectedCandidate = evaluationCase.candidates.find(
            (candidate) => candidate.traceId === selectedTraceId,
          );
          const onlyCandidate =
            evaluationCase.candidates.length === 1
              ? evaluationCase.candidates[0]
              : undefined;
          const visibleCandidate = selectedCandidate ?? onlyCandidate;
          return (
            <article
              className={`preflight-case ${evaluationCase.status}`}
              key={evaluationCase.datasetItemId}
            >
              <div>
                <strong>{evaluationCase.caseId}</strong>
                <small>
                  {evaluationCase.status === "missing"
                    ? t("preflight.noTrace")
                    : evaluationCase.status === "ambiguous"
                      ? t("preflight.candidateCount", {
                          count: evaluationCase.candidates.length,
                        })
                      : t("preflight.oneCandidate")}
                </small>
              </div>
              {evaluationCase.status === "ambiguous" ? (
                <SelectControl
                  ariaLabel={t("preflight.selectForCase", {
                    caseId: evaluationCase.caseId,
                  })}
                  value={selectedTraceId ?? ""}
                  onValueChange={(value) =>
                    onSelect(evaluationCase.caseId, value)
                  }
                  options={[
                    {
                      value: "",
                      label: t("preflight.selectCandidate"),
                    },
                    ...evaluationCase.candidates.map((candidate) => ({
                      value: candidate.traceId,
                      label: candidateLabel(candidate, locale, t),
                    })),
                  ]}
                />
              ) : (
                <span className="preflight-candidate">
                  {onlyCandidate === undefined
                    ? t("preflight.missing")
                    : candidateLabel(onlyCandidate, locale, t)}
                </span>
              )}
              {visibleCandidate !== undefined &&
              !visibleCandidate.outputAvailable ? (
                <small className="preflight-warning">
                  {t("preflight.outputUnavailable")}
                </small>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}

function EvaluatorTrialPanel({
  cases,
  caseId,
  onCase,
  result,
  loading,
  error,
  available,
  onRun,
  judgeSelected,
}: {
  cases: EvaluationPreflight["cases"];
  caseId: string;
  onCase: (caseId: string) => void;
  result: EvaluationTrialResult | null;
  loading: boolean;
  error: string | null;
  available: boolean;
  onRun: () => void;
  judgeSelected: boolean;
}) {
  const { t } = useI18n();
  return (
    <section className="evaluator-trial">
      <header>
        <div>
          <strong>{t("trial.title")}</strong>
          <small>{t("trial.help")}</small>
        </div>
        <Play size={14} />
      </header>
      {judgeSelected ? (
        <p className="evaluator-trial-note">
          {t("trial.judgeNeedsFull")}
        </p>
      ) : cases.length === 0 ? (
        <p className="evaluator-trial-note">
          {t("trial.resolveCoverage")}
        </p>
      ) : (
        <div className="evaluator-trial-controls">
          <label className="shadcn-field">
            <span>{t("trial.case")}</span>
            <SelectControl
              value={caseId}
              ariaLabel={t("trial.case")}
              onValueChange={onCase}
              options={cases.map((evaluationCase) => ({
                value: evaluationCase.caseId,
                label: evaluationCase.caseId,
              }))}
            />
          </label>
          <Button
            variant="outline"
            size="sm"
            type="button"
            onClick={onRun}
            disabled={!available || loading}
          >
            <Play size={13} />
            {loading ? t("trial.testing") : t("trial.test")}
          </Button>
        </div>
      )}
      {error === null ? null : (
        <p className="evaluator-trial-error">
          <CircleX size={13} />
          {error}
        </p>
      )}
      {result === null ? null : (
        <div
          className={`evaluator-trial-result ${
            result.status === "unscorable"
              ? "unscorable"
              : result.pass
                ? "passed"
                : "failed"
          }`}
        >
          <div>
            {result.pass ? (
              <CircleCheck size={15} />
            ) : (
              <CircleX size={15} />
            )}
            <strong>
              {result.status === "unscorable"
                ? t("trial.unscorable")
                : result.pass
                  ? t("trial.pass")
                  : t("trial.fail")}
            </strong>
            <span>{result.caseId}</span>
          </div>
          <p>{result.reason}</p>
          <div className="evaluator-trial-metrics">
            <span>
              {t("trial.score", {
                value:
                  result.score === null ? "—" : result.score.toFixed(2),
              })}
            </span>
            <span>
              {t("trial.latency", {
                value: formatMetric(result.latencyMs, "duration"),
              })}
            </span>
            <span>
              {t("trial.cost", {
                cost: formatMetric(result.costMicros, "cost"),
              })}
            </span>
            <span>
              {t("trial.toolErrors", {
                count: result.toolErrorCount ?? "—",
              })}
            </span>
          </div>
          {result.candidateOutputPreview === null &&
          result.expectedOutputPreview === null ? null : (
            <Collapsible>
              <CollapsibleTrigger asChild>
                <Button variant="ghost" size="sm" type="button">
                  {t("trial.inspect")}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="evaluator-trial-content">
                  <div>
                    <span>{t("trial.expectedOutput")}</span>
                    <pre>
                      {result.expectedOutputPreview ?? t("trial.notCaptured")}
                    </pre>
                  </div>
                  <div>
                    <span>{t("trial.candidateOutput")}</span>
                    <pre>
                      {result.candidateOutputPreview ?? t("trial.notCaptured")}
                    </pre>
                  </div>
                </div>
              </CollapsibleContent>
            </Collapsible>
          )}
        </div>
      )}
    </section>
  );
}

function candidateLabel(
  candidate: EvaluationPreflight["cases"][number]["candidates"][number],
  locale: "en" | "zh-CN",
  t: ReturnType<typeof useI18n>["t"],
): string {
  const version =
    candidate.serviceVersion ?? candidate.promptVersion ?? "unversioned";
  const startedAt =
    candidate.startedAt === null
      ? t("common.unknown")
      : new Date(candidate.startedAt).toLocaleString(locale);
  return `${version} · ${candidate.traceId.slice(0, 10)} · ${startedAt}`;
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="grid min-w-0 gap-1.5">
      <span className="type-label text-muted-foreground">
        {label}
      </span>
      {children}
    </label>
  );
}

function percentage(
  detail: Pick<EvaluationDetail, "passedCases" | "scoredCases"> | null,
): string {
  if (detail === null || detail.scoredCases === 0) {
    return "—";
  }
  return `${Math.round((detail.passedCases / detail.scoredCases) * 100)}%`;
}

function preflightCoverage(
  preflight: EvaluationPreflight | null,
  selections: Record<string, string>,
): string {
  if (preflight === null || preflight.totalCases === 0) {
    return "—";
  }
  const resolvedAmbiguous = preflight.cases.filter(
    (evaluationCase) =>
      evaluationCase.status === "ambiguous" &&
      evaluationCase.candidates.some(
        (candidate) => candidate.traceId === selections[evaluationCase.caseId],
      ),
  ).length;
  return `${Math.round(
    ((preflight.readyCases + resolvedAmbiguous) / preflight.totalCases) * 100,
  )}%`;
}

function preflightDetail(
  preflight: EvaluationPreflight | null,
  selections: Record<string, string>,
  t: ReturnType<typeof useI18n>["t"],
): string {
  if (preflight === null) {
    return t("preflight.chooseRevision");
  }
  const resolvedAmbiguous = preflight.cases.filter(
    (evaluationCase) =>
      evaluationCase.status === "ambiguous" &&
      evaluationCase.candidates.some(
        (candidate) => candidate.traceId === selections[evaluationCase.caseId],
      ),
  ).length;
  const unresolved = preflight.ambiguousCases - resolvedAmbiguous;
  return unresolved === 0
    ? t("preflight.readyMissing", {
        ready: preflight.readyCases + resolvedAmbiguous,
        missing: preflight.missingCases,
      })
    : t("preflight.readyUnresolved", {
        ready: preflight.readyCases + resolvedAmbiguous,
        unresolved,
      });
}

function traceSelectorFromFilters(
  filters: {
    appName: string;
    promptVersion: string;
    serviceVersion: string;
    environment: string;
    timeRange: string;
  },
  now: Date,
): EvaluationTraceSelector {
  const hours = Number(filters.timeRange);
  return {
    ...(filters.appName.trim() === ""
      ? {}
      : { appName: filters.appName.trim() }),
    ...(filters.promptVersion.trim() === ""
      ? {}
      : { promptVersion: filters.promptVersion.trim() }),
    ...(filters.serviceVersion.trim() === ""
      ? {}
      : { serviceVersion: filters.serviceVersion.trim() }),
    ...(filters.environment === "all"
      ? {}
      : {
          environment: filters.environment as
            | "prod"
            | "staging"
            | "dev"
            | "test",
        }),
    startedAfter: new Date(
      now.getTime() - hours * 60 * 60 * 1000,
    ).toISOString(),
    startedBefore: now.toISOString(),
  };
}

function message(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}
