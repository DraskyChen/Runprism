export interface TelemetryHealthSnapshot {
  configRejected: number;
  contentDropped: number;
  exportFailures: number;
  droppedSpans: number;
}

const counters: TelemetryHealthSnapshot = {
  configRejected: 0,
  contentDropped: 0,
  exportFailures: 0,
  droppedSpans: 0,
};

export function recordTelemetryHealth(
  key: keyof TelemetryHealthSnapshot,
  value = 1,
): void {
  counters[key] += value;
}

export function getTelemetryHealth(): TelemetryHealthSnapshot {
  return { ...counters };
}

export function resetTelemetryHealth(): void {
  for (const key of Object.keys(counters) as Array<
    keyof TelemetryHealthSnapshot
  >) {
    counters[key] = 0;
  }
}
