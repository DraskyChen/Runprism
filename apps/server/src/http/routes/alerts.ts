import type {
  AlertNotificationConfigUpdateRequest,
  AlertRuleCreateRequest,
  AlertRuleUpdateRequest,
  ApiErrorResponse,
} from "@runprism/contracts";
import type { FastifyInstance, FastifyReply } from "fastify";

import type { HumanAuth } from "../../application/auth.js";
import {
  AlertConflictError,
  AlertNotFoundError,
  AlertPermissionError,
  AlertValidationError,
  type AlertService,
} from "../../application/alerts.js";
import { requirePrincipal } from "../auth-context.js";

export function registerAlertRoutes(
  app: FastifyInstance,
  alerts: AlertService,
  humanAuth: HumanAuth,
): void {
  app.get<{ Params: { projectId: string } }>(
    "/api/v1/projects/:projectId/alerts",
    async (request, reply) => {
      const principal = await requirePrincipal(humanAuth, request, reply);
      if (principal === null) {
        return;
      }
      try {
        return await alerts.overview(request.params.projectId);
      } catch (error) {
        return sendAlertError(reply, error);
      }
    },
  );

  app.post<{ Params: { projectId: string }; Body: AlertRuleCreateRequest }>(
    "/api/v1/projects/:projectId/alert-rules",
    async (request, reply) => {
      const principal = await requirePrincipal(
        humanAuth,
        request,
        reply,
        "admin",
      );
      if (principal === null) {
        return;
      }
      try {
        return reply.code(201).send(
          await alerts.createRule(
            principal,
            request.params.projectId,
            request.body,
          ),
        );
      } catch (error) {
        return sendAlertError(reply, error);
      }
    },
  );

  app.patch<{
    Params: { projectId: string; ruleId: string };
    Body: AlertRuleUpdateRequest;
  }>(
    "/api/v1/projects/:projectId/alert-rules/:ruleId",
    async (request, reply) => {
      const principal = await requirePrincipal(
        humanAuth,
        request,
        reply,
        "admin",
      );
      if (principal === null) {
        return;
      }
      try {
        return await alerts.updateRule(
          principal,
          request.params.projectId,
          request.params.ruleId,
          request.body,
        );
      } catch (error) {
        return sendAlertError(reply, error);
      }
    },
  );

  app.delete<{ Params: { projectId: string; ruleId: string } }>(
    "/api/v1/projects/:projectId/alert-rules/:ruleId",
    async (request, reply) => {
      const principal = await requirePrincipal(
        humanAuth,
        request,
        reply,
        "admin",
      );
      if (principal === null) {
        return;
      }
      try {
        await alerts.deleteRule(
          principal,
          request.params.projectId,
          request.params.ruleId,
        );
        return reply.code(204).send();
      } catch (error) {
        return sendAlertError(reply, error);
      }
    },
  );

  app.put<{
    Params: { projectId: string };
    Body: AlertNotificationConfigUpdateRequest;
  }>(
    "/api/v1/projects/:projectId/alert-notification",
    async (request, reply) => {
      const principal = await requirePrincipal(
        humanAuth,
        request,
        reply,
        "admin",
      );
      if (principal === null) {
        return;
      }
      try {
        return await alerts.updateNotificationConfig(
          principal,
          request.params.projectId,
          request.body,
        );
      } catch (error) {
        return sendAlertError(reply, error);
      }
    },
  );
}

function sendAlertError(reply: FastifyReply, error: unknown) {
  if (error instanceof AlertValidationError) {
    return reply.code(400).send({
      code: "ALERT_INVALID",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  if (error instanceof AlertPermissionError) {
    return reply.code(403).send({
      code: "ALERT_PERMISSION_DENIED",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  if (error instanceof AlertConflictError) {
    return reply.code(409).send({
      code: "ALERT_CONFLICT",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  if (error instanceof AlertNotFoundError) {
    return reply.code(404).send({
      code: "ALERT_NOT_FOUND",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  throw error;
}
