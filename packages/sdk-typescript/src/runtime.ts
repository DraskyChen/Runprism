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

import { configureContentCapture } from "./content.js";
import { resolveCapturePolicy } from "./capture-policy.js";
import { recordTelemetryHealth } from "./telemetry-health.js";
import {
  SCHEMA_VERSION,
  SDK_NAME,
  type Environment,
} from "./generated.js";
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
  capturePolicyEnvironment?: NodeJS.ProcessEnv;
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
  activeServiceVersion = config.serviceVersion;
  activeEndpoint = config.endpoint;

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
    this.delegate.export(spans, (result) => {
      if (result.code !== 0) {
        recordTelemetryHealth("exportFailures");
        recordTelemetryHealth("droppedSpans", spans.length);
      }
      resultCallback(result);
    });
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
  if (activeSdk === undefined) {
    return;
  }
  await activeSdk.shutdown();
  activeSdk = undefined;
  activeSpanProcessor = undefined;
  activeServiceVersion = undefined;
  activeEndpoint = undefined;
}

export async function forceFlushTracing(): Promise<void> {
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

