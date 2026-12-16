import type {
  Environment,
  FeedbackType,
  RunStatus,
  SpanType,
  TraceIngestState,
} from "./generated.js";

export type HumanRole = "viewer" | "reviewer" | "admin";
export type ReviewStatus = "open" | "resolved" | "ignored";
export type ReviewState = "unreviewed" | ReviewStatus;
export type ReviewIssueArea =
  | "prompt"
  | "model"
  | "tool"
  | "retrieval"
  | "data"
  | "infrastructure"
  | "other";

export interface TraceListQuery {
  credentialKind?: "project_token" | "browser";
  search?: string;
  status?: string;
  environment?: string;
  startedAfter?: string;
  startedBefore?: string;
  appName?: string;
  taskType?: string;
  model?: string;
  promptVersion?: string;
  evalCaseId?: string;
  serviceVersion?: string;
  hasErrors?: "true" | "false";
  reviewStatus?: string;
  cursor?: string;
  limit?: number;
}

export interface TraceListItem {
  credentialKind?: "project_token" | "browser";
  usageMissingCount?: number;
  traceId: string;
  runName: string;
  userId?: string | null;
  sessionId: string | null;
  appName: string | null;
  serviceVersion: string | null;
  taskType: string | null;
  model: string | null;
  promptVersion: string | null;
  evalCaseId: string | null;
  environment: Environment | null;
  runStatus: RunStatus | null;
  latencyMs: number | null;
  costMicros: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  stepCount: number | null;
  toolErrorCount: number | null;
  inputSummary?: string | null;
  outputSummary?: string | null;
  reviewStatus: ReviewState;
  startedAt: string | null;
  ingestState: TraceIngestState;
}

export interface TraceSpan {
  spanId: string;
  parentSpanId: string | null;
  name: string;
  spanType: SpanType;
  spanSubtype: string | null;
  serviceName: string | null;
  startTime: string;
  endTime: string;
  durationMs: number;
  status: "UNSET" | "OK" | "ERROR";
  errorType: string | null;
  errorCategory: string | null;
  attributes: Record<string, unknown>;
  resourceAttributes: Record<string, unknown>;
  inputTokens: number | null;
  outputTokens: number | null;
  costMicros: number | null;
  inputContentRef: string | null;
  outputContentRef: string | null;
}

export interface TraceDetail extends TraceListItem {
  stopReason: string | null;
  spans: TraceSpan[];
  scores: TraceScore[];
  evaluationExecutions: TraceEvaluationExecution[];
  feedback: FeedbackItem[];
  reviews: ReviewItem[];
}

export interface TraceEvaluationExecution {
  executionId: string;
  spanId: string | null;
  evaluatorName: string;
  evaluatorVersion: number;
  trigger: "online" | "backfill" | "deep_review";
  status: "pending" | "running" | "completed" | "unscorable" | "failed";
  score: number | null;
  passed: boolean | null;
  reason: string | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface TraceScore {
  scoreId: string;
  traceId: string;
  spanId: string | null;
  name: string;
  value: Record<string, unknown>;
  source: string;
  evaluatorVersion: string;
  comment: string | null;
  evaluationAutomationId: string | null;
  createdAt: string;
}

export interface TraceListResponse {
  items: TraceListItem[];
  nextCursor: string | null;
}

export interface SessionStatusCounts {
  unknown: number;
  success: number;
  failed: number;
  partial: number;
  cancelled: number;
  timeout: number;
}

export interface SessionSummary {
  sessionId: string;
  userId?: string | null;
  traceCount: number;
  firstStartedAt: string | null;
  lastEndedAt: string | null;
  durationMs: number | null;
  totalCostMicros: number;
  inputTokens: number;
  outputTokens: number;
  toolErrorCount: number;
  statusCounts: SessionStatusCounts;
  appNames: string[];
}

export interface SessionDetail extends SessionSummary {
  runs: TraceListItem[];
}

export interface SessionListQuery {
  search?: string;
  startedAfter?: string;
  runStatus?: RunStatus;
  appName?: string;
  hasToolErrors?: "true" | "false";
  limit?: number;
}

export interface SessionListResponse {
  windowHours: number;
  generatedAt: string;
  items: SessionSummary[];
}

export type PromptRegistryStatus = "active" | "deprecated";

export interface PromptVersionSummary {
  promptVersion: string;
  name: string;
  owner: string | null;
  description: string | null;
  status: PromptRegistryStatus;
  traceCount: number;
  datasetCount: number;
  evaluationCount: number;
  promptSnapshotId: string | null;
  contentHash: string | null;
  contentAvailable: boolean;
  lastSeenAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ObservedPromptVersion {
  promptVersion: string;
  traceCount: number;
  lastSeenAt: string | null;
}

export interface PromptRegistryGroup {
  name: string;
  owner: string | null;
  activeVersion: string | null;
  versions: PromptVersionSummary[];
  updatedAt: string;
}

export interface PromptRegistryResponse {
  entries: PromptVersionSummary[];
  groups: PromptRegistryGroup[];
  observedUnregistered: ObservedPromptVersion[];
}

export interface PromptVersionCreateRequest {
  promptVersion: string;
  name?: string;
  owner?: string;
  description?: string;
  status?: PromptRegistryStatus;
  content?: string;
}

export interface PromptVersionUpdateRequest {
  name?: string;
  owner?: string | null;
  description?: string | null;
  status?: PromptRegistryStatus;
}

export type PromptRegistryEventType = "created" | "updated";

export interface PromptRegistryEvent {
  eventId: string;
  promptVersion: string;
  eventType: PromptRegistryEventType;
  actor: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  createdAt: string;
}

export interface PromptVersionDetail {
  prompt: PromptVersionSummary;
  content: string | null;
  history: PromptRegistryEvent[];
}

export interface PromptDiffLine {
  kind: "equal" | "added" | "removed";
  text: string;
}

export interface PromptVersionComparison {
  baseline: PromptVersionSummary;
  candidate: PromptVersionSummary;
  diff: PromptDiffLine[];
}

export type CandidateReason =
  | "negative_feedback"
  | "review_open"
  | "runtime_failure"
  | "evaluation_failed"
  | "evaluation_blocked";

export interface TraceCandidate extends TraceListItem {
  reasons: CandidateReason[];
  feedbackTypes: FeedbackType[];
  reviewIssueArea: ReviewIssueArea | null;
  evaluationFailureCount: number;
  evaluationBlockedCount: number;
  datasetCount: number;
  datasetEligible: boolean;
  dismissedAt: string | null;
  dismissedBy: string | null;
}

export interface TraceCandidateCounts {
  active: number;
  negativeFeedback: number;
  reviewOpen: number;
  runtimeFailure: number;
  evaluationFailed: number;
  evaluationBlocked: number;
  dismissed: number;
}

export type TraceCandidateFilter =
  | "active"
  | CandidateReason
  | "dismissed";

export interface TraceCandidateListQuery {
  filter?: TraceCandidateFilter;
  search?: string;
  startedAfter?: string;
  startedBefore?: string;
  environment?: string;
  appName?: string;
  serviceVersion?: string;
  cursor?: string;
  limit?: number;
}

export interface TraceCandidateListResponse {
  windowHours: number;
  startedAfter?: string;
  startedBefore?: string | null;
  generatedAt: string;
  counts: TraceCandidateCounts;
  total: number;
  items: TraceCandidate[];
  nextCursor: string | null;
}

export interface TraceCandidateDismissRequest {
  reason?: string;
}

export interface TraceCandidateActionResponse {
  traceId: string;
  dismissed: boolean;
}

export interface FeedbackItem {
  credentialKind?: "project_token" | "browser";
  feedbackId: string;
  traceId: string;
  spanId: string | null;
  eventId: string;
  type: FeedbackType;
  actorRef: string | null;
  comment: string | null;
  createdAt: string;
}

export interface FeedbackWriteRequest {
  traceId: string;
  spanId?: string;
  eventId: string;
  type: FeedbackType;
  actorRef?: string;
  comment?: string;
}

export interface FeedbackWriteResponse {
  feedback: FeedbackItem;
  created: boolean;
}

export interface ReviewItem {
  reviewId: string;
  traceId: string;
  reviewerSubject: string;
  reviewerName: string;
  status: ReviewStatus;
  issueArea: ReviewIssueArea | null;
  comment: string | null;
  humanJudgment: HumanReviewJudgment | null;
  createdAt: string;
}

export interface HumanReviewJudgment {
  scoreId: string;
  evaluatorVersionId: string;
  evaluatorName: string;
  evaluatorVersion: number;
  scoreConfigId: string | null;
  score: number;
  passed: boolean;
}

export interface HumanReviewJudgmentRequest {
  evaluatorVersionId: string;
  score: number;
}

export interface ReviewWriteRequest {
  status: ReviewStatus;
  issueArea?: ReviewIssueArea;
  comment?: string;
  humanJudgment?: HumanReviewJudgmentRequest;
}

export interface MeResponse {
  subject: string;
  displayName: string;
  email: string | null;
  avatarUrl?: string | null;
  role: HumanRole;
  canViewContent: boolean;
  canReview: boolean;
}

export interface ProjectSummary {
  projectId: string;
  slug: string;
  name: string;
  createdAt: string;
}

export interface ProjectCreateRequest {
  slug: string;
  name: string;
}

export type ProjectTokenScope =
  | "ingest"
  | "datasets:read"
  | "datasets:content:read"
  | "experiments:run";

export interface ProjectTokenSummary {
  tokenId: string;
  name: string;
  scopes: ProjectTokenScope[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface ProjectTokenIssueRequest {
  name: string;
  scopes?: ProjectTokenScope[];
}

export interface ProjectTokenIssueResponse extends ProjectTokenSummary {
  token: string;
}

export type CaptureMode = "full" | "metadata_only";

export interface ProjectCapturePolicy {
  projectId: string;
  environment: "prod" | "staging" | "dev" | "test";
  captureMode: CaptureMode;
  sampleRate: number;
  version: number;
  updatedAt: string;
}

export interface ProjectCapturePolicyUpdateRequest {
  projectId: string;
  environment: ProjectCapturePolicy["environment"];
  captureMode: CaptureMode;
  sampleRate: number;
}

export interface SignedProjectCapturePolicy {
  policy: ProjectCapturePolicy;
  signedConfig: string;
  environmentVariable: string;
}

export interface IngestHealthResponse {
  windowHours: number;
  generatedAt: string;
  batches: {
    total: number;
    accepted: number;
    partial: number;
    failed: number;
    acceptedSpans: number;
    rejectedSpans: number;
  };
  rejectsByReason: Array<{
    reason: string;
    count: number;
  }>;
  aggregation: {
    pending: number;
    processing: number;
    failed: number;
    oldestPendingAt: string | null;
  };
  content: {
    available: number;
    unavailable: number;
    expired: number;
  };
}

export type MetricsGranularity = "hour" | "six_hour" | "day";
export type MetricsDimension =
  | "app"
  | "model"
  | "taskType"
  | "promptVersion"
  | "serviceVersion";

export interface MetricsQuery {
  startedAfter?: string;
  startedBefore?: string;
  environment?: string;
  appName?: string;
  taskType?: string;
  model?: string;
  promptVersion?: string;
  serviceVersion?: string;
}

export interface MetricsStatusCounts {
  unknown: number;
  success: number;
  failed: number;
  partial: number;
  cancelled: number;
  timeout: number;
}

export interface MetricsSummary {
  traceCount: number;
  finalizedTraceCount: number;
  statusCounts: MetricsStatusCounts;
  successRate: number | null;
  failureRate: number | null;
  costMicros: number;
  inputTokens: number;
  outputTokens: number;
  toolErrorRate: number | null;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  negativeFeedbackTraceCount: number;
  negativeFeedbackRate: number | null;
  onlineEvaluationCount: number;
  passedEvaluationCount: number;
  onlineEvaluationPassRate: number | null;
  averageScore: number | null;
  estimatedPercentiles: true;
}

export interface MetricsPoint extends MetricsSummary {
  bucketStart: string;
  bucketEnd: string;
}

export interface MetricsScope {
  startedAfter: string;
  startedBefore: string;
  granularity: MetricsGranularity;
  generatedAt: string;
  dataThrough: string | null;
}

export interface MetricsEvaluatorQuality {
  evaluatorVersionId: string;
  evaluatorName: string;
  evaluatorVersion: number;
  evaluatedTraceCount: number;
  scoredCount: number;
  passedCount: number;
  failedCount: number;
  unscorableCount: number;
  passRate: number | null;
  averageScore: number | null;
  sampleCoverage: number | null;
}

export interface MetricsOverviewResponse {
  scope: MetricsScope;
  summary: MetricsSummary;
  series: MetricsPoint[];
  unpricedLlmCallCount?: number;
  usageMissingCallCount?: number;
  evaluatorQuality?: MetricsEvaluatorQuality[];
}

export interface MetricsBreakdownQuery extends MetricsQuery {
  dimension?: MetricsDimension;
  limit?: number;
}

export interface MetricsBreakdownRow {
  value: string;
  traceCount: number;
  costMicros: number;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  toolErrorRate: number | null;
  successRate: number | null;
  negativeFeedbackRate: number | null;
  onlineEvaluationPassRate: number | null;
  averageScore: number | null;
  traceShare: number;
}

export interface MetricsBreakdownResponse {
  scope: MetricsScope;
  dimension: MetricsDimension;
  items: MetricsBreakdownRow[];
}

export interface DatasetSummary {
  datasetId: string;
  name: string;
  description: string | null;
  metadata: Record<string, unknown>;
  inputSchema: Record<string, unknown> | null;
  expectedOutputSchema: Record<string, unknown> | null;
  latestRevision: number | null;
  itemCount: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface DatasetRevisionSummary {
  revisionId: string;
  datasetId: string;
  revision: number;
  itemCount: number;
  note: string | null;
  createdBy: string;
  createdAt: string;
}

export interface DatasetItem {
  itemId: string;
  caseId: string;
  sourceTraceId: string;
  appName: string | null;
  promptVersion: string | null;
  taskType: string | null;
  model: string | null;
  environment: Environment | null;
  runStatus: RunStatus | null;
  sourceStartedAt: string | null;
  inputContentRef: string;
  baselineOutputContentRef: string;
  expectedOutputContentRef: string | null;
  expectedBehavior: string | null;
  tags: string[];
}

export interface DatasetDetail extends DatasetSummary {
  revisions: DatasetRevisionSummary[];
}

export interface DatasetRevisionDetail extends DatasetRevisionSummary {
  items: DatasetItem[];
}

export type DatasetRevisionChangeKind =
  | "case_metadata"
  | "input_content"
  | "baseline_output"
  | "expected_output"
  | "expected_behavior"
  | "tags";

export interface DatasetRevisionDiffItem {
  caseId: string;
  status: "added" | "removed" | "changed" | "unchanged";
  changes: DatasetRevisionChangeKind[];
  baseline: DatasetItem | null;
  candidate: DatasetItem | null;
}

export interface DatasetRevisionDiff {
  datasetId: string;
  baseline: DatasetRevisionSummary;
  candidate: DatasetRevisionSummary;
  addedCount: number;
  removedCount: number;
  changedCount: number;
  unchangedCount: number;
  items: DatasetRevisionDiffItem[];
}

export interface DatasetCreateRequest {
  name: string;
  description?: string;
  metadata?: Record<string, unknown>;
  inputSchema?: Record<string, unknown>;
  expectedOutputSchema?: Record<string, unknown>;
}

export interface DatasetItemDraft {
  traceId?: string;
  sourceRevisionItemId?: string;
  caseId?: string;
  expectedOutput?: string | null;
  expectedBehavior?: string | null;
  tags?: string[];
}

export interface DatasetRevisionCreateRequest {
  baseRevisionId?: string;
  note?: string;
  items: DatasetItemDraft[];
}

export type DatasetRevisionImportTarget =
  | {
      kind: "existing";
      datasetId: string;
    }
  | {
      kind: "new";
      name: string;
      description?: string;
      metadata?: Record<string, unknown>;
      inputSchema?: Record<string, unknown>;
      expectedOutputSchema?: Record<string, unknown>;
    };

export interface DatasetRevisionImportRequest {
  target: DatasetRevisionImportTarget;
  baseRevisionId?: string;
  note?: string;
  items: DatasetItemDraft[];
}

export type RuleEvaluatorDefinition =
  | {
      name: string;
      version: number;
      kind: "exact";
      config: { ignoreCase?: boolean };
    }
  | {
      name: string;
      version: number;
      kind: "contains";
      config: { value: string; ignoreCase?: boolean };
    }
  | {
      name: string;
      version: number;
      kind: "regex";
      config: { pattern: string; ignoreCase?: boolean };
    }
  | {
      name: string;
      version: number;
      kind: "json_valid";
      config: Record<string, never>;
    }
  | {
      name: string;
      version: number;
      kind: "max_latency_ms";
      config: { value: number };
    }
  | {
      name: string;
      version: number;
      kind: "max_cost_micros";
      config: { value: number };
    }
  | {
      name: string;
      version: number;
      kind: "max_tool_errors";
      config: { value: number };
    }
  | {
      name: string;
      version: number;
      kind: "max_steps";
      config: { value: number };
    }
  | {
      name: string;
      version: number;
      kind: "required_tool";
      config: { toolName: string };
    }
  | {
      name: string;
      version: number;
      kind: "forbidden_tool";
      config: { toolName: string };
    }
  | {
      name: string;
      version: number;
      kind: "max_duplicate_tool_calls";
      config: { maxRepeats: number; toolName?: string };
    };

export interface AgentTrajectoryStep {
  toolName: string;
  toolType: string | null;
  argumentsSummary: string | null;
  resultSummary: string | null;
  status: "UNSET" | "OK" | "ERROR";
  errorType: string | null;
  durationMs: number;
}

export interface LlmJudgeDefinition {
  name: string;
  version: number;
  kind: "llm_judge";
  config: {
    model: string;
    rubric: string;
    allowExternalContent: true;
    temperature?: number;
    includeTrajectory?: boolean;
  };
}

export type EvaluatorDefinition =
  | RuleEvaluatorDefinition
  | LlmJudgeDefinition;

export interface EvaluationTraceSelector {
  credentialKind?: "project_token" | "browser";
  appName?: string;
  promptVersion?: string;
  serviceVersion?: string;
  environment?: Environment;
  startedAfter?: string;
  startedBefore?: string;
}

export interface EvaluationCandidateSelection {
  caseId: string;
  traceId: string;
}

export interface EvaluationCreateRequest {
  datasetRevisionId: string;
  evaluator: EvaluatorDefinition;
  traceSelector: EvaluationTraceSelector;
  candidateSelections?: EvaluationCandidateSelection[];
}

export interface EvaluationPreflightRequest {
  datasetRevisionId: string;
  traceSelector: EvaluationTraceSelector;
}

export type EvaluationPreflightCaseStatus =
  | "ready"
  | "missing"
  | "ambiguous";

export interface EvaluationPreflightCandidate {
  traceId: string;
  appName: string | null;
  promptVersion: string | null;
  serviceVersion: string | null;
  environment: Environment | null;
  startedAt: string | null;
  outputAvailable: boolean;
  selected: boolean;
}

export interface EvaluationPreflightCase {
  datasetItemId: string;
  caseId: string;
  status: EvaluationPreflightCaseStatus;
  candidates: EvaluationPreflightCandidate[];
}

export interface EvaluationPreflight {
  datasetId: string;
  datasetName: string;
  datasetRevisionId: string;
  datasetRevision: number;
  totalCases: number;
  readyCases: number;
  missingCases: number;
  ambiguousCases: number;
  cases: EvaluationPreflightCase[];
}

export interface EvaluationTrialRequest {
  datasetRevisionId: string;
  caseId: string;
  candidateTraceId: string;
  evaluator: RuleEvaluatorDefinition;
}

export interface EvaluationTrialResult {
  datasetRevisionId: string;
  caseId: string;
  candidateTraceId: string;
  evaluator: RuleEvaluatorDefinition;
  status: "completed" | "unscorable";
  score: number | null;
  pass: boolean | null;
  reason: string;
  expectedOutputPreview: string | null;
  candidateOutputPreview: string | null;
  latencyMs: number | null;
  costMicros: number | null;
  toolErrorCount: number | null;
}

export interface EvaluatorTemplate {
  evaluatorId: string;
  evaluator: EvaluatorDefinition;
  createdBy: string;
  createdAt: string;
}

export interface EvaluatorTemplateCreateRequest {
  evaluator: EvaluatorDefinition;
}

export type EvaluationAutomationMode = "realtime" | "async";

export interface EvaluationSpanSelector {
  spanType?: SpanType;
  name?: string;
  status?: "UNSET" | "OK" | "ERROR";
}

export interface EvaluationAutomationStats {
  pending: number;
  running: number;
  completed: number;
  unscorable: number;
  failed: number;
  deepReviews: number;
}

export interface EvaluationAutomationSelector {
  credentialKind?: "project_token" | "browser";
  appName?: string;
  promptVersion?: string;
  serviceVersion?: string;
  environment?: Environment;
  runStatus?: RunStatus;
}

export interface EvaluationAutomation {
  automationId: string;
  evaluatorId: string;
  evaluatorName: string;
  evaluatorVersion: number;
  evaluatorKind: EvaluatorDefinition["kind"];
  mode: EvaluationAutomationMode;
  targetType: "trace" | "span";
  spanSelector: EvaluationSpanSelector;
  selector: EvaluationAutomationSelector;
  sampleRate: number;
  enabled: boolean;
  lastScanAt: string;
  createdAt: string;
  stats: EvaluationAutomationStats;
}

export interface EvaluationAutomationCreateRequest {
  evaluatorId: string;
  targetType?: "trace" | "span";
  spanSelector?: EvaluationSpanSelector;
  selector: EvaluationAutomationSelector;
  sampleRate: number;
  enabled?: boolean;
}

export interface EvaluationAutomationBackfillRequest {
  startedAfter?: string;
  startedBefore?: string;
}

export interface EvaluationAutomationBackfillResponse {
  automationId: string;
  queued: number;
}

export interface EvaluationAutomationPreviewRequest {
  evaluatorId: string;
  targetType?: "trace" | "span";
  spanSelector?: EvaluationSpanSelector;
  selector: EvaluationAutomationSelector;
  sampleRate: number;
}

export interface EvaluationAutomationPreviewResponse {
  matched: number;
  eligible: number;
  sampled: number;
  estimatedJudgeCostMicros: number | null;
}

export interface EvaluationExecutionSummary {
  executionId: string;
  traceId: string;
  spanId: string | null;
  evaluatorName: string;
  evaluatorVersion: number;
  trigger: "online" | "backfill" | "deep_review";
  status: "pending" | "running" | "completed" | "unscorable" | "failed";
  score: number | null;
  passed: boolean | null;
  reason: string | null;
  error: string | null;
  attemptCount: number;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface EvaluationDeepReviewRule {
  ruleId: string;
  sourceAutomationId: string;
  evaluatorId: string;
  evaluatorName: string;
  evaluatorVersion: number;
  evaluatorKind: EvaluatorDefinition["kind"];
  triggerOn: "failed" | "unscorable";
  sampleRate: number;
  enabled: boolean;
  createdAt: string;
}

export interface EvaluationDeepReviewRuleCreateRequest {
  sourceAutomationId: string;
  evaluatorId: string;
  triggerOn: "failed" | "unscorable";
  sampleRate: number;
}

export type EvaluationStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type EvaluationCaseStatus =
  | "pending"
  | "missing"
  | "unscorable"
  | "completed"
  | "failed";

export interface EvaluationSummary {
  evaluationId: string;
  datasetId: string;
  datasetName: string;
  datasetRevisionId: string;
  datasetRevision: number;
  evaluatorVersionId?: string;
  evaluatorName: string;
  evaluatorVersion: number;
  evaluatorKind: EvaluatorDefinition["kind"];
  candidateAppName: string | null;
  candidatePromptVersion: string | null;
  candidateServiceVersion: string | null;
  candidateEnvironment: Environment | null;
  status: EvaluationStatus;
  totalCases: number;
  scoredCases: number;
  passedCases: number;
  failedCases: number;
  missingCases: number;
  unscorableCases: number;
  erroredCases: number;
  averageScore: number | null;
  averageCostMicros: number | null;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  requestedBy: string;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  lastError: string | null;
}

export interface EvaluationCaseResult {
  evaluationCaseId: string;
  datasetItemId: string;
  caseId: string;
  candidateTraceId: string | null;
  status: EvaluationCaseStatus;
  score: number | null;
  passed: boolean | null;
  reason: string | null;
  error: string | null;
  judgeCall: JudgeCallSummary | null;
  latencyMs: number | null;
  costMicros: number | null;
}

export interface JudgeCallSummary {
  status: "pending" | "completed" | "failed";
  provider: string;
  model: string;
  promptContentRef: string | null;
  responseContentRef: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  costMicros: number | null;
}

export interface EvaluationDetail extends EvaluationSummary {
  evaluator: EvaluatorDefinition;
  traceSelector: EvaluationTraceSelector;
  cases: EvaluationCaseResult[];
}

export interface EvaluatorCalibrationSample {
  traceId: string;
  runName: string;
  humanScore: number;
  judgeScore: number;
  humanPassed: boolean;
  judgePassed: boolean;
  humanComment: string | null;
  judgeReason: string | null;
  reviewedAt: string;
  judgedAt: string;
}

export interface EvaluatorCalibration {
  evaluatorId: string;
  evaluatorName: string;
  evaluatorVersion: number;
  evaluatorKind: EvaluatorDefinition["kind"];
  scoreConfigId: string | null;
  scoreConfigName: string | null;
  passThreshold: number;
  totalJudged: number;
  agreed: number;
  agreementRate: number | null;
  confusionMatrix: {
    humanPassJudgePass: number;
    humanPassJudgeFail: number;
    humanFailJudgePass: number;
    humanFailJudgeFail: number;
  };
  disagreementSamples: EvaluatorCalibrationSample[];
}

export type ScoreDataType = "numeric" | "boolean" | "categorical";

export interface ScoreConfig {
  scoreConfigId: string;
  name: string;
  dataType: ScoreDataType;
  config: Record<string, unknown>;
  passThreshold: number | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScoreConfigCreateRequest {
  name: string;
  dataType: ScoreDataType;
  config?: Record<string, unknown>;
  passThreshold?: number | null;
}

export interface ExperimentCreateRequest {
  name: string;
  datasetRevisionId: string;
  evaluatorIds: string[];
  traceSelector: EvaluationTraceSelector;
  candidateSelections?: EvaluationCandidateSelection[];
  prompt?: {
    name: string;
    content: string;
  };
}

export type ExperimentStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export interface ExperimentSummary {
  experimentId: string;
  name: string;
  datasetId: string;
  datasetName: string;
  datasetRevisionId: string;
  datasetRevision: number;
  promptVersion: string | null;
  serviceVersion: string | null;
  status: ExperimentStatus;
  evaluatorCount: number;
  totalCases: number;
  scoredCases: number;
  passedCases: number;
  failedCases: number;
  requestedBy: string;
  createdAt: string;
  completedAt: string | null;
}

export interface ExperimentDetail extends ExperimentSummary {
  promptSnapshot: PromptSnapshotSummary | null;
  traceSelector: EvaluationTraceSelector;
  evaluations: EvaluationDetail[];
}

export interface PromptSnapshotSummary {
  name: string;
  contentHash: string;
  content: string;
  createdAt: string;
}

export interface ExperimentScoreComparison {
  name: string;
  evaluatorVersionIds?: Array<string | null>;
  evaluatorVersions?: Array<number | null>;
  experimentMeans: Array<number | null>;
  experimentPassRates: Array<number | null>;
  deltas: Array<number | null>;
}

export interface ExperimentCaseComparisonResult {
  experimentId: string;
  evaluatorVersionId?: string | null;
  evaluatorVersion?: number | null;
  evaluatorName: string;
  traceId: string | null;
  status: EvaluationCaseStatus;
  score: number | null;
  passed: boolean | null;
  reason: string | null;
}

export interface ExperimentCaseComparison {
  caseId: string;
  results: ExperimentCaseComparisonResult[];
}

export interface ExperimentEvaluatorVersionMismatch {
  evaluatorName: string;
  versionsByExperiment: Array<{
    experimentId: string;
    evaluatorVersionId: string | null;
    evaluatorVersion: number | null;
  }>;
}

export interface ExperimentComparisonComparability {
  comparable: boolean;
  datasetRevisionMismatch: boolean;
  evaluatorVersionMismatches: ExperimentEvaluatorVersionMismatch[];
  reasons: string[];
}

export interface ExperimentComparison {
  experiments: ExperimentSummary[];
  scores: ExperimentScoreComparison[];
  cases: ExperimentCaseComparison[];
  promptSnapshots: Array<PromptSnapshotSummary | null>;
  comparability?: ExperimentComparisonComparability;
}

export interface EvaluationComparisonCase {
  caseId: string;
  baseline: EvaluationCaseResult | null;
  candidate: EvaluationCaseResult | null;
  scoreDelta: number | null;
  latencyDeltaMs: number | null;
  costDeltaMicros: number | null;
}

export interface EvaluationComparison {
  baseline: EvaluationSummary;
  candidate: EvaluationSummary;
  pairedCases: number;
  baselineOnlyCases: number;
  candidateOnlyCases: number;
  cases: EvaluationComparisonCase[];
}

export type AlertMetric =
  | "failure_rate"
  | "p95_latency_ms"
  | "cost_micros_per_hour"
  | "online_eval_pass_rate";

export type AlertComparison = "gt" | "gte" | "lt" | "lte";

export interface AlertRule {
  ruleId: string;
  projectId: string;
  name: string;
  metric: AlertMetric;
  comparison: AlertComparison;
  threshold: number;
  windowMinutes: number;
  appName: string | null;
  environment: Environment | null;
  taskType: string | null;
  enabled: boolean;
  lastEvaluatedAt: string | null;
  lastEvaluationError: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface AlertRuleCreateRequest {
  name: string;
  metric: AlertMetric;
  comparison: AlertComparison;
  threshold: number;
  windowMinutes: number;
  appName?: string | null;
  environment?: Environment | null;
  taskType?: string | null;
  enabled?: boolean;
}

export interface AlertRuleUpdateRequest {
  name?: string;
  metric?: AlertMetric;
  comparison?: AlertComparison;
  threshold?: number;
  windowMinutes?: number;
  appName?: string | null;
  environment?: Environment | null;
  taskType?: string | null;
  enabled?: boolean;
}

export type AlertEventState = "firing" | "resolved";
export type AlertNotificationStatus = "pending" | "sent" | "failed";

export interface AlertEvent {
  eventId: string;
  ruleId: string;
  ruleName: string;
  state: AlertEventState;
  windowStart: string;
  windowEnd: string;
  observedValue: number;
  threshold: number;
  sampleTraceIds: string[];
  notificationStatus: AlertNotificationStatus;
  lastError: string | null;
  createdAt: string;
  resolvedAt: string | null;
  notifiedAt: string | null;
}

export interface AlertNotificationConfig {
  configured: boolean;
  enabled: boolean;
  webhookDomain: string | null;
  lastDeliveryAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
}

export interface AlertNotificationConfigUpdateRequest {
  webhookUrl: string;
  signingSecret: string;
  enabled?: boolean;
}

export interface AlertOverview {
  rules: AlertRule[];
  notification: AlertNotificationConfig;
  events: AlertEvent[];
}

export type IssueSignalSource =
  | "runtime_failure"
  | "evaluation_failed"
  | "negative_feedback"
  | "review_open"
  | "manual";

export type IssueStatus =
  | "new"
  | "investigating"
  | "awaiting_verification"
  | "verified"
  | "reopened"
  | "ignored";

export type IssueStatusFilter = "open" | "all" | IssueStatus;

export type IssueEventType =
  | "created"
  | "status_changed"
  | "critical_toggled"
  | "trace_linked"
  | "trace_removed"
  | "case_linked"
  | "reopened"
  | "suspected_recurrence"
  | "note";

export interface IssueStatusCounts {
  open: number;
  new: number;
  investigating: number;
  awaitingVerification: number;
  verified: number;
  reopened: number;
  ignored: number;
  all: number;
}

export interface IssueSummary {
  issueId: string;
  fingerprint: string;
  ruleVersion: string;
  signalSource: IssueSignalSource;
  environment: string | null;
  appName: string | null;
  operationName: string;
  errorType: string;
  errorTemplate: string;
  title: string;
  status: IssueStatus;
  isCritical: boolean;
  suspectedRecurrence: boolean;
  fixedServiceVersion: string | null;
  verifiedAt: string | null;
  verifiedReportUrl: string | null;
  ignoredReason: string | null;
  affectedRunCount: number;
  failedRunCount: number;
  recoveredRunCount: number;
  affectedSessionCount: number;
  serviceVersions: string[];
  linkedCaseCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
  sampleTraceId: string | null;
  updatedAt: string;
}

export interface IssueListQuery {
  status?: IssueStatusFilter;
  environment?: Environment;
  appName?: string;
  serviceVersion?: string;
  signalSource?: IssueSignalSource;
  startedAfter?: string;
  startedBefore?: string;
  search?: string;
  limit?: number;
}

export interface IssueListResponse {
  items: IssueSummary[];
  counts: IssueStatusCounts;
  total: number;
  startedAfter?: string | null;
  startedBefore?: string | null;
}

export interface IssueVersionBucket {
  serviceVersion: string;
  affectedRunCount: number;
  failedRunCount: number;
  recoveredRunCount: number;
  lastSeenAt: string;
}

export interface IssueTrendPoint {
  bucketStart: string;
  failedRunCount: number;
  recoveredRunCount: number;
}

export interface IssueTraceSample {
  traceId: string;
  runName: string;
  appName: string | null;
  environment: string | null;
  serviceVersion: string | null;
  promptVersion: string | null;
  evalCaseId: string | null;
  sessionId: string | null;
  failingSpanId: string | null;
  outcome: "failed" | "recovered";
  runStatus: RunStatus | null;
  ingestState: TraceIngestState;
  latencyMs: number | null;
  toolErrorCount: number;
  startedAt: string;
  datasetEligible: boolean;
  linkedCaseCount: number;
}

export interface IssueDatasetCase {
  id: string;
  datasetId: string;
  datasetName: string;
  datasetRevisionId: string;
  datasetRevision: number;
  caseId: string;
  sourceTraceId: string | null;
  createdBy: string;
  createdAt: string;
}

export interface IssueEvent {
  id: string;
  eventType: IssueEventType;
  fromStatus: IssueStatus | null;
  toStatus: IssueStatus | null;
  actorName: string;
  note: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface IssueDetail extends IssueSummary {
  versionDistribution: IssueVersionBucket[];
  trend: IssueTrendPoint[];
  samples: IssueTraceSample[];
  linkedCases: IssueDatasetCase[];
  events: IssueEvent[];
}

export interface IssueCreateRequest {
  title: string;
  signalSource?: IssueSignalSource;
  environment?: string | null;
  appName?: string | null;
  operationName?: string;
  errorType?: string;
  errorTemplate?: string;
  traceId?: string;
  isCritical?: boolean;
  note?: string;
}

export interface IssueUpdateRequest {
  status?: IssueStatus;
  isCritical?: boolean;
  title?: string;
  fixedServiceVersion?: string | null;
  verifiedReportUrl?: string | null;
  ignoredReason?: string | null;
  clearSuspectedRecurrence?: boolean;
  note?: string;
}

export interface IssueTraceLinkRequest {
  traceId: string;
  outcome?: "failed" | "recovered";
  note?: string;
}

export interface IssueTraceRemoveRequest {
  reason?: string;
}

export interface IssueDatasetCaseLinkRequest {
  datasetId: string;
  datasetRevisionId: string;
  caseId: string;
  sourceTraceId?: string | null;
}

export interface IssueDatasetCaseLinkResponse {
  linkedCase: IssueDatasetCase;
  duplicateForTrace: boolean;
  existingCaseCountForTrace: number;
}

export interface IssueSyncResponse {
  scannedTraces: number;
  issuesTouched: number;
  linksRecorded: number;
}

export interface ReleaseReportSourceIssue {
  issueId: string;
  title: string;
  status: IssueStatus;
  isCritical: boolean;
  caseIds: string[];
}

export interface ReleaseReportCreateRequest {
  title?: string;
  baselineExperimentId?: string | null;
  candidateExperimentId: string;
  gitCommit?: string | null;
  pullRequestUrl?: string | null;
  policy?: {
    maxScoreDrop?: number;
    maxPassRateDrop?: number;
    maxRegressions?: number;
    minCoverage?: number;
    criticalCaseIds?: string[];
    requiredEvaluators?: string[];
    enforcementMode?: "observe" | "enforce";
  };
}

export interface ReleaseReportSummary {
  reportId: string;
  projectId: string;
  title: string;
  verdict: "passed" | "needs_review" | "blocked";
  enforcementMode: "observe" | "enforce";
  baselineExperimentId: string | null;
  baselineExperimentName: string | null;
  candidateExperimentId: string;
  candidateExperimentName: string;
  datasetId: string | null;
  datasetName: string | null;
  datasetRevisionId: string | null;
  datasetRevision: number | null;
  effectiveCoverage: number | null;
  comparablePairCount: number;
  expectedPairCount: number;
  regressedCaseCount: number;
  regressedPairCount: number;
  missingPairCount: number;
  criticalFailedCaseCount: number;
  gitCommit: string | null;
  pullRequestUrl: string | null;
  sourceIssueCount: number;
  sharePath: string;
  createdBy: string;
  createdAt: string;
}

export interface ReleaseReportDetail extends ReleaseReportSummary {
  recommendedAction: string;
  comparable: boolean;
  datasetRevisionMismatch: boolean;
  policy: import("./release-report.js").ReleaseGatePolicySnapshot;
  blockers: import("./release-report.js").ReleaseReportBlocker[];
  gaps: import("./release-report.js").ReleaseReportGap[];
  metrics: import("./release-report.js").ReleaseReportMetrics;
  evaluators: import("./release-report.js").ReleaseEvaluatorSummary[];
  cases: import("./release-report.js").ReleaseCaseSummary[];
  promptDiff: import("./release-report.js").EvaluatedReleaseReport["promptDiff"];
  sourceIssues: ReleaseReportSourceIssue[];
}

export interface ReleaseReportListResponse {
  items: ReleaseReportSummary[];
  total: number;
}

export interface HealthResponse {
  status: "ok" | "degraded";
  schemaVersion: string;
  database: "connected" | "unavailable";
}

export interface ApiErrorResponse {
  code: string;
  message: string;
}
