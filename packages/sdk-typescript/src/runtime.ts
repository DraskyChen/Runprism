import { configureFeedback } from "./feedback.js";
import { trace, type Tracer } from "@opentelemetry/api";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { NodeSDK } from "@opentelemetry/sdk-node";
import {
  AlwaysOnSampler,
  BatchSpanProcessor,
  SimpleSpanProcessor,
  type SpanExporter,
  type SpanProcessor,
} from "@opentelemetry/sdk-trace";

import {
  setRuntimeState,
  flushPendingTelemetry,
  closeOpenRuns,
} from "./runtime-state.js";
import { configureContentCapture } from "./content.js";
import { resolveCapturePolicy } from "./capture-policy.js";
import { recordTelemetryHealth } from "./telemetry-health.js";
import { SCHEMA_VERSION, SDK_NAME, type Environment } from "./generated.js";
import { SDK_VERSION } from "./version.js";

export interface TracingConfig {
  serviceName: string;
  serviceVersion: string;
  appName: string;
  environment: Environment;
  endpoint: string;
  headers?: Record<string, string>;
  team?: string;
  spanExporter?: SpanExporter;
  simpleExporter?: boolean;
  autoDetectResources?: boolean;
  contentCapture?: "full" | "metadata_only";
  capturePolicyEnvironment?: Record<string, string | undefined>;
  contentEndpoint?: string;
  contentToken?: string;
  contentTimeoutMs?: number;
  contentMaxBytes?: number;
}

let activeSdk: NodeSDK | undefined;
let activeSpanProcessor: SpanProcessor | undefined;
let activeServiceVersion: string | undefined;
let activeEndpoint: string | undefined;

export async function configureTracing(config: TracingConfig): Promise<void> {
  if (activeSdk !== undefined) {
    throw new Error("Runprism tracing has already been configured");
  }

  try {
    new URL(config.endpoint);
  } catch {
    recordTelemetryHealth("configRejected");
    return;
  }

  const exporter = new CountingSpanExporter(
    config.spanExporter ??
      new OTLPTraceExporter({
        url: config.endpoint,
        headers: config.headers,
      }),
  );
  const resource = resourceFromAttributes({
    "service.name": config.serviceName,
    "service.version": config.serviceVersion,
    "deployment.environment.name": config.environment,
    "agent.app.name": config.appName,
    "agent.sdk.name": SDK_NAME,
    "agent.sdk.version": SDK_VERSION,
    "agent.sdk.runtime": "node",
    "agent.schema.version": SCHEMA_VERSION,
    ...(config.team === undefined ? {} : { "agent.team": config.team }),
  });

  const spanProcessor =
    config.simpleExporter === true
      ? new SimpleSpanProcessor({ exporter })
      : new BatchSpanProcessor({ exporter });
  activeSpanProcessor = spanProcessor;
  activeSdk = new NodeSDK({
    resource,
    autoDetectResources: config.autoDetectResources ?? true,
    sampler: new AlwaysOnSampler(),
    spanProcessors: [spanProcessor],
    instrumentations: [],
    logRecordProcessors: [],
    metricReaders: [],
  });
  activeSdk.start();
  setRuntimeState({
    tracer: trace.getTracer(SDK_NAME, SDK_VERSION),
    serviceVersion: config.serviceVersion,
    endpoint: config.endpoint,
  });
  activeServiceVersion = config.serviceVersion;
  activeEndpoint = config.endpoint;

  configureFeedback({
    endpoint: new URL("/api/v1/feedback", config.endpoint).toString(),
    headers: config.headers ?? {},
    flush: forceFlushTracing,
  });
  const capturePolicy = resolveCapturePolicy(
    config.capturePolicyEnvironment ?? process.env,
  );
  const contentCapture = config.contentCapture ?? capturePolicy.captureMode;
  configureContentCapture({
    enabled: contentCapture === "full",
    mode: contentCapture,
    sampleRate:
      config.contentCapture === undefined ? capturePolicy.sampleRate : 1,
    endpoint:
      config.contentEndpoint ??
      new URL("/api/v1/content", config.endpoint).toString(),
    ownerApp: config.appName,
    ...(config.contentToken === undefined
      ? {}
      : { token: config.contentToken }),
    ...(config.contentTimeoutMs === undefined
      ? {}
      : { timeoutMs: config.contentTimeoutMs }),
    ...(config.contentMaxBytes === undefined
      ? {}
      : { maxBytes: config.contentMaxBytes }),
  });
}

export class CountingSpanExporter implements SpanExporter {
  constructor(private readonly delegate: SpanExporter) {}

  export(
    spans: Parameters<SpanExporter["export"]>[0],
    resultCallback: Parameters<SpanExporter["export"]>[1],
  ): void {
    let completed = false;
    const finish: Parameters<SpanExporter["export"]>[1] = (result) => {
      if (completed) return;
      completed = true;
      if (result.code !== 0) {
        recordTelemetryHealth("exportFailures");
        recordTelemetryHealth("droppedSpans", spans.length);
      }
      resultCallback(result);
    };
    try {
      this.delegate.export(spans, finish);
    } catch {
      finish({ code: 1 });
    }
  }

  shutdown(): Promise<void> {
    return this.delegate.shutdown();
  }

  forceFlush(): Promise<void> {
    return this.delegate.forceFlush?.() ?? Promise.resolve();
  }
}

export function getAgentTracer(): Tracer {
  return trace.getTracer(SDK_NAME, SDK_VERSION);
}

export async function shutdownTracing(): Promise<void> {
  configureFeedback();
  if (activeSdk === undefined) {
    return;
  }
  closeOpenRuns();
  await flushPendingTelemetry();
  await activeSdk.shutdown();
  setRuntimeState();
  configureContentCapture({ enabled: false, endpoint: "", ownerApp: "" });
  activeSdk = undefined;
  activeSpanProcessor = undefined;
  activeServiceVersion = undefined;
  activeEndpoint = undefined;
}

export async function forceFlushTracing(): Promise<void> {
  await flushPendingTelemetry();
  await activeSpanProcessor?.forceFlush();
}

export function getConfiguredServiceVersion(): string | undefined {
  return activeServiceVersion;
}

export function getConfiguredBaseUrl(): string | undefined {
  if (activeEndpoint === undefined) {
    return undefined;
  }
  try {
    return new URL(activeEndpoint).origin;
  } catch {
    return undefined;
  }
}
