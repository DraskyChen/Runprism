import { configureFeedback } from "./feedback.js";
import { configureMemoryBudget } from "./memory-budget.js";
import { resourceFromAttributes } from "@opentelemetry/resources";
import {
  TracerProvider,
  AlwaysOnSampler,
  type TracerProvider as Provider,
} from "@opentelemetry/sdk-trace";
import {
  BrowserSpanProcessor,
  type BrowserExportConfig,
  type FlushOptions,
  type FlushResult,
} from "./browser-exporter.js";
import { configureContentCapture } from "./content.js";
import { SDK_NAME, SCHEMA_VERSION, type Environment } from "./generated.js";
import { SDK_VERSION } from "./version.js";
import { recordTelemetryHealth } from "./telemetry-health.js";
import {
  setRuntimeState,
  flushPendingTelemetry,
  pendingTelemetryCount,
  closeOpenRuns,
} from "./runtime-state.js";
export {
  getAgentTracer,
  getConfiguredBaseUrl,
  getConfiguredServiceVersion,
} from "./runtime-state.js";
export type { FlushOptions, FlushResult } from "./browser-exporter.js";

export interface TracingConfig extends BrowserExportConfig {
  serviceName: string;
  serviceVersion: string;
  appName: string;
  environment: Environment;
  team?: string;
  contentCapture?: "full" | "metadata_only";
  contentEndpoint?: string;
  contentTimeoutMs?: number;
  contentMaxBytes?: number;
  lifecycle?: { flushOnHidden?: boolean; keepaliveBudgetBytes?: number };
  /** The host retains ownership; shutdownTracing never shuts this provider down. */
  tracerProvider?: Pick<Provider, "getTracer" | "forceFlush">;
}
interface BrowserPolicy {
  appName: string;
  environment: Environment;
  captureMode: "full" | "metadata_only";
  sampleRate: number;
  contentMaxBytes: number;
  expiresAt: string;
  maxSpans: number;
  maxBytes: number;
}
let active:
  | {
      provider: Pick<Provider, "getTracer" | "forceFlush">;
      processor?: BrowserSpanProcessor;
      cleanup: () => void;
    }
  | undefined;
let configuring = false;
export async function configureTracing(config: TracingConfig): Promise<void> {
  if (active !== undefined || configuring)
    throw new Error("Runprism tracing has already been configured");
  configuring = true;
  try {
    const receiver = new URL(config.endpoint);
    if (
      !/^rp_browser_[A-Za-z0-9_-]+$/.test(config.browserKey) ||
      (receiver.protocol !== "https:" &&
        !(
          receiver.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(receiver.hostname)
        ))
    )
      throw new Error("Invalid browser receiver configuration");
    const policy = await loadPolicy(config);
    configureMemoryBudget(
      Number.isFinite(config.queue?.maxBytes)
        ? Math.max(1024, Math.min(config.queue!.maxBytes!, 16 * 1024 * 1024))
        : 4 * 1024 * 1024,
    );
    configureFeedback({
      endpoint: new URL("/api/v1/feedback", config.endpoint).toString(),
      headers: { authorization: `Bearer ${config.browserKey}` },
      flush: () => forceFlushTracing(),
    });
    const processor =
      config.tracerProvider === undefined
        ? new BrowserSpanProcessor({
            ...config,
            batch: {
              ...config.batch,
              maxSpans: Math.min(
                config.batch?.maxSpans ?? 32,
                policy?.maxSpans ?? 32,
              ),
              maxBytes: Math.min(
                config.batch?.maxBytes ?? 262144,
                policy?.maxBytes ?? 262144,
              ),
            },
            keepaliveBudgetBytes: config.lifecycle?.keepaliveBudgetBytes,
          })
        : undefined;
    const provider =
      config.tracerProvider ??
      new TracerProvider({
        sampler: new AlwaysOnSampler(),
        spanProcessors: processor === undefined ? [] : [processor],
        spanLimits: {
          attributeCountLimit: 128,
          attributeValueLengthLimit: 1024,
          eventCountLimit: 64,
          attributePerEventCountLimit: 32,
        },
        resource: resourceFromAttributes({
          "service.name": config.serviceName,
          "service.version": config.serviceVersion,
          "deployment.environment.name": config.environment,
          "agent.app.name": config.appName,
          "agent.sdk.name": SDK_NAME,
          "agent.sdk.version": SDK_VERSION,
          "agent.sdk.runtime":
            typeof document === "undefined" ? "worker" : "browser",
          "agent.schema.version": SCHEMA_VERSION,
          ...(config.team === undefined ? {} : { "agent.team": config.team }),
        }),
      });
    setRuntimeState({
      tracer: provider.getTracer(SDK_NAME, SDK_VERSION),
      serviceVersion: config.serviceVersion,
      endpoint: config.endpoint,
    });
    const applyPolicy = (policy: BrowserPolicy | undefined) => {
      configureContentCapture({
        enabled:
          config.contentCapture === "full" && policy?.captureMode === "full",
        sampleRate: policy?.sampleRate ?? 0,
        endpoint:
          config.contentEndpoint ??
          new URL("/api/v1/content", config.endpoint).toString(),
        token: config.browserKey,
        ownerApp: config.appName,
        timeoutMs: config.contentTimeoutMs ?? 1000,
        maxBytes: Math.min(
          config.contentMaxBytes ?? 262144,
          policy?.contentMaxBytes ?? 262144,
        ),
        expiresAt: policy === undefined ? 0 : Date.parse(policy.expiresAt),
        maxQueuedBytes: config.queue?.maxBytes ?? 4 * 1024 * 1024,
      });
    };
    applyPolicy(policy);
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    const refreshPolicy = async () => {
      const policy = await loadPolicy(config);
      if (disposed) return;
      applyPolicy(policy);
      refreshTimer = setTimeout(() => {
        void refreshPolicy();
      }, 60_000);
    };
    refreshTimer = setTimeout(() => {
      void refreshPolicy();
    }, 60_000);
    const hidden = () => {
      if (document.visibilityState === "hidden")
        void forceFlushTracing({ keepalive: true, timeoutMs: 500 });
    };
    const pagehide = (event: PageTransitionEvent) => {
      if (!event.persisted) {
        configureContentCapture({ enabled: false, endpoint: "", ownerApp: "" });
        closeOpenRuns(true);
      }
      void forceFlushTracing({ keepalive: true, timeoutMs: 500 });
    };
    if (
      typeof document !== "undefined" &&
      config.lifecycle?.flushOnHidden !== false
    )
      document.addEventListener("visibilitychange", hidden);
    if (typeof window !== "undefined")
      window.addEventListener("pagehide", pagehide);
    active = {
      provider,
      processor,
      cleanup: () => {
        disposed = true;
        clearTimeout(refreshTimer);
        if (typeof document !== "undefined")
          document.removeEventListener("visibilitychange", hidden);
        if (typeof window !== "undefined")
          window.removeEventListener("pagehide", pagehide);
      },
    };
  } catch {
    configureFeedback();
    configureContentCapture({ enabled: false, endpoint: "", ownerApp: "" });
    setRuntimeState();
    configureMemoryBudget();
    recordTelemetryHealth("configRejected");
  } finally {
    configuring = false;
  }
}
export async function forceFlushTracing(
  options: FlushOptions = {},
): Promise<FlushResult> {
  const started = Date.now();
  const before = active?.processor?.totals();
  const timeoutMs = Math.max(0, options.timeoutMs ?? 10_000);
  await deadline(flushPendingTelemetry(), timeoutMs);
  if (active?.processor !== undefined) {
    const result = await active.processor.flush({
      ...options,
      timeoutMs: Math.max(0, timeoutMs - (Date.now() - started)),
    });
    const after = active.processor.totals();
    return {
      confirmed: after.confirmed - (before?.confirmed ?? 0),
      rejected: after.rejected - (before?.rejected ?? 0),
      dropped: after.dropped - (before?.dropped ?? 0),
      pending: result.pending + pendingTelemetryCount(),
    };
  }
  await deadline(
    active?.provider.forceFlush() ?? Promise.resolve(),
    Math.max(0, timeoutMs - (Date.now() - started)),
  );
  return { confirmed: 0, rejected: 0, pending: 0, dropped: 0 };
}
export async function shutdownTracing(): Promise<void> {
  configureFeedback();
  const runtime = active;
  if (runtime === undefined) return;
  runtime.cleanup();
  closeOpenRuns();
  await forceFlushTracing({ timeoutMs: 3000 });
  configureContentCapture({ enabled: false, endpoint: "", ownerApp: "" });
  await runtime.processor?.shutdown();
  active = undefined;
  setRuntimeState();
  configureMemoryBudget();
}
async function deadline(
  task: Promise<unknown>,
  timeoutMs: number,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      task,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } catch {
    recordTelemetryHealth("exportFailures");
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function loadPolicy(
  config: TracingConfig,
): Promise<BrowserPolicy | undefined> {
  let policy: BrowserPolicy | undefined;
  try {
    const url = new URL(config.endpoint);
    if (
      url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      )
    )
      throw new Error("HTTPS is required");
    if (!/^rp_browser_[A-Za-z0-9_-]+$/.test(config.browserKey))
      throw new Error("Invalid browser key");
    const response = await fetch(new URL("/api/v1/browser/config", url), {
      credentials: "omit",
      headers: { authorization: `Bearer ${config.browserKey}` },
      signal: AbortSignal.timeout(3000),
    });
    if (response.ok) {
      const value = (await response.json()) as BrowserPolicy;
      if (
        value.appName === config.appName &&
        value.environment === config.environment &&
        Date.parse(value.expiresAt) > Date.now() &&
        ["full", "metadata_only"].includes(value.captureMode) &&
        Number.isFinite(value.sampleRate) &&
        value.sampleRate >= 0 &&
        value.sampleRate <= 1 &&
        Number.isSafeInteger(value.maxSpans) &&
        value.maxSpans > 0 &&
        Number.isSafeInteger(value.maxBytes) &&
        value.maxBytes >= 1024 &&
        Number.isSafeInteger(value.contentMaxBytes) &&
        value.contentMaxBytes > 0
      )
        policy = value;
      else recordTelemetryHealth("configRejected");
    } else {
      recordTelemetryHealth("configRejected");
    }
  } catch {
    recordTelemetryHealth("configRejected");
  }
  return policy;
}
