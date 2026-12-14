import type {
  ApiErrorResponse,
  ProjectCapturePolicyUpdateRequest,
  ProjectCreateRequest,
  ProjectTokenIssueRequest,
} from "@runprism/contracts";
import type { FastifyInstance, FastifyReply } from "fastify";

import type { HumanAuth } from "../../application/auth.js";
import {
  ProjectConflictError,
  ProjectNotFoundError,
  ProjectPermissionError,
  ProjectValidationError,
  type ProjectService,
} from "../../application/projects.js";
import { requirePrincipal } from "../auth-context.js";

export function registerProjectRoutes(
  app: FastifyInstance,
  projects: ProjectService,
  humanAuth: HumanAuth,
): void {
  app.get("/api/v1/projects", async (request, reply) => {
    const principal = await requirePrincipal(humanAuth, request, reply);
    return principal === null ? undefined : projects.list();
  });

  app.post<{ Body: ProjectCreateRequest }>(
    "/api/v1/projects",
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
          await projects.create(principal, request.body),
        );
      } catch (error) {
        return sendProjectError(reply, error);
      }
    },
  );

  app.get<{ Params: { projectId: string } }>(
    "/api/v1/projects/:projectId/tokens",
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
        return await projects.listTokens(
          principal,
          request.params.projectId,
        );
      } catch (error) {
        return sendProjectError(reply, error);
      }
    },
  );

  app.post<{
    Params: { projectId: string };
    Body: ProjectTokenIssueRequest;
  }>(
    "/api/v1/projects/:projectId/tokens",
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
          await projects.issueToken(
            principal,
            request.params.projectId,
            request.body,
          ),
        );
      } catch (error) {
        return sendProjectError(reply, error);
      }
    },
  );

  app.post<{ Params: { projectId: string; tokenId: string } }>(
    "/api/v1/projects/:projectId/tokens/:tokenId/revoke",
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
        await projects.revokeToken(
          principal,
          request.params.projectId,
          request.params.tokenId,
        );
        return reply.code(204).send();
      } catch (error) {
        return sendProjectError(reply, error);
      }
    },
  );

  app.get<{
    Querystring: {
      projectId: string;
      environment: "prod" | "staging" | "dev" | "test";
    };
  }>("/api/v1/capture-policy", async (request, reply) => {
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
      return await projects.getSignedCapturePolicy(
        principal,
        request.query.projectId,
        request.query.environment,
      );
    } catch (error) {
      return sendProjectError(reply, error);
    }
  });

  app.put<{ Body: ProjectCapturePolicyUpdateRequest }>(
    "/api/v1/capture-policy",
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
        return await projects.updateCapturePolicy(
          principal,
          request.body,
        );
      } catch (error) {
        return sendProjectError(reply, error);
      }
    },
  );
}

function sendProjectError(reply: FastifyReply, error: unknown) {
  if (error instanceof ProjectValidationError) {
    return reply.code(400).send({
      code: "PROJECT_INVALID",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  if (error instanceof ProjectPermissionError) {
    return reply.code(403).send({
      code: "PROJECT_PERMISSION_DENIED",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  if (error instanceof ProjectConflictError) {
    return reply.code(409).send({
      code: "PROJECT_CONFLICT",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  if (error instanceof ProjectNotFoundError) {
    return reply.code(404).send({
      code: "PROJECT_NOT_FOUND",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  throw error;
}
