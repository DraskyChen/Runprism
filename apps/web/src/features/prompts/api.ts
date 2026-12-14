import type {
  PromptRegistryResponse,
  PromptVersionComparison,
  PromptVersionCreateRequest,
  PromptVersionDetail,
  PromptVersionSummary,
  PromptVersionUpdateRequest,
} from "@runprism/contracts";

import { getJson, patchJson, postJson } from "../../shared/http.js";

export async function fetchPromptRegistry(): Promise<PromptRegistryResponse> {
  return getJson<PromptRegistryResponse>("/api/v1/prompts");
}

export async function createPromptVersion(
  input: PromptVersionCreateRequest,
): Promise<PromptVersionSummary> {
  return postJson<PromptVersionSummary, PromptVersionCreateRequest>(
    "/api/v1/prompts",
    input,
  );
}

export async function fetchPromptVersion(
  promptVersion: string,
): Promise<PromptVersionDetail> {
  return getJson<PromptVersionDetail>(
    `/api/v1/prompts/${encodeURIComponent(promptVersion)}`,
  );
}

export async function updatePromptVersion(
  promptVersion: string,
  input: PromptVersionUpdateRequest,
): Promise<PromptVersionDetail> {
  return patchJson<PromptVersionDetail, PromptVersionUpdateRequest>(
    `/api/v1/prompts/${encodeURIComponent(promptVersion)}`,
    input,
  );
}

export async function comparePromptVersions(
  baseline: string,
  candidate: string,
): Promise<PromptVersionComparison> {
  const params = new URLSearchParams({ baseline, candidate });
  return getJson<PromptVersionComparison>(
    `/api/v1/prompts/compare?${params.toString()}`,
  );
}
