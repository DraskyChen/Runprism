import { reserveMemory, releaseMemory } from "./memory-budget.js";
import { redact, REDACTION_RULE_VERSION } from "./attributes.js";
import { context, createContextKey, type Context } from "@opentelemetry/api";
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
  expiresAt?: number;
  maxQueuedBytes?: number;
}

let queuedBytes = 0;
let uploads = 0;
const controllers = new Set<AbortController>();
let activeConfig: Required<ContentCaptureConfig> | undefined;
const RUN_CAPTURE_KEY = createContextKey(
  "runprism.content_capture_enabled",
);

export function configureContentCapture(config: ContentCaptureConfig): void {
  if (!config.enabled) for (const controller of controllers) controller.abort();
  activeConfig = {
    enabled: config.enabled,
    mode: config.mode ?? (config.enabled ? "full" : "metadata_only"),
    sampleRate: config.sampleRate ?? 1,
    endpoint: config.endpoint,
    ownerApp: config.ownerApp,
    token: config.token ?? "",
    timeoutMs: config.timeoutMs ?? 1_000,
    maxBytes: config.maxBytes ?? 2 * 1024 * 1024,
    expiresAt: config.expiresAt ?? Infinity,
    maxQueuedBytes: config.maxQueuedBytes ?? 4 * 1024 * 1024,
  };
}

export async function captureContent(
  contentKind: string,
  value: unknown,
  parent: Context = context.active(),
): Promise<string | undefined> {
  const config = activeConfig;
  if (
    config === undefined ||
    !config.enabled ||
    parent.getValue(RUN_CAPTURE_KEY) === false ||
    Date.now() >= config.expiresAt ||
    value === undefined ||
    value === null
  ) {
    return undefined;
  }

  let serialized: ReturnType<typeof serializeContent>;
  try { serialized = serializeContent(value); } catch { recordTelemetryHealth("contentDropped"); return undefined; }
  if (typeof serialized.content !== "string") { recordTelemetryHealth("contentDropped"); return undefined; }
  const content = redact(serialized.content);
  const bytes = new TextEncoder().encode(content).byteLength;
  if (bytes === 0 || bytes > config.maxBytes || queuedBytes + bytes * 3 > config.maxQueuedBytes || uploads >= 2) {
    recordTelemetryHealth("contentDropped"); return undefined;
  }

  const payload: ContentUploadRequest = {
    ownerApp: config.ownerApp,
    contentKind,
    mediaType: serialized.mediaType,
    captureMode: "full" satisfies ContentRecorded,
    redactionRuleVersion: REDACTION_RULE_VERSION,
    content,
  };

  if (!reserveMemory(bytes * 3)) { recordTelemetryHealth("contentDropped"); return undefined; }
  queuedBytes += bytes * 3; uploads++;
  recordTelemetryHealth("queuedBytes", bytes * 3);
  const controller = new AbortController(); controllers.add(controller);
  try {
    const response = await fetch(config.endpoint, {
      method: "POST",
      credentials: "omit",
      headers: {
        "content-type": "application/json",
        ...(config.token === ""
          ? {}
          : { authorization: `Bearer ${config.token}` }),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.any([AbortSignal.timeout(config.timeoutMs), controller.signal]),
    });
    if (!response.ok) {
      recordTelemetryHealth("contentDropped");
      return undefined;
    }
    const body = (await response.json()) as ContentUploadResponse;
    return controller.signal.aborted ? undefined : body.contentId || undefined;
  } catch {
    recordTelemetryHealth("contentDropped");
    return undefined;
  } finally { controllers.delete(controller); queuedBytes -= bytes * 3; uploads--; releaseMemory(bytes * 3); recordTelemetryHealth("queuedBytes", -bytes * 3); }
}

export function captureDecision(parent: Context): boolean { return parent.getValue(RUN_CAPTURE_KEY) !== false; }
export function withCaptureDecision(parent: Context, enabled: boolean): Context { return parent.setValue(RUN_CAPTURE_KEY, enabled); }
export function createRunCaptureContext(runKey: string, parent: Context): Context {
  const config = activeConfig;
  return parent.setValue(RUN_CAPTURE_KEY, config !== undefined && config.enabled && Date.now() < config.expiresAt && deterministicSample(runKey, config.sampleRate));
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

