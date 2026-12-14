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
