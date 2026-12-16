import { createBrowserIngestService } from "./application/browser-ingest.js";
import { createPostgresBrowserIngestRepository } from "./infrastructure/postgres/browser-ingest-repository.js";
import type { Pool } from "pg";

import type { ServerDependencies } from "./application/dependencies.js";
import { createAutomationService } from "./application/automations.js";
import { createAlertService } from "./application/alerts.js";
import { createContentService } from "./application/content.js";
import { createCandidateService } from "./application/candidates.js";
import { createDatasetService } from "./application/datasets.js";
import { createEvaluationService } from "./application/evaluations.js";
import { createFeedbackService } from "./application/feedback.js";
import { createIssueService } from "./application/issues.js";
import { createOtlpIngestService } from "./application/ingest.js";
import { createMetricsService } from "./application/metrics.js";
import { createOperationsService } from "./application/operations.js";
import { createPromptRegistryService } from "./application/prompt-registry.js";
import { createReplayService } from "./application/replay.js";
import { createReleaseReportService } from "./application/reports.js";
import { createProjectService } from "./application/projects.js";
import { createReviewService } from "./application/reviews.js";
import { createTraceQueryService } from "./application/traces.js";
import type { ServerConfig } from "./config.js";
import { createDevHumanAuth } from "./infrastructure/auth/dev-auth.js";
import { createOidcHumanAuth } from "./infrastructure/auth/oidc-auth.js";
import { createPostgresHumanAuthRepository } from "./infrastructure/postgres/auth-repository.js";
import { createPostgresAutomationRepository } from "./infrastructure/postgres/automation-repository.js";
import { createPostgresAlertRepository } from "./infrastructure/postgres/alert-repository.js";
import { createPostgresTraceBatchWriter } from "./infrastructure/postgres/ingest-writer.js";
import { createPostgresContentRepository } from "./infrastructure/postgres/content-repository.js";
import { createPostgresCandidateRepository } from "./infrastructure/postgres/candidate-repository.js";
import { createPostgresDatasetRepository } from "./infrastructure/postgres/dataset-repository.js";
import { createPostgresEvaluationRepository } from "./infrastructure/postgres/evaluation-repository.js";
import { createPostgresFeedbackRepository } from "./infrastructure/postgres/feedback-repository.js";
import { createPostgresIssueRepository } from "./infrastructure/postgres/issue-repository.js";
import { createPostgresMetricsRepository } from "./infrastructure/postgres/metrics-repository.js";
import { createPostgresOperationsRepository } from "./infrastructure/postgres/operations-repository.js";
import { createPostgresPromptRegistryRepository } from "./infrastructure/postgres/prompt-registry-repository.js";
import { createHttpReplayExecutor } from "./infrastructure/http/replay-executor.js";
import { createPostgresReplayRepository } from "./infrastructure/postgres/replay-repository.js";
import { createPostgresReleaseReportRepository } from "./infrastructure/postgres/report-repository.js";
import { createPostgresProjectRepository } from "./infrastructure/postgres/project-repository.js";
import { createPostgresReviewRepository } from "./infrastructure/postgres/review-repository.js";
import { createPostgresTraceReadRepository } from "./infrastructure/postgres/trace-repository.js";
import {
  createMinioContentStore,
  type MinioContentStoreConfig,
} from "./infrastructure/minio/content-store.js";
import { otlpCodec } from "./infrastructure/otlp/codec.js";

export interface CompositionOptions {
  pool: Pool;
  ingestToken?: string;
  traceMaxLatenessHours: number;
  evaluationJudgeEnabled: boolean;
  captureConfigSigningKey: string;
  alertConfigEncryptionKey: string;
  auth: ServerConfig["auth"];
  content: MinioContentStoreConfig & {
    maxBytes: number;
    retentionDays: number;
    datasetRetentionDays: number;
  };
}

export async function createServerDependencies(
  options: CompositionOptions,
): Promise<ServerDependencies> {
  const humanAuth =
    options.auth.mode === "dev"
      ? createDevHumanAuth(options.auth.dev)
      : await createOidcHumanAuth(
          createPostgresHumanAuthRepository(options.pool),
          {
            config: options.auth.oidc,
            sessionTtlHours: options.auth.sessionTtlHours,
          },
        );
  const content = createContentService(
    createMinioContentStore(options.content),
    createPostgresContentRepository(options.pool),
    {
      maxBytes: options.content.maxBytes,
      retentionDays: options.content.retentionDays,
    },
  );
  const projects = createProjectService(
    createPostgresProjectRepository(options.pool),
    { captureConfigSigningKey: options.captureConfigSigningKey },
  );
  if (options.ingestToken !== undefined && options.ingestToken !== "") {
    await projects.bootstrapLegacyToken(options.ingestToken);
  }

  const browserIngest = createBrowserIngestService(createPostgresBrowserIngestRepository(options.pool));
  const evaluations = createEvaluationService(
    createPostgresEvaluationRepository(options.pool),
    {
      judgeEnabled: options.evaluationJudgeEnabled,
      content,
    },
  );
  const reports = createReleaseReportService(
    createPostgresReleaseReportRepository(options.pool),
    evaluations,
  );

  return {
    browserIngest,
    healthCheck: async () => {
      await options.pool.query("select 1");
    },
    humanAuth,
    traces: createTraceQueryService(
      createPostgresTraceReadRepository(options.pool),
    ),
    ingest: createOtlpIngestService(
      otlpCodec,
      createPostgresTraceBatchWriter(options.pool, {
        maxLatenessHours: options.traceMaxLatenessHours,
      }),
    ),
    content,
    candidates: createCandidateService(
      createPostgresCandidateRepository(options.pool),
    ),
    datasets: createDatasetService(
      createPostgresDatasetRepository(options.pool),
      content,
      {
        contentRetentionDays: options.content.datasetRetentionDays,
      },
    ),
    evaluations,
    automations: createAutomationService(
      createPostgresAutomationRepository(options.pool),
      { judgeEnabled: options.evaluationJudgeEnabled },
    ),
    alerts: createAlertService(
      createPostgresAlertRepository(options.pool),
      { encryptionKey: options.alertConfigEncryptionKey },
    ),
    feedback: createFeedbackService(
      createPostgresFeedbackRepository(options.pool),
    ),
    issues: createIssueService(
      createPostgresIssueRepository(options.pool),
    ),
    metrics: createMetricsService(
      createPostgresMetricsRepository(options.pool),
    ),
    reviews: createReviewService(createPostgresReviewRepository(options.pool)),
    operations: createOperationsService(
      createPostgresOperationsRepository(options.pool),
    ),
    prompts: createPromptRegistryService(
      createPostgresPromptRegistryRepository(options.pool),
    ),
    replay: createReplayService(
      createPostgresReplayRepository(options.pool),
      createHttpReplayExecutor(),
      { encryptionKey: options.alertConfigEncryptionKey },
    ),
    reports,
    projects,
    authorizeIngest: (request) => request.authorization?.startsWith("Bearer rp_browser_") ? browserIngest.authenticate(request.authorization, request.origin) : projects.authenticateRequest(request),
  };
}
