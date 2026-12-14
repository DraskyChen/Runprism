import type {
  ApiErrorResponse,
  ExperimentCreateRequest,
} from "@runprism/contracts";
import type { FastifyInstance, FastifyReply } from "fastify";

import type { HumanPrincipal } from "../../application/auth.js";
import {
  EvaluationComparisonError,
  EvaluationNotFoundError,
  EvaluationPermissionError,
  EvaluationValidationError,
  type EvaluationService,
} from "../../application/evaluations.js";
import type { DatasetService } from "../../application/datasets.js";
import type { ProjectService } from "../../application/projects.js";
import { requireProjectPrincipal } from "../auth-context.js";

export function registerCiRoutes(
  app: FastifyInstance,
  datasets: DatasetService,
  evaluations: EvaluationService,
  projects: ProjectService,
): void {
  app.get<{
    Params: { datasetId: string; revisionId: string };
  }>(
    "/api/v1/ci/datasets/:datasetId/revisions/:revisionId",
    async (request, reply) => {
      const principal = await requireProjectPrincipal(
        projects,
        request,
        reply,
        ["datasets:read"],
      );
      if (principal === null) {
        return;
      }
      const revision = await datasets.getRevisionForProject(
        principal.projectId,
        request.params.datasetId,
        request.params.revisionId,
      );
      if (revision === null) {
        return reply.code(404).send({
          code: "DATASET_REVISION_NOT_FOUND",
          message: "Dataset revision not found in this project",
        } satisfies ApiErrorResponse);
      }
      return revision;
    },
  );

  app.post<{ Body: ExperimentCreateRequest }>(
    "/api/v1/ci/experiments",
    async (request, reply) => {
      const principal = await requireProjectPrincipal(
        projects,
        request,
        reply,
        ["experiments:run"],
      );
      if (principal === null) {
        return;
      }
      if (
        request.body?.datasetRevisionId === undefined ||
        !(await datasets.hasRevisionForProject(
          principal.projectId,
          request.body.datasetRevisionId,
        ))
      ) {
        return reply.code(404).send({
          code: "DATASET_REVISION_NOT_FOUND",
          message: "Dataset revision not found in this project",
        } satisfies ApiErrorResponse);
      }
      try {
        return reply.code(201).send(
          await evaluations.createExperiment(
            ciPrincipal(principal.tokenId),
            request.body,
            principal.projectId,
          ),
        );
      } catch (error) {
        return sendCiError(reply, error);
      }
    },
  );

  app.get<{ Params: { experimentId: string } }>(
    "/api/v1/ci/experiments/:experimentId",
    async (request, reply) => {
      const principal = await requireProjectPrincipal(
        projects,
        request,
        reply,
        ["experiments:run"],
      );
      if (principal === null) {
        return;
      }
      const experiment = await evaluations.getExperimentForProject(
        principal.projectId,
        request.params.experimentId,
      );
      if (experiment === null) {
        return reply.code(404).send({
          code: "EXPERIMENT_NOT_FOUND",
          message: "Experiment not found in this project",
        } satisfies ApiErrorResponse);
      }
      return experiment;
    },
  );

  app.post<{ Body: { experimentIds?: unknown } }>(
    "/api/v1/ci/experiments/compare",
    async (request, reply) => {
      const principal = await requireProjectPrincipal(
        projects,
        request,
        reply,
        ["experiments:run"],
      );
      if (principal === null) {
        return;
      }
      try {
        return await evaluations.compareExperimentsForProject(
          principal.projectId,
          request.body?.experimentIds,
        );
      } catch (error) {
        return sendCiError(reply, error);
      }
    },
  );
}

function ciPrincipal(tokenId: string): HumanPrincipal {
  return {
    subject: `project-token:${tokenId}`,
    displayName: "Project CI token",
    email: null,
    role: "reviewer",
  };
}

function sendCiError(reply: FastifyReply, error: unknown) {
  if (error instanceof EvaluationValidationError) {
    return reply.code(400).send({
      code: "EXPERIMENT_INVALID",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  if (error instanceof EvaluationComparisonError) {
    return reply.code(422).send({
      code: "EXPERIMENT_COMPARISON_INVALID",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  if (error instanceof EvaluationPermissionError) {
    return reply.code(403).send({
      code: "EXPERIMENT_PERMISSION_DENIED",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  if (error instanceof EvaluationNotFoundError) {
    return reply.code(404).send({
      code: "EXPERIMENT_NOT_FOUND",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  throw error;
}
