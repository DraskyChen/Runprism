import { trace, type Tracer } from "@opentelemetry/api";
import { SDK_NAME } from "./generated.js";
import { SDK_VERSION } from "./version.js";

let tracer: Tracer | undefined;
let version: string | undefined;
let endpoint: string | undefined;
const pending = new Set<Promise<unknown>>();
const openRuns = new Set<(leaving: boolean) => void>();
export function setRuntimeState(value?: {
  tracer: Tracer;
  serviceVersion: string;
  endpoint: string;
}): void {
  tracer = value?.tracer;
  version = value?.serviceVersion;
  endpoint = value?.endpoint;
}
export function getAgentTracer(): Tracer {
  return tracer ?? trace.getTracer(SDK_NAME, SDK_VERSION);
}
export function getConfiguredServiceVersion(): string | undefined {
  return version;
}
export function getConfiguredBaseUrl(): string | undefined {
  try {
    return endpoint === undefined ? undefined : new URL(endpoint).origin;
  } catch {
    return undefined;
  }
}
export function trackTelemetry(task: Promise<unknown>): void {
  pending.add(task);
  void task.finally(() => pending.delete(task)).catch(() => undefined);
}
export function pendingTelemetryCount(): number {
  return pending.size;
}
export async function flushPendingTelemetry(): Promise<void> {
  await Promise.allSettled([...pending]);
}
export function registerOpenRun(
  finish: (leaving: boolean) => void,
): () => void {
  openRuns.add(finish);
  return () => openRuns.delete(finish);
}
export function closeOpenRuns(leaving = false): void {
  for (const finish of [...openRuns]) finish(leaving);
}
