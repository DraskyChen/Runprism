import type {
  ApiErrorResponse,
  ReplayExecuteRequest,
  ReplayTargetCreateRequest,
  ReplayTargetUpdateRequest,
} from "@runprism/contracts";
import type { FastifyInstance, FastifyReply } from "fastify";

import type { HumanAuth } from "../../application/auth.js";
import {
  ReplayBudgetExceededError,
  ReplayExecutionError,
  ReplayNotFoundError,
  ReplayPermissionError,
  ReplayTargetDisabledError,
  ReplayValidationError,
  type ReplayService,
} from "../../application/replay.js";
import { requirePrincipal } from "../auth-context.js";

export function registerReplayRoutes(
  app: FastifyInstance,
  replay: ReplayService,
  humanAuth: HumanAuth,
): void {
  app.get("/api/v1/replay/config", async (request, reply) => {
    const principal = await requirePrincipal(humanAuth, request, reply);
    if (principal === null) {
      return;
    }
    return replay.getConfig(principal, request.projectId);
  });

  app.post<{ Body: ReplayTargetCreateRequest }>(
    "/api/v1/replay/targets",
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
        return reply
          .code(201)
          .send(
            await replay.createTarget(
              principal,
              request.body,
              request.projectId,
            ),
          );
      } catch (error) {
        return sendReplayError(reply, error);
      }
    },
  );

  app.patch<{
    Params: { targetId: string };
    Body: ReplayTargetUpdateRequest;
  }>("/api/v1/replay/targets/:targetId", async (request, reply) => {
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
      return await replay.updateTarget(
        request.params.targetId,
        request.body,
        request.projectId,
      );
    } catch (error) {
      return sendReplayError(reply, error);
    }
  });

  app.delete<{ Params: { targetId: string } }>(
    "/api/v1/replay/targets/:targetId",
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
        await replay.deleteTarget(request.params.targetId, request.projectId);
        return reply.code(204).send();
      } catch (error) {
        return sendReplayError(reply, error);
      }
    },
  );

  app.post<{ Body: ReplayExecuteRequest }>(
    "/api/v1/replay/execute",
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
        return await replay.execute(principal, request.body, request.projectId);
      } catch (error) {
        return sendReplayError(reply, error);
      }
    },
  );
}

function sendReplayError(reply: FastifyReply, error: unknown) {
  if (error instanceof ReplayValidationError) {
    return reply.code(400).send({
      code: "REPLAY_INVALID",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  if (error instanceof ReplayPermissionError) {
    return reply.code(403).send({
      code: "REPLAY_PERMISSION_DENIED",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  if (error instanceof ReplayNotFoundError) {
    return reply.code(404).send({
      code: "REPLAY_NOT_FOUND",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  if (error instanceof ReplayTargetDisabledError) {
    return reply.code(409).send({
      code: "REPLAY_TARGET_DISABLED",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  if (error instanceof ReplayBudgetExceededError) {
    return reply.code(429).send({
      code: "REPLAY_BUDGET_EXCEEDED",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  if (error instanceof ReplayExecutionError) {
    return reply.code(502).send({
      code: "REPLAY_EXECUTION_FAILED",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  throw error;
}
