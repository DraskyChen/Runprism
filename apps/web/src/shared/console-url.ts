export type RunTimeRange = "24h" | "7d" | "30d" | "custom";

export interface RunScope {
  timeRange: RunTimeRange;
  startedAfter?: string;
  startedBefore?: string;
  environment: string;
  appName: string;
  serviceVersion: string;
}

export interface FrozenTimeWindow {
  startedAfter: string;
  startedBefore: string;
  previousStartedAfter: string;
  previousStartedBefore: string;
  durationMs: number;
}

export const DEFAULT_RUN_SCOPE: RunScope = {
  timeRange: "24h",
  environment: "all",
  appName: "",
  serviceVersion: "",
};

const HOUR_MS = 60 * 60 * 1000;

export function rangeDurationMs(range: "24h" | "7d" | "30d"): number {
  return range === "24h"
    ? 24 * HOUR_MS
    : range === "7d"
      ? 7 * 24 * HOUR_MS
      : 30 * 24 * HOUR_MS;
}

export function ceilUtcHour(value: Date): Date {
  const ms = value.getTime();
  const floored = Math.floor(ms / HOUR_MS) * HOUR_MS;
  return floored === ms ? new Date(ms) : new Date(floored + HOUR_MS);
}

export function computeAlignedTimeWindow(
  range: "24h" | "7d" | "30d",
  now = new Date(),
): FrozenTimeWindow {
  const durationMs = rangeDurationMs(range);
  const end = ceilUtcHour(now).getTime();
  const start = end - durationMs;
  const previousStart = start - durationMs;
  return {
    startedAfter: new Date(start).toISOString(),
    startedBefore: new Date(end).toISOString(),
    previousStartedAfter: new Date(previousStart).toISOString(),
    previousStartedBefore: new Date(start).toISOString(),
    durationMs,
  };
}

export function resolveTimeWindow(
  scope: Pick<RunScope, "timeRange" | "startedAfter" | "startedBefore">,
  now = new Date(),
): FrozenTimeWindow {
  if (
    scope.timeRange === "custom" &&
    scope.startedAfter !== undefined &&
    scope.startedBefore !== undefined
  ) {
    const startMs = Date.parse(scope.startedAfter);
    const endMs = Date.parse(scope.startedBefore);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      const durationMs = endMs - startMs;
      return {
        startedAfter: new Date(startMs).toISOString(),
        startedBefore: new Date(endMs).toISOString(),
        previousStartedAfter: new Date(startMs - durationMs).toISOString(),
        previousStartedBefore: new Date(startMs).toISOString(),
        durationMs,
      };
    }
  }
  return computeAlignedTimeWindow(
    scope.timeRange === "7d" || scope.timeRange === "30d"
      ? scope.timeRange
      : "24h",
    now,
  );
}

export function withProjectContext(href: string): string {
  const projectId = new URLSearchParams(window.location.search).get(
    "projectId",
  );
  if (projectId === null) {
    return href;
  }
  const url = new URL(href, window.location.origin);
  url.searchParams.set("projectId", projectId);
  return `${url.pathname}${url.search}${url.hash}`;
}

export function buildProjectSwitchUrl(
  currentHref: string,
  nextProjectId: string,
): string {
  const current = new URL(currentHref, window.location.origin);
  const currentView = current.searchParams.get("view");
  const nextParams = new URLSearchParams();
  if (currentView !== null) {
    nextParams.set(
      "view",
      currentView === "session" ? "sessions" : currentView,
    );
  }
  nextParams.set("projectId", nextProjectId);
  return `${current.pathname}?${nextParams.toString()}`;
}
