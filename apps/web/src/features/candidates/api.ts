import type {
  TraceCandidateActionResponse,
  TraceCandidateDismissRequest,
  TraceCandidateListQuery,
  TraceCandidateListResponse,
} from "@runprism/contracts";

import { getJson, postJson } from "../../shared/http.js";

export async function fetchCandidates(
  query: TraceCandidateListQuery,
): Promise<TraceCandidateListResponse> {
  const params = new URLSearchParams();
  params.set("filter", query.filter ?? "active");
  params.set("limit", String(query.limit ?? 50));
  if (query.search !== undefined && query.search.trim() !== "") {
    params.set("search", query.search.trim());
  }
  if (query.startedAfter !== undefined && query.startedAfter.trim() !== "") {
    params.set("startedAfter", query.startedAfter.trim());
  }
  if (query.startedBefore !== undefined && query.startedBefore.trim() !== "") {
    params.set("startedBefore", query.startedBefore.trim());
  }
  if (
    query.environment !== undefined &&
    query.environment.trim() !== "" &&
    query.environment !== "all"
  ) {
    params.set("environment", query.environment.trim());
  }
  if (query.appName !== undefined && query.appName.trim() !== "") {
    params.set("appName", query.appName.trim());
  }
  if (
    query.serviceVersion !== undefined &&
    query.serviceVersion.trim() !== ""
  ) {
    params.set("serviceVersion", query.serviceVersion.trim());
  }
  if (query.cursor !== undefined) {
    params.set("cursor", query.cursor);
  }
  return getJson<TraceCandidateListResponse>(
    `/api/v1/candidates?${params.toString()}`,
  );
}

export async function dismissCandidate(
  traceId: string,
  input: TraceCandidateDismissRequest = {},
): Promise<TraceCandidateActionResponse> {
  return postJson<TraceCandidateActionResponse, TraceCandidateDismissRequest>(
    `/api/v1/candidates/${encodeURIComponent(traceId)}/dismiss`,
    input,
  );
}

export async function restoreCandidate(
  traceId: string,
): Promise<TraceCandidateActionResponse> {
  return postJson<TraceCandidateActionResponse, Record<string, never>>(
    `/api/v1/candidates/${encodeURIComponent(traceId)}/restore`,
    {},
  );
}
