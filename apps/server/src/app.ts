import { registerBrowserIngest } from "./http/routes/browser-ingest.js";
import Fastify, {
  type FastifyInstance,
  type FastifyServerOptions,
} from "fastify";
import cookie from "@fastify/cookie";
import { DEFAULT_PROJECT_ID } from "@runprism/contracts";

import type { ServerDependencies } from "./application/dependencies.js";
import { registerAuthRoutes } from "./http/routes/auth.js";
import { registerAutomationRoutes } from "./http/routes/automations.js";
import { registerAlertRoutes } from "./http/routes/alerts.js";
import { registerHealthRoute } from "./http/routes/health.js";
import { registerContentRoutes } from "./http/routes/content.js";
import { registerCandidateRoutes } from "./http/routes/candidates.js";
import { registerCiRoutes } from "./http/routes/ci.js";
import { registerDatasetRoutes } from "./http/routes/datasets.js";
import { registerEvaluationRoutes } from "./http/routes/evaluations.js";
import { registerFeedbackRoute } from "./http/routes/feedback.js";
import { registerIssueRoutes } from "./http/routes/issues.js";
import { registerOtlpIngestRoute } from "./http/routes/ingest.js";
import { registerMetricsRoutes } from "./http/routes/metrics.js";
import { registerOperationsRoute } from "./http/routes/operations.js";
import { registerPromptRoutes } from "./http/routes/prompts.js";
import { registerReplayRoutes } from "./http/routes/replay.js";
import { registerReportRoutes } from "./http/routes/reports.js";
import { registerProjectRoutes } from "./http/routes/projects.js";
import { registerReviewRoute } from "./http/routes/reviews.js";
import { registerTraceRoutes } from "./http/routes/traces.js";

export interface BuildAppOptions {
  dependencies: ServerDependencies;
  logger?: FastifyServerOptions["logger"];
  bodyLimit?: number;
  secureCookies?: boolean;
}

declare module "fastify" {
  interface FastifyRequest {
    projectId: string;
  }
}

const PROJECT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function buildApp(options: BuildAppOptions): FastifyInstance {
  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: options.bodyLimit ?? 4 * 1024 * 1024,
  });

  app.decorateRequest("projectId", DEFAULT_PROJECT_ID);
  app.addHook("onRequest", async (request, reply) => {
    const rawProjectId = request.headers["x-runprism-project-id"];
    if (rawProjectId === undefined) {
      return;
    }
    const projectId = Array.isArray(rawProjectId)
      ? rawProjectId[0]
      : rawProjectId;
    if (projectId === undefined || !PROJECT_ID_PATTERN.test(projectId)) {
      return reply.code(400).send({
        code: "PROJECT_CONTEXT_INVALID",
        message: "x-runprism-project-id must be a UUID",
      });
    }
    request.projectId = projectId;
  });

  void app.register(cookie);
  registerProtobufParsers(app);
  registerBrowserIngest(app, options.dependencies.browserIngest, options.dependencies.humanAuth);
  registerHealthRoute(app, options.dependencies.healthCheck);
  registerAuthRoutes(app, options.dependencies.humanAuth, {
    secureCookies: options.secureCookies ?? false,
  });
  registerTraceRoutes(
    app,
    options.dependencies.traces,
    options.dependencies.humanAuth,
  );
  registerContentRoutes(
    app,
    options.dependencies.content,
    options.dependencies.authorizeIngest,
    options.dependencies.humanAuth,
    options.dependencies.projects,
  );
  registerCandidateRoutes(
    app,
    options.dependencies.candidates,
    options.dependencies.humanAuth,
  );
  registerIssueRoutes(
    app,
    options.dependencies.issues,
    options.dependencies.humanAuth,
  );
  registerDatasetRoutes(
    app,
    options.dependencies.datasets,
    options.dependencies.humanAuth,
  );
  registerEvaluationRoutes(
    app,
    options.dependencies.evaluations,
    options.dependencies.humanAuth,
  );
  registerReportRoutes(
    app,
    options.dependencies.reports,
    options.dependencies.humanAuth,
  );
  registerAutomationRoutes(
    app,
    options.dependencies.automations,
    options.dependencies.humanAuth,
  );
  registerAlertRoutes(
    app,
    options.dependencies.alerts,
    options.dependencies.humanAuth,
  );
  registerFeedbackRoute(
    app,
    options.dependencies.feedback,
    options.dependencies.authorizeIngest,
  );
  registerReviewRoute(
    app,
    options.dependencies.reviews,
    options.dependencies.humanAuth,
  );
  registerMetricsRoutes(
    app,
    options.dependencies.metrics,
    options.dependencies.humanAuth,
  );
  registerOperationsRoute(
    app,
    options.dependencies.operations,
    options.dependencies.humanAuth,
  );
  registerPromptRoutes(
    app,
    options.dependencies.prompts,
    options.dependencies.humanAuth,
  );
  registerReplayRoutes(
    app,
    options.dependencies.replay,
    options.dependencies.humanAuth,
  );
  registerProjectRoutes(
    app,
    options.dependencies.projects,
    options.dependencies.humanAuth,
  );
  registerCiRoutes(
    app,
    options.dependencies.datasets,
    options.dependencies.evaluations,
    options.dependencies.reports,
    options.dependencies.projects,
  );
  registerOtlpIngestRoute(
    app,
    options.dependencies.ingest,
    options.dependencies.authorizeIngest,
    options.dependencies.browserIngest,
  );

  return app;
}

function registerProtobufParsers(app: FastifyInstance): void {
  for (const contentType of [
    "application/x-protobuf",
    "application/protobuf",
  ]) {
    app.addContentTypeParser(
      contentType,
      { parseAs: "buffer" },
      (_request, body, done) => {
        done(null, Buffer.from(body));
      },
    );
  }
}

