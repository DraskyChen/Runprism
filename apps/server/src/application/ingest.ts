import type { CanonicalSpan } from "@runprism/contracts";

import { DEFAULT_PROJECT_ID } from "./projects.js";

export interface RejectedSpan {
  traceId?: string;
  spanId?: string;
  reason: string;
}

export interface DecodedIngestBatch {
  spans: CanonicalSpan[];
  rejected: RejectedSpan[];
}

export interface IngestBatchWrite extends DecodedIngestBatch {
  payload: Uint8Array;
  projectId: string;
  credentialKind?: "project_token" | "browser";
  browserKeyId?: string;
}

export interface IngestWriteReceipt {
  acceptedCount: number;
  rejectedCount: number;
}

export interface OtlpCodec {
  decode(
    payload: Uint8Array,
    limits?: { maxSpans: number },
  ): Promise<DecodedIngestBatch>;
  encodeResponse(
    rejectedCount: number,
    errorMessage: string,
  ): Promise<Uint8Array>;
}

export interface TraceBatchWriter {
  persist(input: IngestBatchWrite): Promise<IngestWriteReceipt>;
}

export interface IngestResponse {
  acceptedCount: number;
  rejectedCount: number;
  responseBody: Uint8Array;
}

export interface OtlpIngestService {
  receive(
    payload: Uint8Array,
    context?: {
      projectId?: string;
      credentialKind?: "project_token" | "browser";
      browserKeyId?: string;
      browser?: import("./browser-ingest.js").BrowserKeyRecord;
      reserveDecoded?: (bytes: number) => Promise<boolean>;
    },
  ): Promise<IngestResponse>;
}

export class BrowserIngestQuotaError extends Error {}
export class BrowserDecodedLimitError extends Error {}

export class InvalidOtlpBatchError extends Error {
  constructor(cause: unknown) {
    super("Invalid OTLP trace batch", { cause });
    this.name = "InvalidOtlpBatchError";
  }
}

export function isSpanBeyondLateness(
  spanEnd: Date,
  receivedAt: Date,
  maxLatenessHours: number,
): boolean {
  return (
    spanEnd.getTime() < receivedAt.getTime() - maxLatenessHours * 60 * 60 * 1000
  );
}

export function createOtlpIngestService(
  codec: OtlpCodec,
  writer: TraceBatchWriter,
): OtlpIngestService {
  return {
    async receive(payload, requestContext) {
      let decoded: DecodedIngestBatch;
      try {
        decoded = await codec.decode(
          payload,
          requestContext?.credentialKind === "browser"
            ? { maxSpans: 128 }
            : undefined,
        );
      } catch (error) {
        throw new InvalidOtlpBatchError(error);
      }
      if (requestContext?.credentialKind === "browser") {
        if (requestContext.browser === undefined || requestContext.browserKeyId === undefined) throw new InvalidOtlpBatchError("Browser credential binding required");
        if (decoded.spans.length + decoded.rejected.length > 128)
          throw new InvalidOtlpBatchError("Browser span count exceeded");
        if (decoded.rejected.length > 0)
          throw new InvalidOtlpBatchError("Invalid browser span");
        for (const span of decoded.spans) {
          if (
            ![
              span.attributes,
              span.resourceAttributes,
              ...span.events.map((event) => event.attributes),
            ].every(validBrowserAttributes)
          )
            throw new InvalidOtlpBatchError(
              "Browser attribute limits exceeded",
            );
          if (
            span.attributes["agent.ingest.credential_kind"] !== undefined ||
            Object.keys(span.resourceAttributes).length > 128 ||
            Object.keys(span.attributes).length > 128 ||
            span.events.length > 64
          )
            throw new InvalidOtlpBatchError("Browser decoded limits exceeded");
          span.resourceAttributes["agent.app.name"] =
            requestContext.browser!.appName;
          span.resourceAttributes["deployment.environment.name"] =
            requestContext.browser!.environment;
          span.environment = requestContext.browser!.environment;
          span.resourceAttributes["agent.ingest.credential_kind"] = "browser";
          span.resourceAttributes["agent.ingest.browser_key_id"] =
            requestContext.browserKeyId!;
        }
      }
      for (const span of decoded.spans) {
        for (const attributes of [span.attributes, span.resourceAttributes])
          for (const key of Object.keys(attributes))
            if (key.startsWith("agent.ingest.")) delete attributes[key];
        span.resourceAttributes["agent.ingest.credential_kind"] =
          requestContext?.credentialKind ?? "project_token";
        if (requestContext?.browserKeyId !== undefined)
          span.resourceAttributes["agent.ingest.browser_key_id"] =
            requestContext.browserKeyId;
      }
      if (requestContext?.credentialKind === "browser") {
        let storageBytes = 0;
        for (const span of decoded.spans) {
          storageBytes += new TextEncoder().encode(
            JSON.stringify(span),
          ).byteLength;
          if (storageBytes > 1024 * 1024)
            throw new BrowserDecodedLimitError(
              "Decoded browser batch exceeds 1 MiB",
            );
        }
        if (
          requestContext.reserveDecoded !== undefined &&
          !(await requestContext.reserveDecoded(storageBytes))
        )
          throw new BrowserIngestQuotaError("Browser storage quota exceeded");
      }
      const persisted = await writer.persist({
        payload,
        ...decoded,
        projectId: requestContext?.projectId ?? DEFAULT_PROJECT_ID,
        credentialKind: requestContext?.credentialKind,
        browserKeyId: requestContext?.browserKeyId,
      });
      const responseBody = await codec.encodeResponse(
        persisted.rejectedCount,
        persisted.rejectedCount === 0
          ? ""
          : `${persisted.rejectedCount} span(s) rejected`,
      );
      return {
        acceptedCount: persisted.acceptedCount,
        rejectedCount: persisted.rejectedCount,
        responseBody,
      };
    },
  };
}

function validBrowserAttributes(attributes: Record<string, unknown>): boolean {
  const entries = Object.entries(attributes);
  const valid = (value: unknown): boolean =>
    typeof value === "string"
      ? value.length <= 1024
      : typeof value === "boolean" ||
        (typeof value === "number" && Number.isFinite(value));
  return (
    entries.length <= 128 &&
    entries.every(
      ([key, value]) =>
        key.length <= 128 &&
        (Array.isArray(value)
          ? value.length <= 20 && value.every(valid)
          : valid(value)),
    )
  );
}
