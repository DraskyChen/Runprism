import type { FastifyInstance } from "fastify";
import type {
  BrowserCredential,
  BrowserIngestService,
  BrowserKeyInput,
} from "../../application/browser-ingest.js";
import type { HumanAuth } from "../../application/auth.js";
import {
  ProjectPermissionError,
  ProjectValidationError,
} from "../../application/projects.js";
import { requirePrincipal } from "../auth-context.js";
declare module "fastify" {
  interface FastifyRequest {
    browserCredential: BrowserCredential | null;
  }
}
const paths = new Map([
  ["/v1/traces", "POST"],
  ["/api/v1/content", "POST"],
  ["/api/v1/feedback", "POST"],
  ["/api/v1/browser/config", "GET"],
]);
export function registerBrowserIngest(
  app: FastifyInstance,
  browser: BrowserIngestService | undefined,
  auth: HumanAuth,
): void {
  app.decorateRequest("browserCredential", null);
  app.addHook("onRequest", async (request, reply) => {
    const path = request.url.split("?")[0]!;
    const origin = request.headers.origin;
    const browserKey =
      request.headers.authorization?.startsWith("Bearer rp_browser_") === true;
    if (
      origin !== undefined &&
      browser !== undefined &&
      paths.has(path) &&
      (await browser.hasOrigin(origin))
    ) {
      reply
        .header("Access-Control-Allow-Origin", origin)
        .header("Vary", "Origin")
        .header("Access-Control-Expose-Headers", "Retry-After");
    }
    if (request.method === "OPTIONS" && paths.has(path)) {
      const headers = (request.headers["access-control-request-headers"] ?? "")
        .toString()
        .toLowerCase()
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean);
      if (
        origin === undefined ||
        reply.getHeader("Access-Control-Allow-Origin") === undefined ||
        request.headers["access-control-request-method"] !== paths.get(path) ||
        headers.some(
          (value) => !["content-type", "authorization"].includes(value),
        )
      ) {
        return reply
          .code(403)
          .send({
            code: "BROWSER_CORS_DENIED",
            message: "Origin, method or headers are not allowed",
          });
      }
      return reply
        .header("Access-Control-Allow-Methods", `${paths.get(path)}, OPTIONS`)
        .header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        .header("Access-Control-Max-Age", "300")
        .code(204)
        .send();
    }
    if (!browserKey) return;
    if (paths.get(path) !== request.method)
      return reply
        .code(403)
        .send({
          code: "BROWSER_PERMISSION_DENIED",
          message: "Browser credentials cannot access this endpoint",
        });
    const credential = await browser?.authenticate(
      request.headers.authorization,
      origin,
    );
    if (credential === undefined || credential === null)
      return reply
        .code(401)
        .send({
          code: "BROWSER_UNAUTHORIZED",
          message: "Invalid browser credential or origin",
        });
    request.browserCredential = credential;
    request.projectId = credential.projectId;
  });
  app.addHook("preHandler", async (request, reply) => {
    const credential = request.browserCredential;
    if (credential === null || browser === undefined) return;
    const path = request.url.split("?")[0]!;
    let bytes = 0;
    if (request.body !== undefined)
      bytes = Buffer.isBuffer(request.body)
        ? request.body.byteLength
        : Buffer.byteLength(JSON.stringify(request.body));
    if (bytes > (path === "/api/v1/content" ? 300 * 1024 : 256 * 1024))
      return reply
        .code(413)
        .send({
          code: "BROWSER_BODY_TOO_LARGE",
          message: "Browser request exceeds its byte limit",
        });
    const policy = await browser.config(credential);
    let contentBytes = 0;
    if (path === "/api/v1/content") {
      const body = request.body as Record<string, unknown> | null;
      if (policy.captureMode !== "full")
        return reply
          .code(403)
          .send({
            code: "BROWSER_CONTENT_DISABLED",
            message: "Content capture is disabled by project policy",
          });
      if (
        typeof body?.content !== "string" ||
        body.captureMode !== "full" ||
        typeof body.mediaType !== "string" ||
        !/^(text\/plain(; charset=utf-8)?|application\/json)$/.test(
          body.mediaType,
        )
      )
        return reply
          .code(400)
          .send({
            code: "BROWSER_CONTENT_INVALID",
            message: "Only text content is supported",
          });
      if (
        typeof body.contentKind !== "string" ||
        typeof body.redactionRuleVersion !== "string" ||
        !body.redactionRuleVersion.trim()
      )
        return reply
          .code(400)
          .send({
            code: "BROWSER_CONTENT_INVALID",
            message: "Content metadata is required",
          });
      contentBytes = Buffer.byteLength(body.content);
      if (contentBytes > policy.contentMaxBytes)
        return reply
          .code(413)
          .send({
            code: "BROWSER_CONTENT_TOO_LARGE",
            message: "Content exceeds its byte limit",
          });
      body.ownerApp = credential.browser.appName;
    }
    if (!(await browser.reserve(credential, request.ip, bytes, contentBytes)))
      return reply
        .header("Retry-After", "60")
        .code(429)
        .send({
          code: "BROWSER_QUOTA_EXCEEDED",
          message: "Browser write quota exceeded",
        });
    if (path === "/api/v1/feedback") {
      const body = request.body as Record<string, unknown> | null;
      if (
        typeof body?.eventId !== "string" ||
        typeof body.type !== "string" ||
        ["spanId", "actorRef", "comment"].some(
          (key) => body[key] !== undefined && typeof body[key] !== "string",
        )
      )
        return reply
          .code(400)
          .send({
            code: "BROWSER_FEEDBACK_INVALID",
            message: "Invalid feedback fields",
          });
      if (
        typeof body?.traceId !== "string" ||
        !/^[0-9a-f]{32}$/.test(body.traceId) ||
        !(await browser.ownsTrace(body.traceId, credential))
      )
        return reply
          .code(404)
          .send({ code: "TRACE_NOT_FOUND", message: "Trace not found" });
    }
  });
  app.options("/v1/traces", async () => undefined);
  for (const path of [...paths.keys()].filter(
    (value) => value !== "/v1/traces",
  ))
    app.options(path, async () => undefined);
  app.get("/api/v1/browser/config", async (request, reply) => {
    if (request.browserCredential === null || browser === undefined)
      return reply
        .code(401)
        .send({
          code: "BROWSER_UNAUTHORIZED",
          message: "Browser credential required",
        });
    return reply
      .header("Cache-Control", "no-store")
      .send(await browser.config(request.browserCredential));
  });
  app.post<{ Params: { projectId: string }; Body: BrowserKeyInput }>(
    "/api/v1/projects/:projectId/browser-keys",
    async (request, reply) => {
      const principal = await requirePrincipal(auth, request, reply, "admin");
      if (principal === null) return;
      if (browser === undefined) return reply.code(503).send();
      try {
        return reply
          .header("Cache-Control", "no-store")
          .code(201)
          .send(
            await browser.issue(
              principal,
              request.params.projectId,
              request.body,
            ),
          );
      } catch (error) {
        if (
          error instanceof ProjectValidationError ||
          error instanceof ProjectPermissionError
        )
          return reply
            .code(400)
            .send({ code: "BROWSER_KEY_INVALID", message: error.message });
        throw error;
      }
    },
  );
  app.get<{ Params: { projectId: string } }>(
    "/api/v1/projects/:projectId/browser-keys",
    async (request, reply) => {
      const principal = await requirePrincipal(auth, request, reply, "admin");
      if (principal === null) return;
      if (browser === undefined) return reply.code(503).send();
      try {
        return {
          items: await browser.list(principal, request.params.projectId),
        };
      } catch (error) {
        if (error instanceof ProjectValidationError)
          return reply
            .code(400)
            .send({ code: "BROWSER_KEY_INVALID", message: error.message });
        throw error;
      }
    },
  );
  app.delete<{ Params: { projectId: string; id: string } }>(
    "/api/v1/projects/:projectId/browser-keys/:id",
    async (request, reply) => {
      const principal = await requirePrincipal(auth, request, reply, "admin");
      if (principal === null) return;
      if (browser === undefined) return reply.code(503).send();
      try {
        return reply
          .code(
            (await browser.revoke(
              principal,
              request.params.projectId,
              request.params.id,
            ))
              ? 204
              : 404,
          )
          .send();
      } catch (error) {
        if (error instanceof ProjectValidationError)
          return reply
            .code(400)
            .send({ code: "BROWSER_KEY_INVALID", message: error.message });
        throw error;
      }
    },
  );
}
