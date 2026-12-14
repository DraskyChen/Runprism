import {
  ENUMS,
  SCHEMA_VERSION,
  type ContentRecorded,
  type RunStatus,
  type SpanType,
  type TraceIngestState,
} from "./generated.js";

export * from "./generated.js";
export { DEFAULT_PROJECT_ID } from "./projects.js";
export type {
  AlertComparison,
  AlertEvent,
  AlertEventState,
  AlertMetric,
  AlertNotificationConfig,
  AlertNotificationConfigUpdateRequest,
  AlertNotificationStatus,
  AlertOverview,
  AlertRule,
  AlertRuleCreateRequest,
  AlertRuleUpdateRequest,
  ApiErrorResponse,
  CandidateReason,
  CaptureMode,
  DatasetCreateRequest,
  DatasetDetail,
  DatasetItem,
  DatasetItemDraft,
  DatasetRevisionCreateRequest,
  DatasetRevisionDetail,
  DatasetRevisionChangeKind,
  DatasetRevisionDiff,
  DatasetRevisionDiffItem,
  DatasetRevisionImportRequest,
  DatasetRevisionImportTarget,
  DatasetRevisionSummary,
  DatasetSummary,
  EvaluationCaseResult,
  EvaluationCaseStatus,
  EvaluationCandidateSelection,
  EvaluationComparison,
  EvaluationComparisonCase,
  EvaluationCreateRequest,
  EvaluationDetail,
  EvaluationAutomation,
  EvaluationAutomationBackfillRequest,
  EvaluationAutomationBackfillResponse,
  EvaluationAutomationCreateRequest,
  EvaluationAutomationMode,
  EvaluationAutomationPreviewRequest,
  EvaluationAutomationPreviewResponse,
  EvaluationAutomationSelector,
  EvaluationAutomationStats,
  EvaluationDeepReviewRule,
  EvaluationDeepReviewRuleCreateRequest,
  EvaluationExecutionSummary,
  EvaluationSpanSelector,
  EvaluationPreflight,
  EvaluationPreflightCandidate,
  EvaluationPreflightCase,
  EvaluationPreflightCaseStatus,
  EvaluationPreflightRequest,
  EvaluationStatus,
  EvaluationSummary,
  EvaluationTraceSelector,
  EvaluationTrialRequest,
  EvaluationTrialResult,
  EvaluatorCalibration,
  EvaluatorCalibrationSample,
  EvaluatorDefinition,
  EvaluatorTemplate,
  EvaluatorTemplateCreateRequest,
  ExperimentCreateRequest,
  ExperimentCaseComparison,
  ExperimentCaseComparisonResult,
  ExperimentComparison,
  ExperimentDetail,
  ExperimentScoreComparison,
  ExperimentStatus,
  ExperimentSummary,
  FeedbackItem,
  FeedbackWriteRequest,
  FeedbackWriteResponse,
  HealthResponse,
  HumanRole,
  HumanReviewJudgment,
  HumanReviewJudgmentRequest,
  IngestHealthResponse,
  MeResponse,
  MetricsBreakdownQuery,
  MetricsBreakdownResponse,
  MetricsBreakdownRow,
  MetricsDimension,
  MetricsGranularity,
  MetricsOverviewResponse,
  MetricsPoint,
  MetricsQuery,
  MetricsScope,
  MetricsStatusCounts,
  MetricsSummary,
  ObservedPromptVersion,
  PromptRegistryResponse,
  PromptRegistryEvent,
  PromptRegistryEventType,
  PromptRegistryGroup,
  PromptRegistryStatus,
  PromptVersionCreateRequest,
  PromptVersionDetail,
  PromptVersionSummary,
  ProjectCreateRequest,
  ProjectCapturePolicy,
  ProjectCapturePolicyUpdateRequest,
  ProjectSummary,
  ProjectTokenIssueRequest,
  ProjectTokenIssueResponse,
  ProjectTokenScope,
  ProjectTokenSummary,
  PromptSnapshotSummary,
  PromptDiffLine,
  PromptVersionComparison,
  SignedProjectCapturePolicy,
  ScoreConfig,
  ScoreConfigCreateRequest,
  ScoreDataType,
  PromptVersionUpdateRequest,
  ReviewIssueArea,
  ReviewItem,
  ReviewState,
  ReviewStatus,
  ReviewWriteRequest,
  SessionDetail,
  SessionListQuery,
  SessionListResponse,
  SessionSummary,
  SessionStatusCounts,
  JudgeCallSummary,
  AgentTrajectoryStep,
  LlmJudgeDefinition,
  RuleEvaluatorDefinition,
  TraceDetail,
  TraceCandidate,
  TraceCandidateCounts,
  TraceCandidateFilter,
  TraceCandidateListQuery,
  TraceCandidateActionResponse,
  TraceCandidateDismissRequest,
  TraceCandidateListResponse,
  TraceListItem,
  TraceListQuery,
  TraceListResponse,
  TraceScore,
  TraceEvaluationExecution,
  TraceSpan,
} from "./api.js";
export type {
  CanonicalSpan,
  CanonicalSpanEvent,
  ContentObject,
  ContentUploadRequest,
  ContentUploadResponse,
  TraceProjection,
} from "./models.js";

const SPAN_TYPE_SET = new Set<string>(ENUMS.spanType);
const RUN_STATUS_SET = new Set<string>(ENUMS.runStatus);
const CONTENT_RECORDED_SET = new Set<string>(ENUMS.contentRecorded);
const TRACE_INGEST_STATE_SET = new Set<string>(ENUMS.traceIngestState);

export function isSpanType(value: string): value is SpanType {
  return SPAN_TYPE_SET.has(value);
}

export function isRunStatus(value: string): value is RunStatus {
  return RUN_STATUS_SET.has(value);
}

export function isContentRecorded(value: string): value is ContentRecorded {
  return CONTENT_RECORDED_SET.has(value);
}

export function isTraceIngestState(value: string): value is TraceIngestState {
  return TRACE_INGEST_STATE_SET.has(value);
}

export function assertSupportedSchemaVersion(version: string): void {
  const [supportedMajor] = SCHEMA_VERSION.split(".");
  const [actualMajor] = version.split(".");
  if (supportedMajor !== actualMajor) {
    throw new Error(
      `Unsupported Runprism schema major version ${version}; expected ${supportedMajor}.x`,
    );
  }
}

