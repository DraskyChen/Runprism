import type {
  ApiErrorResponse,
  ContentUploadRequest,
  ContentUploadResponse,
} from "@runprism/contracts";
import type { FastifyInstance } from "fastify";

import {
  contentFileExtension,
  ContentExpiredError,
  ContentNotFoundError,
  ContentStorageError,
  ContentTooLargeError,
  InvalidContentError,
  type ContentService,
} from "../../application/content.js";
import {
  canViewContent,
  type HumanAuth,
} from "../../application/auth.js";
import type { IngestRequestAuthorizer } from "../../application/dependencies.js";
import type { ProjectService } from "../../application/projects.js";
import {
  HUMAN_SESSION_COOKIE,
  requireProjectPrincipal,
} from "../auth-context.js";

export function registerContentRoutes(
  app: FastifyInstance,
  content: ContentService,
  authorizeIngest: IngestRequestAuthorizer,
  humanAuth: HumanAuth,
  projects: ProjectService,
): void {
  app.post<{ Body: ContentUploadRequest }>(
    "/api/v1/content",
    async (request, reply) => {
      const apiKey = request.headers["x-api-key"];
      const principal = await authorizeIngest({
        authorization: request.headers.authorization,
        origin: request.headers.origin,
        apiKey: typeof apiKey === "string" ? apiKey : apiKey?.[0],
      });
      if (principal === null) {
        const error: ApiErrorResponse = {
          code: "CONTENT_UNAUTHORIZED",
          message: "Invalid content upload credential",
        };
        return reply.code(401).send(error);
      }
      if (!principal.scopes.includes("ingest")) {
        return reply.code(403).send({
          code: "CONTENT_SCOPE_REQUIRED",
          message: "The ingest scope is required",
        } satisfies ApiErrorResponse);
      }

      try {
        const record = await content.upload(
          {
            ownerApp: request.body.ownerApp,
            contentKind: request.body.contentKind,
            mediaType: request.body.mediaType,
            captureMode: request.body.captureMode,
            redactionRuleVersion: request.body.redactionRuleVersion,
            body: Buffer.from(request.body.content, "utf8"),
          },
          { projectId: principal.projectId, browserKeyId: principal.browser?.id },
        );
        const response: ContentUploadResponse = {
          contentId: record.contentId,
          sizeBytes: record.sizeBytes,
          sha256: record.sha256,
          status: record.status,
        };
        return reply.code(201).send(response);
      } catch (error) {
        if (error instanceof ContentTooLargeError) {
          return reply.code(413).send({
            code: "CONTENT_TOO_LARGE",
            message: error.message,
          } satisfies ApiErrorResponse);
        }
        if (error instanceof InvalidContentError) {
          return reply.code(400).send({
            code: "CONTENT_INVALID",
            message: error.message,
          } satisfies ApiErrorResponse);
        }
        request.log.error(error, "Failed to store content");
        return reply.code(503).send({
          code: "CONTENT_UNAVAILABLE",
          message: "Content storage is temporarily unavailable",
        } satisfies ApiErrorResponse);
      }
    },
  );

  app.get<{ Params: { contentId: string } }>(
    "/api/v1/content/:contentId",
    async (request, reply) => {
      const hasProjectCredential =
        request.headers.authorization !== undefined ||
        request.headers["x-api-key"] !== undefined;
      const projectPrincipal = hasProjectCredential
        ? await requireProjectPrincipal(
            projects,
            request,
            reply,
            ["datasets:content:read"],
          )
        : null;
      if (hasProjectCredential && projectPrincipal === null) {
        return;
      }
      const principal = hasProjectCredential
        ? null
        : await humanAuth.authenticate(
            request.cookies[HUMAN_SESSION_COOKIE],
          );
      if (principal === null && projectPrincipal === null) {
        return;
      }
      if (principal !== null && !canViewContent(principal.role)) {
        await content.auditDenied(request.params.contentId, principal.subject);
        return reply.code(403).send({
          code: "PERMISSION_DENIED",
          message: "Content viewing permission required",
        } satisfies ApiErrorResponse);
      }
      if (!UUID_PATTERN.test(request.params.contentId)) {
        return reply.code(404).send({
          code: "CONTENT_NOT_FOUND",
          message: "Content not found",
        } satisfies ApiErrorResponse);
      }

      try {
        const actorSubject =
          principal?.subject ??
          `project-token:${projectPrincipal?.tokenId ?? "unknown"}`;
        const stored = await content.get(
          request.params.contentId,
          actorSubject,
        );
        if (
          projectPrincipal !== null &&
          stored.metadata.projectId !== projectPrincipal.projectId
        ) {
          await content.auditDenied(
            request.params.contentId,
            actorSubject,
          );
          return reply.code(404).send({
            code: "CONTENT_NOT_FOUND",
            message: "Content not found",
          } satisfies ApiErrorResponse);
        }
        if (
          principal !== null &&
          stored.metadata.projectId !== request.projectId
        ) {
          await content.auditDenied(
            request.params.contentId,
            actorSubject,
          );
          return reply.code(404).send({
            code: "CONTENT_NOT_FOUND",
            message: "Content not found",
          } satisfies ApiErrorResponse);
        }
        return reply
          .type(stored.metadata.mediaType)
          .header(
            "content-disposition",
            `inline; filename="${stored.metadata.contentId}.${contentFileExtension(stored.metadata.mediaType)}"`,
          )
          .header("cache-control", "private, no-store")
          .send(stored.body);
      } catch (error) {
        if (error instanceof ContentExpiredError) {
          return reply.code(410).send({
            code: "CONTENT_EXPIRED",
            message: error.message,
          } satisfies ApiErrorResponse);
        }
        if (error instanceof ContentNotFoundError) {
          return reply.code(404).send({
            code: "CONTENT_NOT_FOUND",
            message: error.message,
          } satisfies ApiErrorResponse);
        }
        if (error instanceof ContentStorageError) {
          return reply.code(503).send({
            code: "CONTENT_UNAVAILABLE",
            message: error.message,
          } satisfies ApiErrorResponse);
        }
        throw error;
      }
    },
  );
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

