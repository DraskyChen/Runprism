import type {
  ApiErrorResponse,
  EvaluationAutomationBackfillRequest,
  EvaluationAutomationCreateRequest,
  EvaluationAutomationPreviewRequest,
  EvaluationDeepReviewRuleCreateRequest,
} from "@runprism/contracts";
import type { FastifyInstance, FastifyReply } from "fastify";

import type { HumanAuth } from "../../application/auth.js";
import {
  AutomationNotFoundError,
  AutomationPermissionError,
  AutomationValidationError,
  type AutomationService,
} from "../../application/automations.js";
import { requirePrincipal } from "../auth-context.js";

export function registerAutomationRoutes(
  app: FastifyInstance,
  automations: AutomationService,
  humanAuth: HumanAuth,
): void {
  app.get("/api/v1/evaluation-automations", async (request, reply) => {
    const principal = await requirePrincipal(humanAuth, request, reply);
    if (principal === null) {
      return;
    }
    return automations.list(request.projectId);
  });

  app.post<{ Body: EvaluationAutomationCreateRequest }>(
    "/api/v1/evaluation-automations",
    async (request, reply) => {
      const principal = await requirePrincipal(
        humanAuth,
        request,
        reply,
        "reviewer",
      );
      if (principal === null) {
        return;
      }
      try {
        return reply
          .code(201)
          .send(
            await automations.upsert(
              principal,
              request.body,
              request.projectId,
            ),
          );
      } catch (error) {
        return sendAutomationError(reply, error);
      }
    },
  );

  app.patch<{
    Params: { automationId: string };
    Body: { enabled?: boolean };
  }>(
    "/api/v1/evaluation-automations/:automationId",
    async (request, reply) => {
      const principal = await requirePrincipal(
        humanAuth,
        request,
        reply,
        "reviewer",
      );
      if (principal === null) {
        return;
      }
      try {
        return await automations.setEnabled(
          principal,
          request.params.automationId,
          request.body?.enabled as boolean,
          request.projectId,
        );
      } catch (error) {
        return sendAutomationError(reply, error);
      }
    },
  );

  app.post<{ Body: EvaluationAutomationPreviewRequest }>(
    "/api/v1/evaluation-automations/preview",
    async (request, reply) => {
      const principal = await requirePrincipal(
        humanAuth,
        request,
        reply,
        "reviewer",
      );
      if (principal === null) {
        return;
      }
      try {
        return await automations.preview(
          principal,
          request.body,
          request.projectId,
        );
      } catch (error) {
        return sendAutomationError(reply, error);
      }
    },
  );

  app.get<{
    Params: { automationId: string };
    Querystring: { limit?: string };
  }>(
    "/api/v1/evaluation-automations/:automationId/executions",
    async (request, reply) => {
      const principal = await requirePrincipal(humanAuth, request, reply);
      if (principal === null) {
        return;
      }
      try {
        return await automations.listExecutions(
          request.params.automationId,
          request.query.limit === undefined
            ? 50
            : Number(request.query.limit),
          request.projectId,
        );
      } catch (error) {
        return sendAutomationError(reply, error);
      }
    },
  );

  app.get<{ Querystring: { sourceAutomationId?: string } }>(
    "/api/v1/evaluation-deep-review-rules",
    async (request, reply) => {
      const principal = await requirePrincipal(humanAuth, request, reply);
      if (principal === null) {
        return;
      }
      try {
        return await automations.listDeepReviewRules(
          request.query.sourceAutomationId,
          request.projectId,
        );
      } catch (error) {
        return sendAutomationError(reply, error);
      }
    },
  );

  app.post<{ Body: EvaluationDeepReviewRuleCreateRequest }>(
    "/api/v1/evaluation-deep-review-rules",
    async (request, reply) => {
      const principal = await requirePrincipal(
        humanAuth,
        request,
        reply,
        "reviewer",
      );
      if (principal === null) {
        return;
      }
      try {
        return reply
          .code(201)
          .send(
            await automations.createDeepReviewRule(
              principal,
              request.body,
              request.projectId,
            ),
          );
      } catch (error) {
        return sendAutomationError(reply, error);
      }
    },
  );

  app.delete<{ Params: { ruleId: string } }>(
    "/api/v1/evaluation-deep-review-rules/:ruleId",
    async (request, reply) => {
      const principal = await requirePrincipal(
        humanAuth,
        request,
        reply,
        "reviewer",
      );
      if (principal === null) {
        return;
      }
      try {
        await automations.deleteDeepReviewRule(
          principal,
          request.params.ruleId,
          request.projectId,
        );
        return reply.code(204).send();
      } catch (error) {
        return sendAutomationError(reply, error);
      }
    },
  );

  app.post<{ Params: { executionId: string } }>(
    "/api/v1/evaluation-executions/:executionId/retry",
    async (request, reply) => {
      const principal = await requirePrincipal(
        humanAuth,
        request,
        reply,
        "reviewer",
      );
      if (principal === null) {
        return;
      }
      try {
        await automations.retryExecution(
          principal,
          request.params.executionId,
          request.projectId,
        );
        return reply.code(204).send();
      } catch (error) {
        return sendAutomationError(reply, error);
      }
    },
  );

  app.post<{
    Params: { automationId: string };
    Body: EvaluationAutomationBackfillRequest;
  }>(
    "/api/v1/evaluation-automations/:automationId/backfill",
    async (request, reply) => {
      const principal = await requirePrincipal(
        humanAuth,
        request,
        reply,
        "reviewer",
      );
      if (principal === null) {
        return;
      }
      try {
        return await automations.backfill(
          principal,
          request.params.automationId,
          request.body ?? {},
          request.projectId,
        );
      } catch (error) {
        return sendAutomationError(reply, error);
      }
    },
  );
}

function sendAutomationError(reply: FastifyReply, error: unknown) {
  if (error instanceof AutomationValidationError) {
    return reply.code(400).send({
      code: "AUTOMATION_INVALID",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  if (error instanceof AutomationPermissionError) {
    return reply.code(403).send({
      code: "AUTOMATION_PERMISSION_DENIED",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  if (error instanceof AutomationNotFoundError) {
    return reply.code(404).send({
      code: "AUTOMATION_NOT_FOUND",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  throw error;
}
