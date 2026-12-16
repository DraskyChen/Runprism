import type { ApiErrorResponse } from "@runprism/contracts";
import type { FastifyInstance } from "fastify";

import type { IngestRequestAuthorizer } from "../../application/dependencies.js";
import {
  InvalidOtlpBatchError,
  BrowserDecodedLimitError,
  BrowserIngestQuotaError,
  type OtlpIngestService,
} from "../../application/ingest.js";

export function registerOtlpIngestRoute(
  app: FastifyInstance,
  ingest: OtlpIngestService,
  authorizeIngest: IngestRequestAuthorizer,
  browser?: import("../../application/browser-ingest.js").BrowserIngestService,
): void {
  app.post<{ Body: Buffer }>("/v1/traces", async (request, reply) => {
    const apiKey = request.headers["x-api-key"];
    const principal = await authorizeIngest({
      authorization: request.headers.authorization,
      origin: request.headers.origin,
      apiKey: typeof apiKey === "string" ? apiKey : apiKey?.[0],
    });
    if (principal === null) {
      const error: ApiErrorResponse = {
        code: "INGEST_UNAUTHORIZED",
        message: "Invalid agent ingest credential",
      };
      return reply.code(401).send(error);
    }
    if (!principal.scopes.includes("ingest")) {
      return reply.code(403).send({
        code: "INGEST_SCOPE_REQUIRED",
        message: "The ingest scope is required",
      } satisfies ApiErrorResponse);
    }

    const payload = Buffer.isBuffer(request.body)
      ? request.body
      : Buffer.from(request.body ?? []);

    try {
      const result = await ingest.receive(payload, {
        projectId: principal.projectId,
        credentialKind: principal.credentialKind,
        browserKeyId: principal.browser?.id,
        browser: principal.browser,
        reserveDecoded:
          request.browserCredential !== null && browser !== undefined
            ? (bytes) =>
                browser.reserveDecoded(
                  request.browserCredential!,
                  request.ip,
                  bytes,
                )
            : undefined,
      });
      return reply
        .header("content-type", "application/x-protobuf")
        .send(Buffer.from(result.responseBody));
    } catch (error) {
      if (error instanceof BrowserDecodedLimitError)
        return reply
          .code(413)
          .send({
            code: "BROWSER_DECODED_TOO_LARGE",
            message: "Decoded batch exceeds its limit",
          });
      if (error instanceof BrowserIngestQuotaError)
        return reply
          .header("Retry-After", "60")
          .code(429)
          .send({
            code: "BROWSER_QUOTA_EXCEEDED",
            message: "Browser storage quota exceeded",
          });
      if (error instanceof InvalidOtlpBatchError) {
        const response: ApiErrorResponse = {
          code: "OTLP_INGEST_FAILED",
          message: "Invalid OTLP trace batch",
        };
        return reply.code(400).send(response);
      }

      request.log.error(error, "Failed to persist OTLP trace batch");
      const response: ApiErrorResponse = {
        code: "OTLP_INGEST_UNAVAILABLE",
        message: "Trace ingest is temporarily unavailable",
      };
      return reply.code(503).send(response);
    }
  });
}
