import type {
  RunStatus,
  SessionDetail,
  SessionListResponse,
} from "@runprism/contracts";

import { getJson } from "../../shared/http.js";

export type SessionTimeRange = "24h" | "7d" | "30d";

export interface SessionFilters {
  timeRange: SessionTimeRange;
  runStatus: RunStatus | "all";
  appName: string;
  hasToolErrors: "all" | "true" | "false";
}

export const DEFAULT_SESSION_FILTERS: SessionFilters = {
  timeRange: "24h",
  runStatus: "all",
  appName: "",
  hasToolErrors: "all",
};

export async function fetchSession(sessionId: string): Promise<SessionDetail> {
  return getJson<SessionDetail>(
    `/api/v1/sessions/${encodeURIComponent(sessionId)}`,
  );
}

export async function fetchSessions(
  search: string,
  filters: SessionFilters,
): Promise<SessionListResponse> {
  const windowHours = {
    "24h": 24,
    "7d": 24 * 7,
    "30d": 24 * 30,
  }[filters.timeRange];
  const params = new URLSearchParams({
    limit: "100",
    startedAfter: new Date(
      Date.now() - windowHours * 60 * 60 * 1000,
    ).toISOString(),
  });
  const normalized = search.trim();
  if (normalized !== "") {
    params.set("search", normalized);
  }
  if (filters.runStatus !== "all") {
    params.set("runStatus", filters.runStatus);
  }
  if (filters.appName !== "") {
    params.set("appName", filters.appName);
  }
  if (filters.hasToolErrors !== "all") {
    params.set("hasToolErrors", filters.hasToolErrors);
  }
  return getJson<SessionListResponse>(
    `/api/v1/sessions?${params.toString()}`,
  );
}
