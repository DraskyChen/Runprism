import type {
  ApiErrorResponse,
  IssueCreateRequest,
  IssueDatasetCaseLinkRequest,
  IssueListQuery,
  IssueTraceLinkRequest,
  IssueTraceRemoveRequest,
  IssueUpdateRequest,
} from "@runprism/contracts";
import type { FastifyInstance, FastifyReply } from "fastify";

import type { HumanAuth } from "../../application/auth.js";
import {
  IssueConflictError,
  IssueNotFoundError,
  IssueValidationError,
  type IssueService,
} from "../../application/issues.js";
import { requirePrincipal } from "../auth-context.js";

export function registerIssueRoutes(
  app: FastifyInstance,
  issues: IssueService,
  humanAuth: HumanAuth,
): void {
  app.get<{ Querystring: IssueListQuery }>(
    "/api/v1/issues",
    async (request, reply) => {
      const principal = await requirePrincipal(humanAuth, request, reply);
      if (principal === null) {
        return;
      }
      try {
        return await issues.list(request.query, request.projectId);
      } catch (error) {
        return sendIssueError(reply, error);
      }
    },
  );

  app.get<{ Params: { issueId: string } }>(
    "/api/v1/issues/:issueId",
    async (request, reply) => {
      const principal = await requirePrincipal(humanAuth, request, reply);
      if (principal === null) {
        return;
      }
      try {
        return await issues.get(request.params.issueId, request.projectId);
      } catch (error) {
        return sendIssueError(reply, error);
      }
    },
  );

  app.post<{ Body: IssueCreateRequest }>(
    "/api/v1/issues",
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
        const created = await issues.create(
          request.body ?? ({} as IssueCreateRequest),
          principal,
          request.projectId,
        );
        return reply.code(201).send(created);
      } catch (error) {
        return sendIssueError(reply, error);
      }
    },
  );

  app.post<{ Body: { limit?: number } }>(
    "/api/v1/issues/sync",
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
        return await issues.syncProject(request.projectId, {
          ...(request.body?.limit !== undefined
            ? { limit: request.body.limit }
            : {}),
        });
      } catch (error) {
        return sendIssueError(reply, error);
      }
    },
  );

  app.patch<{
    Params: { issueId: string };
    Body: IssueUpdateRequest;
  }>("/api/v1/issues/:issueId", async (request, reply) => {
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
      return await issues.update(
        request.params.issueId,
        request.body ?? {},
        principal,
        request.projectId,
      );
    } catch (error) {
      return sendIssueError(reply, error);
    }
  });

  app.post<{
    Params: { issueId: string };
    Body: IssueTraceLinkRequest;
  }>("/api/v1/issues/:issueId/traces", async (request, reply) => {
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
      return await issues.linkTrace(
        request.params.issueId,
        request.body ?? ({} as IssueTraceLinkRequest),
        principal,
        request.projectId,
      );
    } catch (error) {
      return sendIssueError(reply, error);
    }
  });

  app.delete<{
    Params: { issueId: string; traceId: string };
    Body: IssueTraceRemoveRequest;
  }>("/api/v1/issues/:issueId/traces/:traceId", async (request, reply) => {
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
      return await issues.removeTrace(
        request.params.issueId,
        request.params.traceId,
        request.body ?? {},
        principal,
        request.projectId,
      );
    } catch (error) {
      return sendIssueError(reply, error);
    }
  });

  app.post<{
    Params: { issueId: string };
    Body: IssueDatasetCaseLinkRequest;
  }>("/api/v1/issues/:issueId/cases", async (request, reply) => {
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
      return await issues.linkDatasetCase(
        request.params.issueId,
        request.body ?? ({} as IssueDatasetCaseLinkRequest),
        principal,
        request.projectId,
      );
    } catch (error) {
      return sendIssueError(reply, error);
    }
  });
}

function sendIssueError(reply: FastifyReply, error: unknown) {
  if (error instanceof IssueValidationError) {
    return reply.code(400).send({
      code: "ISSUE_INVALID",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  if (error instanceof IssueNotFoundError) {
    return reply.code(404).send({
      code: "ISSUE_NOT_FOUND",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  if (error instanceof IssueConflictError) {
    return reply.code(409).send({
      code: "ISSUE_CONFLICT",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  throw error;
}
