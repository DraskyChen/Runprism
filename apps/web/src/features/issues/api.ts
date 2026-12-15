import type {
  IssueCreateRequest,
  IssueDatasetCaseLinkRequest,
  IssueDatasetCaseLinkResponse,
  IssueDetail,
  IssueListQuery,
  IssueListResponse,
  IssueSyncResponse,
  IssueTraceLinkRequest,
  IssueTraceRemoveRequest,
  IssueUpdateRequest,
} from "@runprism/contracts";

import {
  HttpError,
  getJson,
  patchJson,
  postJson,
  projectAwareHeaders,
} from "../../shared/http.js";

export async function fetchIssues(
  query: IssueListQuery = {},
): Promise<IssueListResponse> {
  const params = new URLSearchParams();
  if (query.status !== undefined) {
    params.set("status", query.status);
  }
  if (query.environment !== undefined) {
    params.set("environment", query.environment);
  }
  if (query.appName !== undefined && query.appName !== "") {
    params.set("appName", query.appName);
  }
  if (query.serviceVersion !== undefined && query.serviceVersion !== "") {
    params.set("serviceVersion", query.serviceVersion);
  }
  if (query.signalSource !== undefined) {
    params.set("signalSource", query.signalSource);
  }
  if (query.startedAfter !== undefined && query.startedAfter !== "") {
    params.set("startedAfter", query.startedAfter);
  }
  if (query.startedBefore !== undefined && query.startedBefore !== "") {
    params.set("startedBefore", query.startedBefore);
  }
  if (query.search !== undefined && query.search !== "") {
    params.set("search", query.search);
  }
  if (query.limit !== undefined) {
    params.set("limit", String(query.limit));
  }
  const suffix = params.toString();
  return getJson<IssueListResponse>(
    `/api/v1/issues${suffix === "" ? "" : `?${suffix}`}`,
  );
}

export async function fetchIssueDetail(issueId: string): Promise<IssueDetail> {
  return getJson<IssueDetail>(
    `/api/v1/issues/${encodeURIComponent(issueId)}`,
  );
}

export async function createIssue(
  payload: IssueCreateRequest,
): Promise<IssueDetail> {
  return postJson<IssueDetail, IssueCreateRequest>("/api/v1/issues", payload);
}

export async function updateIssue(
  issueId: string,
  payload: IssueUpdateRequest,
): Promise<IssueDetail> {
  return patchJson<IssueDetail, IssueUpdateRequest>(
    `/api/v1/issues/${encodeURIComponent(issueId)}`,
    payload,
  );
}

export async function linkIssueTrace(
  issueId: string,
  payload: IssueTraceLinkRequest,
): Promise<IssueDetail> {
  return postJson<IssueDetail, IssueTraceLinkRequest>(
    `/api/v1/issues/${encodeURIComponent(issueId)}/traces`,
    payload,
  );
}

export async function removeIssueTrace(
  issueId: string,
  traceId: string,
  payload: IssueTraceRemoveRequest = {},
): Promise<IssueDetail> {
  const path = `/api/v1/issues/${encodeURIComponent(issueId)}/traces/${encodeURIComponent(traceId)}`;
  const response = await fetch(path, {
    method: "DELETE",
    headers: projectAwareHeaders({
      accept: "application/json",
      "content-type": "application/json",
    }),
    credentials: "same-origin",
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    let message = `${path} failed with HTTP ${response.status}`;
    let code: string | null = null;
    try {
      const body = (await response.json()) as { code?: string; message?: string };
      if (typeof body.message === "string") {
        message = body.message;
      }
      if (typeof body.code === "string") {
        code = body.code;
      }
    } catch {
      // ignore json parse failure
    }
    throw new HttpError(response.status, code, message);
  }
  return (await response.json()) as IssueDetail;
}

export async function linkIssueDatasetCase(
  issueId: string,
  payload: IssueDatasetCaseLinkRequest,
): Promise<IssueDatasetCaseLinkResponse> {
  return postJson<IssueDatasetCaseLinkResponse, IssueDatasetCaseLinkRequest>(
    `/api/v1/issues/${encodeURIComponent(issueId)}/cases`,
    payload,
  );
}

export async function syncIssues(limit = 500): Promise<IssueSyncResponse> {
  return postJson<IssueSyncResponse, { limit: number }>("/api/v1/issues/sync", {
    limit,
  });
}
