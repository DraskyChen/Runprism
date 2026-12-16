export interface TelemetryHealthSnapshot {
  configRejected: number;
  contentDropped: number;
  exportFailures: number;
  droppedSpans: number;
  queuedSpans: number;
  queuedBytes: number;
  partialRejectedSpans: number;
  retries: number;
  authFailures: number;
  usageMissing: number;
  lateMutations: number;
  telemetryErrors: number;
  droppedByReason: Record<string, number>;
}
type Counter = Exclude<keyof TelemetryHealthSnapshot, "droppedByReason">;
const counters = {
  configRejected: 0,
  contentDropped: 0,
  exportFailures: 0,
  droppedSpans: 0,
  queuedSpans: 0,
  queuedBytes: 0,
  partialRejectedSpans: 0,
  retries: 0,
  authFailures: 0,
  usageMissing: 0,
  lateMutations: 0,
  telemetryErrors: 0,
};
let reasons: Record<string, number> = {};
export function recordTelemetryHealth(key: Counter, value = 1): void {
  counters[key] += value;
}
export function recordDrop(reason: string, count = 1): void {
  recordTelemetryHealth("droppedSpans", count);
  reasons[reason] = (reasons[reason] ?? 0) + count;
}
export function getTelemetryHealth(): TelemetryHealthSnapshot {
  return { ...counters, droppedByReason: { ...reasons } };
}
export function resetTelemetryHealth(): void {
  for (const key of Object.keys(counters) as Counter[])
    if (key !== "queuedSpans" && key !== "queuedBytes") counters[key] = 0;
  reasons = {};
}
export function safely<T>(operation: () => T): T | undefined {
  try {
    return operation();
  } catch {
    recordTelemetryHealth("telemetryErrors");
    return undefined;
  }
}
