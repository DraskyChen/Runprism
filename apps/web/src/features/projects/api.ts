import type {
  ProjectCreateRequest,
  ProjectSummary,
  ProjectTokenIssueRequest,
  ProjectTokenIssueResponse,
  ProjectTokenSummary,
} from "@runprism/contracts";

import {
  getJson,
  postJson,
  projectAwareHeaders,
} from "../../shared/http.js";

export async function fetchProjects(): Promise<ProjectSummary[]> {
  return getJson<ProjectSummary[]>("/api/v1/projects");
}

export async function createProject(
  input: ProjectCreateRequest,
): Promise<ProjectSummary> {
  return postJson<ProjectSummary, ProjectCreateRequest>(
    "/api/v1/projects",
    input,
  );
}

export async function fetchProjectTokens(
  projectId: string,
): Promise<ProjectTokenSummary[]> {
  return getJson<ProjectTokenSummary[]>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/tokens`,
  );
}

export async function issueProjectToken(
  projectId: string,
  input: ProjectTokenIssueRequest,
): Promise<ProjectTokenIssueResponse> {
  return postJson<ProjectTokenIssueResponse, ProjectTokenIssueRequest>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/tokens`,
    input,
  );
}

export async function revokeProjectToken(
  projectId: string,
  tokenId: string,
): Promise<void> {
  const response = await fetch(
    `/api/v1/projects/${encodeURIComponent(projectId)}/tokens/${encodeURIComponent(tokenId)}/revoke`,
    {
      method: "POST",
      headers: projectAwareHeaders({ accept: "application/json" }),
      credentials: "same-origin",
    },
  );
  if (!response.ok) {
    throw new Error(`Unable to revoke project token (${response.status})`);
  }
}

export async function fetchBrowserKeys(projectId: string) {
  return (await getJson<{ items: import("@runprism/contracts").BrowserKeyRecord[] }>(`/api/v1/projects/${encodeURIComponent(projectId)}/browser-keys`)).items;
}
export async function issueBrowserKey(projectId: string, input: import("@runprism/contracts").BrowserKeyInput) {
  return postJson<import("@runprism/contracts").BrowserKeyIssueResponse, import("@runprism/contracts").BrowserKeyInput>(`/api/v1/projects/${encodeURIComponent(projectId)}/browser-keys`, input);
}
export async function revokeBrowserKey(projectId: string, id: string): Promise<void> {
  const response = await fetch(`/api/v1/projects/${encodeURIComponent(projectId)}/browser-keys/${encodeURIComponent(id)}`, { method: "DELETE", credentials: "same-origin", headers: projectAwareHeaders() });
  if (!response.ok) throw new Error(`无法撤销浏览器 Key (${response.status})`);
}
