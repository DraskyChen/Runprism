import type { OtlpIngestService } from "./ingest.js";
import type { HumanAuth } from "./auth.js";
import type { AutomationService } from "./automations.js";
import type { AlertService } from "./alerts.js";
import type { CandidateService } from "./candidates.js";
import type { ContentService } from "./content.js";
import type { DatasetService } from "./datasets.js";
import type { EvaluationService } from "./evaluations.js";
import type { FeedbackService } from "./feedback.js";
import type { IssueService } from "./issues.js";
import type { MetricsService } from "./metrics.js";
import type { OperationsService } from "./operations.js";
import type { PromptRegistryService } from "./prompt-registry.js";
import type { ReplayService } from "./replay.js";
import type { ReleaseReportService } from "./reports.js";
import type {
  ProjectPrincipal,
  ProjectService,
} from "./projects.js";
import type { ReviewService } from "./reviews.js";
import type { TraceQueryService } from "./traces.js";

export interface IngestRequestMetadata {
  authorization?: string;
  apiKey?: string;
  origin?: string;
}

export type IngestRequestAuthorizer = (
  request: IngestRequestMetadata,
) => Promise<ProjectPrincipal | null>;

export interface ServerDependencies {
  browserIngest?: import("./browser-ingest.js").BrowserIngestService;
  healthCheck: () => Promise<void>;
  humanAuth: HumanAuth;
  traces: TraceQueryService;
  ingest: OtlpIngestService;
  content: ContentService;
  candidates: CandidateService;
  datasets: DatasetService;
  evaluations: EvaluationService;
  automations: AutomationService;
  alerts: AlertService;
  feedback: FeedbackService;
  issues: IssueService;
  metrics: MetricsService;
  reviews: ReviewService;
  operations: OperationsService;
  prompts: PromptRegistryService;
  replay: ReplayService;
  reports: ReleaseReportService;
  projects: ProjectService;
  authorizeIngest: IngestRequestAuthorizer;
}
