import {
  CircleCheck,
  CircleX,
  Clock3,
  CopyPlus,
  FileText,
  FlaskConical,
  ListChecks,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
  Target,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type {
  DatasetDetail,
  DatasetSummary,
  EvaluationComparison,
  EvaluationDetail,
  EvaluationPreflight,
  EvaluationPreflightRequest,
  EvaluationStatus,
  EvaluationSummary,
  EvaluationTraceSelector,
  EvaluationTrialResult,
  EvaluatorDefinition,
  EvaluatorTemplate,
} from "@runprism/contracts";

import { fetchDataset, fetchDatasets } from "../datasets/api.js";
import { fetchContentText } from "../../shared/content.js";
import { Metric } from "../traces/TracePrimitives.js";
import {
  cancelEvaluation,
  createEvaluation,
  createEvaluatorTemplate,
  fetchEvaluation,
  fetchEvaluationComparison,
  fetchEvaluationPreflight,
  fetchEvaluatorTemplates,
  fetchEvaluations,
  runEvaluatorTrial,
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
  { value: "llm_judge", label: "DeepSeek LLM Judge" },
];

export function EvaluationsPage({
  canManage,
  canJudge,
  initialDatasetId,
  initialRevisionId,
  onOpenTrace,
  onOpenDatasetItem,
}: {
  canManage: boolean;
  canJudge: boolean;
  initialDatasetId?: string;
  initialRevisionId?: string;
  onOpenTrace: (traceId: string) => void;
  onOpenDatasetItem: (selection: {
    datasetId: string;
    revisionId: string;
    itemId: string;
  }) => void;
}) {
  const [evaluations, setEvaluations] = useState<EvaluationSummary[]>([]);
  const [evaluatorTemplates, setEvaluatorTemplates] = useState<
    EvaluatorTemplate[]
  >([]);
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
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
  const [configValue, setConfigValue] = useState("");
  const [appName, setAppName] = useState("");
  const [promptVersion, setPromptVersion] = useState("");
  const [serviceVersion, setServiceVersion] = useState("");
  const [environment, setEnvironment] = useState("test");
  const [timeRange, setTimeRange] = useState("24");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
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
  const [auditCase, setAuditCase] =
    useState<EvaluationDetail["cases"][number] | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const preferredRevisionRef = useRef<string | null>(
    initialRevisionId ?? null,
  );
  const preflightGeneration = useRef(0);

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
          : next[0]?.evaluationId ?? null);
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
    ]);
  }, [initialDatasetId]);

  useEffect(() => {
    if (selectedId === null) {
      setDetail(null);
      return;
    }
    void loadDetail(selectedId);
  }, [selectedId]);

  useEffect(() => {
    if (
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
  }, [detail?.status, selectedId]);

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

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (revisionId === "") {
      setError("Create a dataset revision before starting an evaluation.");
      return;
    }
    if (preflight === null || preflightInput === null) {
      setError("Check candidate coverage before starting an evaluation.");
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
      const evaluator = evaluatorFromForm({
        name: evaluatorName,
        version: evaluatorVersion,
        kind: evaluatorKind,
        configValue,
        judgeModel,
        judgeRubric,
        allowExternalContent,
      });
      const created = await createEvaluation({
        datasetRevisionId: revisionId,
        evaluator,
        traceSelector: preflightInput.traceSelector,
        candidateSelections: Object.entries(candidateSelections).map(
          ([caseId, traceId]) => ({ caseId, traceId }),
        ),
      });
      await loadEvaluations(created.evaluationId);
      setSelectedId(created.evaluationId);
      setError(null);
    } catch (submitError) {
      setError(message(submitError, "Unable to create evaluation"));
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

  const reuseConfiguration = async () => {
    if (detail === null) {
      return;
    }
    try {
      const nextDataset = await fetchDataset(detail.datasetId);
      const evaluator = detail.evaluator;
      applyEvaluatorDefinition(evaluator);
      setSelectedTemplateId("");
      setTemplateNotice(null);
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
      window.setTimeout(
        () =>
          formRef.current?.scrollIntoView({
            behavior: "smooth",
            block: "start",
          }),
        0,
      );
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

  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Evaluation Workbench</p>
          <h1>Evaluation Workbench</h1>
          <p>
            Build a dataset revision, inspect candidate coverage, run an
            evaluator, and compare observed agent versions.
          </p>
        </div>
        <button
          className="button secondary compact"
          type="button"
          onClick={() => void loadEvaluations()}
          disabled={loading}
        >
          <RefreshCw size={14} />
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {error === null ? null : (
        <div className="data-error" role="alert">
          <CircleX size={15} />
          {error}
        </div>
      )}

      <section className="metrics-strip evaluation-kpis">
        <Metric
          icon={<FlaskConical size={16} />}
          label="Experiment runs"
          value={evaluations.length.toLocaleString()}
          detail="newest first"
        />
        <Metric
          icon={<Target size={16} />}
          label="Pass rate"
          value={percentage(detail)}
          detail="selected run"
        />
        <Metric
          icon={<ListChecks size={16} />}
          label="Candidate coverage"
          value={preflightCoverage(preflight, candidateSelections)}
          detail={
            preflightDetail(preflight, candidateSelections)
          }
        />
      </section>

      <section className="comparison-panel">
        <div className="comparison-controls">
          <div>
            <p className="eyebrow">Version comparison</p>
            <strong>Compare two completed runs</strong>
            <small>
              Dataset revision and evaluator version must match.
            </small>
          </div>
          <Field label="Baseline">
            <select
              value={baselineId}
              onChange={(event) => setBaselineId(event.target.value)}
            >
              <option value="">Select baseline</option>
              {evaluations
                .filter((evaluation) => evaluation.status === "completed")
                .map((evaluation) => (
                  <option
                    key={evaluation.evaluationId}
                    value={evaluation.evaluationId}
                  >
                    {evaluationVersionLabel(evaluation)} · {evaluation.evaluatorName}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Candidate">
            <select
              value={candidateId}
              onChange={(event) => setCandidateId(event.target.value)}
            >
              <option value="">Select candidate</option>
              {evaluations
                .filter((evaluation) => evaluation.status === "completed")
                .map((evaluation) => (
                  <option
                    key={evaluation.evaluationId}
                    value={evaluation.evaluationId}
                  >
                    {evaluationVersionLabel(evaluation)} · {evaluation.evaluatorName}
                  </option>
                ))}
            </select>
          </Field>
          <button
            className="button primary compact"
            type="button"
            onClick={() => void compare()}
            disabled={baselineId === "" || candidateId === ""}
          >
            Compare runs
          </button>
        </div>
        {comparison === null ? null : (
          <ComparisonResult
            comparison={comparison}
            onOpenTrace={onOpenTrace}
          />
        )}
      </section>

      <section className="entity-layout">
        <aside className="entity-sidebar">
          <div className="panel-heading">
            <div>
              <strong>Runs</strong>
              <small>Queued, running, and completed evaluations</small>
            </div>
          </div>
          <div className="entity-list">
            {evaluations.length === 0 ? (
              <p className="empty-copy">No evaluations have been started.</p>
            ) : (
              evaluations.map((evaluation) => (
                <button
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
                </button>
              ))
            )}
          </div>

          {canManage ? (
            <form
              className="entity-form compact-form evaluation-builder"
              ref={formRef}
              onSubmit={submit}
            >
              <div className="form-heading">
                <strong>Start experiment</strong>
                <small>Pin the data, evaluator, and candidate coverage</small>
              </div>
              <WorkbenchStep
                number="1"
                title="Dataset revision"
                detail="The immutable cases this experiment will score"
              />
              <Field label="Dataset">
                <select
                  value={datasetId}
                  onChange={(event) => setDatasetId(event.target.value)}
                  required
                >
                  <option value="">Select dataset</option>
                  {datasets.map((dataset) => (
                    <option key={dataset.datasetId} value={dataset.datasetId}>
                      {dataset.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Revision">
                <select
                  value={revisionId}
                  onChange={(event) => setRevisionId(event.target.value)}
                  required
                >
                  {(datasetDetail?.revisions ?? []).map((revision) => (
                    <option key={revision.revisionId} value={revision.revisionId}>
                      Revision {revision.revision} · {revision.itemCount} cases
                    </option>
                  ))}
                </select>
              </Field>
              <WorkbenchStep
                number="2"
                title="Evaluator"
                detail="A versioned rule that defines how outputs are scored"
              />
              <Field label="Saved evaluator">
                <select
                  value={selectedTemplateId}
                  onChange={(event) => {
                    const evaluatorId = event.target.value;
                    setSelectedTemplateId(evaluatorId);
                    const template = evaluatorTemplates.find(
                      (candidate) =>
                        candidate.evaluatorId === evaluatorId,
                    );
                    if (template !== undefined) {
                      applyEvaluatorDefinition(template.evaluator);
                      setTemplateNotice(
                        `Loaded ${template.evaluator.name} v${template.evaluator.version}`,
                      );
                    }
                  }}
                >
                  <option value="">Select saved evaluator</option>
                  {evaluatorTemplates.map((template) => (
                    <option
                      key={template.evaluatorId}
                      value={template.evaluatorId}
                    >
                      {template.evaluator.name} v{template.evaluator.version} ·{" "}
                      {template.evaluator.kind}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Evaluator name">
                <input
                  value={evaluatorName}
                  onChange={(event) => setEvaluatorName(event.target.value)}
                  required
                />
              </Field>
              <div className="entity-form-row">
                <Field label="Version">
                  <input
                    type="number"
                    min={1}
                    value={evaluatorVersion}
                    onChange={(event) =>
                      setEvaluatorVersion(event.target.value)
                    }
                    required
                  />
                </Field>
                <Field label="Rule">
                  <select
                    value={evaluatorKind}
                    onChange={(event) =>
                      setEvaluatorKind(
                        event.target.value as EvaluatorDefinition["kind"],
                      )
                    }
                  >
                    {EVALUATOR_OPTIONS.map((option) => (
                      <option
                        key={option.value}
                        value={option.value}
                        disabled={
                          option.value === "llm_judge" && !canJudge
                        }
                      >
                        {option.value === "llm_judge" && !canJudge
                          ? "LLM Judge (admin only)"
                          : option.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              {evaluatorKind === "llm_judge" ? (
                <>
                  <Field label="Judge model">
                    <input
                      value={judgeModel}
                      onChange={(event) => setJudgeModel(event.target.value)}
                      required
                    />
                  </Field>
                  <Field label="Rubric">
                    <textarea
                      value={judgeRubric}
                      onChange={(event) => setJudgeRubric(event.target.value)}
                      minLength={20}
                      maxLength={8000}
                      rows={4}
                      required
                    />
                  </Field>
                  <label className="judge-consent">
                    <input
                      type="checkbox"
                      checked={allowExternalContent}
                      onChange={(event) =>
                        setAllowExternalContent(event.target.checked)
                      }
                    />
                    <span>
                      Send this dataset input and candidate output to DeepSeek
                      for judging.
                    </span>
                  </label>
                </>
              ) : null}
              {evaluatorKind === "contains" ||
              evaluatorKind === "regex" ||
              evaluatorKind === "max_latency_ms" ||
              evaluatorKind === "max_cost_micros" ||
              evaluatorKind === "max_tool_errors" ? (
                <Field
                  label={
                    evaluatorKind === "regex"
                      ? "Pattern"
                      : evaluatorKind === "contains"
                        ? "Required text"
                        : "Threshold"
                  }
                >
                  <input
                    value={configValue}
                    onChange={(event) => setConfigValue(event.target.value)}
                    required
                  />
                </Field>
              ) : null}
              {canManage ? (
                <div className="evaluator-template-actions">
                  <button
                    className="button secondary compact"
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
                      ? "Saving template…"
                      : "Save evaluator version"}
                  </button>
                  {templateNotice === null ? null : (
                    <span>{templateNotice}</span>
                  )}
                </div>
              ) : null}
              <WorkbenchStep
                number="3"
                title="Candidate traces"
                detail="Observed runs matched by agent.eval.case_id"
              />
              <div className="entity-form-row">
                <Field label="Application">
                  <input
                    value={appName}
                    onChange={(event) => setAppName(event.target.value)}
                    placeholder="Any application"
                  />
                </Field>
                <Field label="Prompt version">
                  <input
                    value={promptVersion}
                    onChange={(event) => setPromptVersion(event.target.value)}
                    placeholder="Candidate version"
                  />
                </Field>
              </div>
              <Field label="Service version">
                <input
                  value={serviceVersion}
                  onChange={(event) => setServiceVersion(event.target.value)}
                  placeholder="Any service version"
                />
              </Field>
              <div className="entity-form-row">
                <Field label="Environment">
                  <select
                    value={environment}
                    onChange={(event) => setEnvironment(event.target.value)}
                  >
                    <option value="all">All environments</option>
                    <option value="test">Test</option>
                    <option value="dev">Development</option>
                    <option value="staging">Staging</option>
                    <option value="prod">Production</option>
                  </select>
                </Field>
                <Field label="Time window">
                  <select
                    value={timeRange}
                    onChange={(event) => setTimeRange(event.target.value)}
                  >
                    <option value="24">Last 24 hours</option>
                    <option value="168">Last 7 days</option>
                    <option value="720">Last 30 days</option>
                  </select>
                </Field>
              </div>
              <CandidatePreflight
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
              <button
                className="button primary compact"
                type="submit"
                disabled={
                  submitting ||
                  preflight === null ||
                  preflightLoading ||
                  unresolvedCases.length > 0 ||
                  (evaluatorKind === "llm_judge" &&
                    (!allowExternalContent || judgeRubric.trim().length < 20))
                }
              >
                <Play size={14} />
                {unresolvedCases.length === 0
                  ? "Start experiment"
                  : `Resolve ${unresolvedCases.length} ambiguous case${
                      unresolvedCases.length === 1 ? "" : "s"
                    }`}
              </button>
            </form>
          ) : (
            <p className="permission-note">
              Reviewer access is required to start evaluations.
            </p>
          )}
        </aside>

        <div className="entity-main">
          {detail === null ? (
            <div className="entity-empty">
              <FlaskConical size={22} />
              <strong>Select an evaluation run</strong>
              <span>Results include coverage, score, and per-case reasons.</span>
            </div>
          ) : (
            <>
              <div className="entity-header">
                <div>
                  <p className="eyebrow">Evaluation</p>
                  <h2>{detail.evaluatorName}</h2>
                  <p>
                    {detail.datasetName} · revision {detail.datasetRevision} ·{" "}
                    {detail.evaluatorKind}
                  </p>
                </div>
                <div className="evaluation-header-actions">
                  {canManage ? (
                    <button
                      className="button secondary compact"
                      type="button"
                      onClick={() => void reuseConfiguration()}
                    >
                      <CopyPlus size={13} />
                      Reuse configuration
                    </button>
                  ) : null}
                  <StatusBadge status={detail.status} />
                </div>
              </div>

              <div className="evaluation-summary-grid">
                <SummaryValue
                  label="Passed"
                  value={`${detail.passedCases}/${detail.scoredCases}`}
                />
                <SummaryValue
                  label="Average score"
                  value={
                    detail.averageScore === null
                      ? "—"
                      : detail.averageScore.toFixed(2)
                  }
                />
                <SummaryValue
                  label="Missing"
                  value={detail.missingCases.toLocaleString()}
                />
                <SummaryValue
                  label="Unscorable"
                  value={detail.unscorableCases.toLocaleString()}
                />
                <SummaryValue
                  label="Errors"
                  value={detail.erroredCases.toLocaleString()}
                />
              </div>

              {detail.status === "queued" || detail.status === "running" ? (
                <div className="evaluation-progress">
                  <Clock3 size={15} />
                  Worker is processing {detail.totalCases} cases.
                  <button
                    className="button secondary compact"
                    type="button"
                    onClick={() => void cancel()}
                  >
                    <Square size={12} />
                    Cancel
                  </button>
                </div>
              ) : null}

              <section className="entity-table">
                <div className="panel-heading">
                  <div>
                    <strong>Case results</strong>
                    <small>
                      {detail.cases.length} dataset cases · candidate{" "}
                      {evaluationVersionLabel(detail)}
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
                            "No matching candidate trace"}
                          {evaluationCase.judgeCall === null
                            ? ""
                            : ` · ${evaluationCase.judgeCall.model} · ${evaluationCase.judgeCall.status}`}
                        </small>
                      </div>
                      <StatusBadge status={evaluationCase.status} />
                      <span>
                        {evaluationCase.reason ??
                          evaluationCase.error ??
                          "Waiting for result"}
                      </span>
                      <strong>
                        {evaluationCase.score === null
                          ? "—"
                          : evaluationCase.score.toFixed(2)}
                      </strong>
                      <div className="evaluation-case-actions">
                        {evaluationCase.candidateTraceId === null ? null : (
                          <button
                            className="case-action"
                            type="button"
                            onClick={() =>
                              onOpenTrace(
                                evaluationCase.candidateTraceId as string,
                              )
                            }
                          >
                            Open candidate trace
                          </button>
                        )}
                        <button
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
                          Open dataset item
                        </button>
                        {evaluationCase.judgeCall === null ||
                        (evaluationCase.judgeCall.promptContentRef === null &&
                          evaluationCase.judgeCall.responseContentRef ===
                            null) ? null : (
                          <button
                            className="case-action audit"
                            type="button"
                            onClick={() => setAuditCase(evaluationCase)}
                          >
                            <ShieldCheck size={12} />
                            Judge audit
                          </button>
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
    <div
      className="dataset-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <section
        className="dataset-dialog judge-audit-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="judge-audit-title"
      >
        <header className="dataset-dialog-header">
          <div>
            <span className="dataset-dialog-icon">
              <ShieldCheck size={17} />
            </span>
            <div>
              <h2 id="judge-audit-title">Judge audit · {caseId}</h2>
              <p>
                {judgeCall.provider} · {judgeCall.model} ·{" "}
                {judgeCall.status} · {judgeCall.inputTokens ?? "—"} input tokens
                · {judgeCall.outputTokens ?? "—"} output tokens
              </p>
            </div>
          </div>
          <button
            className="icon-button"
            type="button"
            aria-label="Close Judge audit"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </header>
        <div className="dataset-content-grid judge-audit-grid">
          <AuditPanel
            icon={<FileText size={14} />}
            label="Judge prompt"
            content={prompt}
            loading={loading}
          />
          <AuditPanel
            icon={<ListChecks size={14} />}
            label="Judge response"
            content={response}
            loading={loading}
          />
        </div>
      </section>
    </div>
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
  return (
    <article className="dataset-content-panel">
      <header>
        {icon}
        <strong>{label}</strong>
      </header>
      {loading ? (
        <p className="dataset-content-state">Loading audit content…</p>
      ) : content.error !== null ? (
        <p className="dataset-content-error">
          <CircleX size={13} />
          {content.error}
        </p>
      ) : content.text === null ? (
        <p className="dataset-content-state">
          No audit content reference is available.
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
  requireExternalConsent = true,
}: {
  name: string;
  version: string;
  kind: EvaluatorDefinition["kind"];
  configValue: string;
  judgeModel: string;
  judgeRubric: string;
  allowExternalContent: boolean;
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
      return { ...base, kind, config: { value: Number(configValue) } };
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
      return String(evaluator.config.value);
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
    <span className={`evaluation-status ${status}`}>
      {status.replace("_", " ")}
    </span>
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
          label="Pass rate"
          baseline={baselineRate}
          candidate={candidateRate}
          delta={candidateRate - baselineRate}
          suffix=" pts"
        />
        <ComparisonDelta
          label="Average score"
          baseline={comparison.baseline.averageScore}
          candidate={comparison.candidate.averageScore}
          delta={difference(
            comparison.baseline.averageScore,
            comparison.candidate.averageScore,
          )}
        />
        <ComparisonDelta
          label="Average cost"
          baseline={comparison.baseline.averageCostMicros}
          candidate={comparison.candidate.averageCostMicros}
          delta={difference(
            comparison.baseline.averageCostMicros,
            comparison.candidate.averageCostMicros,
          )}
          format="cost"
        />
        <ComparisonDelta
          label="P95 latency"
          baseline={comparison.baseline.p95LatencyMs}
          candidate={comparison.candidate.p95LatencyMs}
          delta={difference(
            comparison.baseline.p95LatencyMs,
            comparison.candidate.p95LatencyMs,
          )}
          format="duration"
        />
        <div>
          <span>Paired cases</span>
          <strong>{comparison.pairedCases}</strong>
          <small>
            {comparison.baselineOnlyCases} baseline only ·{" "}
            {comparison.candidateOnlyCases} candidate only
          </small>
        </div>
      </div>
      <div className="comparison-outcomes">
        <div>
          <span>Newly passing</span>
          <strong>{newlyPassing}</strong>
        </div>
        <div>
          <span>Newly failing</span>
          <strong>{newlyFailing}</strong>
        </div>
        <div>
          <span>Improved cases</span>
          <strong>{improved}</strong>
        </div>
        <div>
          <span>Regressed cases</span>
          <strong>{regressed}</strong>
        </div>
      </div>
      <div className="comparison-cases">
        <div className="comparison-case-heading">
          <span>Case</span>
          <span>Baseline</span>
          <span>Candidate</span>
          <span>Δ score</span>
          <span>Δ latency</span>
          <span>Δ cost</span>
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
  if (result === null) {
    return <span>—</span>;
  }
  const label =
    result.score === null ? result.status : result.score.toFixed(2);
  return result.candidateTraceId === null ? (
    <span>{label}</span>
  ) : (
    <button
      className="comparison-case-trace"
      type="button"
      title="Open candidate trace"
      onClick={() => onOpenTrace(result.candidateTraceId as string)}
    >
      {label}
    </button>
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
  const versions = [
    evaluation.candidatePromptVersion === null
      ? null
      : `prompt ${evaluation.candidatePromptVersion}`,
    evaluation.candidateServiceVersion === null
      ? null
      : `service ${evaluation.candidateServiceVersion}`,
  ].filter((value): value is string => value !== null);
  return versions.length === 0 ? "Any version" : versions.join(" · ");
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
  preflight,
  loading,
  error,
  selections,
  onSelect,
}: {
  preflight: EvaluationPreflight | null;
  loading: boolean;
  error: string | null;
  selections: Record<string, string>;
  onSelect: (caseId: string, traceId: string) => void;
}) {
  if (loading) {
    return (
      <section className="candidate-preflight pending">
        <RefreshCw className="spin" size={15} />
        <div>
          <strong>Checking candidate coverage</strong>
          <span>Matching sealed traces by eval case ID and selector.</span>
        </div>
      </section>
    );
  }
  if (error !== null) {
    return (
      <section className="candidate-preflight failed">
        <CircleX size={15} />
        <div>
          <strong>Coverage check failed</strong>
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
          <strong>Coverage will appear here</strong>
          <span>Select a dataset revision to start the preflight.</span>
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
          <strong>Coverage preflight</strong>
          <small>This exact match is pinned when the experiment starts.</small>
        </div>
        <span
          className={coverageReady ? "ready" : "attention"}
        >
          {coveragePercent}% covered
        </span>
      </header>
      <div className="preflight-counts">
        <div>
          <span>Ready</span>
          <strong>{preflight.readyCases + resolvedAmbiguous}</strong>
        </div>
        <div>
          <span>Ambiguous</span>
          <strong>{preflight.ambiguousCases - resolvedAmbiguous}</strong>
        </div>
        <div>
          <span>Missing</span>
          <strong>{preflight.missingCases}</strong>
        </div>
        <div>
          <span>Total</span>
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
                    ? "No sealed trace matched this case"
                    : evaluationCase.status === "ambiguous"
                      ? `${evaluationCase.candidates.length} candidate traces matched`
                      : "One candidate trace matched"}
                </small>
              </div>
              {evaluationCase.status === "ambiguous" ? (
                <select
                  aria-label={`Select candidate trace for ${evaluationCase.caseId}`}
                  value={selectedTraceId ?? ""}
                  onChange={(event) =>
                    onSelect(evaluationCase.caseId, event.target.value)
                  }
                >
                  <option value="">Select candidate</option>
                  {evaluationCase.candidates.map((candidate) => (
                    <option key={candidate.traceId} value={candidate.traceId}>
                      {candidateLabel(candidate)}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="preflight-candidate">
                  {onlyCandidate === undefined
                    ? "Missing"
                    : candidateLabel(onlyCandidate)}
                </span>
              )}
              {visibleCandidate !== undefined &&
              !visibleCandidate.outputAvailable ? (
                <small className="preflight-warning">
                  Output content is unavailable; this case may be unscorable.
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
  return (
    <section className="evaluator-trial">
      <header>
        <div>
          <strong>Evaluator trial</strong>
          <small>
            Score one selected case before running the full experiment.
          </small>
        </div>
        <Play size={14} />
      </header>
      {judgeSelected ? (
        <p className="evaluator-trial-note">
          LLM Judge validation requires a full evaluation run.
        </p>
      ) : cases.length === 0 ? (
        <p className="evaluator-trial-note">
          Resolve candidate coverage to enable a trial.
        </p>
      ) : (
        <div className="evaluator-trial-controls">
          <label className="entity-field">
            <span>Trial case</span>
            <select
              value={caseId}
              onChange={(event) => onCase(event.target.value)}
            >
              {cases.map((evaluationCase) => (
                <option
                  key={evaluationCase.datasetItemId}
                  value={evaluationCase.caseId}
                >
                  {evaluationCase.caseId}
                </option>
              ))}
            </select>
          </label>
          <button
            className="button secondary compact"
            type="button"
            onClick={onRun}
            disabled={!available || loading}
          >
            <Play size={13} />
            {loading ? "Testing…" : "Test evaluator"}
          </button>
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
                ? "Unscorable"
                : result.pass
                  ? "Pass"
                  : "Fail"}
            </strong>
            <span>{result.caseId}</span>
          </div>
          <p>{result.reason}</p>
          <div className="evaluator-trial-metrics">
            <span>
              Score{" "}
              {result.score === null ? "—" : result.score.toFixed(2)}
            </span>
            <span>
              Latency {formatMetric(result.latencyMs, "duration")}
            </span>
            <span>Cost {formatMetric(result.costMicros, "cost")}</span>
            <span>
              Tool errors {result.toolErrorCount ?? "—"}
            </span>
          </div>
          {result.candidateOutputPreview === null &&
          result.expectedOutputPreview === null ? null : (
            <details>
              <summary>Inspect trial inputs</summary>
              <div className="evaluator-trial-content">
                <div>
                  <span>Expected output</span>
                  <pre>{result.expectedOutputPreview ?? "Not captured"}</pre>
                </div>
                <div>
                  <span>Candidate output</span>
                  <pre>{result.candidateOutputPreview ?? "Not captured"}</pre>
                </div>
              </div>
            </details>
          )}
        </div>
      )}
    </section>
  );
}

function candidateLabel(
  candidate: EvaluationPreflight["cases"][number]["candidates"][number],
): string {
  const version =
    candidate.serviceVersion ?? candidate.promptVersion ?? "unversioned";
  const startedAt =
    candidate.startedAt === null
      ? "unknown time"
      : new Date(candidate.startedAt).toLocaleString();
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
    <label className="entity-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function percentage(detail: EvaluationDetail | null): string {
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
): string {
  if (preflight === null) {
    return "choose a revision";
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
    ? `${preflight.readyCases + resolvedAmbiguous} ready · ${preflight.missingCases} missing`
    : `${preflight.readyCases + resolvedAmbiguous} ready · ${unresolved} unresolved`;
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
