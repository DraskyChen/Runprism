import type {
  PromptVersionCreateRequest,
  PromptVersionSummary,
  ReplayConfigResponse,
  ReplayExecuteRequest,
  ReplayExecuteResponse,
  ReplayTargetCreateRequest,
  ReplayTargetSummary,
  ReplayTargetUpdateRequest,
} from "@runprism/contracts";

import {
  deleteJson,
  getJson,
  patchJson,
  postJson,
} from "../../shared/http.js";

export async function fetchReplayConfig(): Promise<ReplayConfigResponse> {
  return getJson<ReplayConfigResponse>("/api/v1/replay/config");
}

export async function createReplayTarget(
  input: ReplayTargetCreateRequest,
): Promise<ReplayTargetSummary> {
  return postJson<ReplayTargetSummary, ReplayTargetCreateRequest>(
    "/api/v1/replay/targets",
    input,
  );
}

export async function updateReplayTarget(
  targetId: string,
  input: ReplayTargetUpdateRequest,
): Promise<ReplayTargetSummary> {
  return patchJson<ReplayTargetSummary, ReplayTargetUpdateRequest>(
    `/api/v1/replay/targets/${encodeURIComponent(targetId)}`,
    input,
  );
}

export async function deleteReplayTarget(targetId: string): Promise<void> {
  await deleteJson(`/api/v1/replay/targets/${encodeURIComponent(targetId)}`);
}

export async function executeReplay(
  input: ReplayExecuteRequest,
): Promise<ReplayExecuteResponse> {
  return postJson<ReplayExecuteResponse, ReplayExecuteRequest>(
    "/api/v1/replay/execute",
    input,
  );
}

export async function saveReplayPromptVariant(
  input: PromptVersionCreateRequest,
): Promise<PromptVersionSummary> {
  return postJson<PromptVersionSummary, PromptVersionCreateRequest>(
    "/api/v1/prompts",
    input,
  );
}
