import { redact, REDACTION_RULE_VERSION } from "./attributes.js";
import { context, createContextKey } from "@opentelemetry/api";
import type { ContentRecorded } from "./generated.js";
import { recordTelemetryHealth } from "./telemetry-health.js";

interface ContentUploadRequest {
  ownerApp: string;
  contentKind: string;
  mediaType: string;
  captureMode: ContentRecorded;
  redactionRuleVersion: string;
  content: string;
}

interface ContentUploadResponse {
  contentId?: string;
}

export interface ContentCaptureConfig {
  enabled: boolean;
  mode?: "full" | "metadata_only";
  sampleRate?: number;
  endpoint: string;
  ownerApp: string;
  token?: string;
  timeoutMs?: number;
  maxBytes?: number;
}

let activeConfig: Required<ContentCaptureConfig> | undefined;
const RUN_CAPTURE_KEY = createContextKey(
  "runprism.content_capture_enabled",
);

export function configureContentCapture(config: ContentCaptureConfig): void {
  activeConfig = {
    enabled: config.enabled,
    mode: config.mode ?? (config.enabled ? "full" : "metadata_only"),
    sampleRate: config.sampleRate ?? 1,
    endpoint: config.endpoint,
    ownerApp: config.ownerApp,
    token: config.token ?? "",
    timeoutMs: config.timeoutMs ?? 1_000,
    maxBytes: config.maxBytes ?? 2 * 1024 * 1024,
  };
}

export async function captureContent(
  contentKind: string,
  value: unknown,
): Promise<string | undefined> {
  const config = activeConfig;
  if (
    config === undefined ||
    !config.enabled ||
    !captureAllowedForActiveContext() ||
    value === undefined ||
    value === null
  ) {
    return undefined;
  }

  const serialized = serializeContent(value);
  const content = redact(serialized.content);
  const bytes = Buffer.byteLength(content, "utf8");
  if (bytes === 0 || bytes > config.maxBytes) {
    return undefined;
  }

  const payload: ContentUploadRequest = {
    ownerApp: config.ownerApp,
    contentKind,
    mediaType: serialized.mediaType,
    captureMode: "full" satisfies ContentRecorded,
    redactionRuleVersion: REDACTION_RULE_VERSION,
    content,
  };

  try {
    const response = await fetch(config.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(config.token === ""
          ? {}
          : { authorization: `Bearer ${config.token}` }),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(config.timeoutMs),
    });
    if (!response.ok) {
      recordTelemetryHealth("contentDropped");
      return undefined;
    }
    const body = (await response.json()) as ContentUploadResponse;
    return body.contentId || undefined;
  } catch {
    recordTelemetryHealth("contentDropped");
    return undefined;
  }
}

export function withRunCaptureDecision<T>(
  runKey: string,
  operation: () => T,
): T {
  const config = activeConfig;
  if (config === undefined || !config.enabled) {
    return operation();
  }
  const sample =
    config.sampleRate >= 1
      ? true
      : config.sampleRate <= 0
        ? false
        : deterministicSample(runKey, config.sampleRate);
  return context.with(
    context.active().setValue(RUN_CAPTURE_KEY, sample),
    operation,
  );
}

function captureAllowedForActiveContext(): boolean {
  return context.active().getValue(RUN_CAPTURE_KEY) !== false;
}

function deterministicSample(key: string, rate: number): boolean {
  let hash = 2166136261;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 0x1_0000_0000 < rate;
}

function serializeContent(value: unknown): {
  content: string;
  mediaType: string;
} {
  if (typeof value === "string") {
    return { content: value, mediaType: "text/plain; charset=utf-8" };
  }
  return {
    content: JSON.stringify(value, null, 2),
    mediaType: "application/json",
  };
}

