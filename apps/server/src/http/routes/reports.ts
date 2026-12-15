import type {
  ApiErrorResponse,
  ReleaseReportCreateRequest,
} from "@runprism/contracts";
import type { FastifyInstance, FastifyReply } from "fastify";

import type { HumanAuth } from "../../application/auth.js";
import {
  ReleaseReportNotFoundError,
  ReleaseReportValidationError,
  type ReleaseReportService,
} from "../../application/reports.js";
import { requirePrincipal } from "../auth-context.js";

export function registerReportRoutes(
  app: FastifyInstance,
  reports: ReleaseReportService,
  humanAuth: HumanAuth,
): void {
  app.get<{ Querystring: { limit?: number } }>(
    "/api/v1/reports",
    async (request, reply) => {
      const principal = await requirePrincipal(humanAuth, request, reply);
      if (principal === null) {
        return;
      }
      try {
        return await reports.list(request.query, request.projectId);
      } catch (error) {
        return sendReportError(reply, error);
      }
    },
  );

  app.get<{ Params: { reportId: string } }>(
    "/api/v1/reports/:reportId",
    async (request, reply) => {
      const principal = await requirePrincipal(humanAuth, request, reply);
      if (principal === null) {
        return;
      }
      try {
        return await reports.get(request.params.reportId, request.projectId);
      } catch (error) {
        return sendReportError(reply, error);
      }
    },
  );

  app.get<{
    Params: { reportId: string };
    Querystring: { baseUrl?: string };
  }>("/api/v1/reports/:reportId/markdown", async (request, reply) => {
    const principal = await requirePrincipal(humanAuth, request, reply);
    if (principal === null) {
      return;
    }
    try {
      const baseUrl =
        request.query.baseUrl?.trim() ||
        process.env["RUNPRISM_PUBLIC_URL"] ||
        `${request.protocol}://${request.headers.host ?? "localhost:3000"}`;
      const markdown = await reports.getMarkdown(
        request.params.reportId,
        baseUrl,
        request.projectId,
      );
      return reply.type("text/markdown; charset=utf-8").send(markdown);
    } catch (error) {
      return sendReportError(reply, error);
    }
  });

  app.post<{ Body: ReleaseReportCreateRequest }>(
    "/api/v1/reports",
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
        const created = await reports.create(
          request.body ?? ({} as ReleaseReportCreateRequest),
          principal,
          request.projectId,
        );
        return reply.code(201).send(created);
      } catch (error) {
        return sendReportError(reply, error);
      }
    },
  );
}

function sendReportError(reply: FastifyReply, error: unknown) {
  if (error instanceof ReleaseReportValidationError) {
    return reply.code(400).send({
      code: "RELEASE_REPORT_INVALID",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  if (error instanceof ReleaseReportNotFoundError) {
    return reply.code(404).send({
      code: "RELEASE_REPORT_NOT_FOUND",
      message: error.message,
    } satisfies ApiErrorResponse);
  }
  throw error;
}
