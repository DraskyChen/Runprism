import type {
  ProjectCapturePolicy,
  ProjectCapturePolicyUpdateRequest,
  SignedProjectCapturePolicy,
} from "@runprism/contracts";

import { getJson, putJson } from "../../shared/http.js";

export async function fetchCapturePolicy(
  projectId: string,
  environment: ProjectCapturePolicy["environment"],
): Promise<SignedProjectCapturePolicy> {
  const params = new URLSearchParams({ projectId, environment });
  return getJson<SignedProjectCapturePolicy>(
    `/api/v1/capture-policy?${params.toString()}`,
  );
}

export async function updateCapturePolicy(
  input: ProjectCapturePolicyUpdateRequest,
): Promise<SignedProjectCapturePolicy> {
  return putJson<
    SignedProjectCapturePolicy,
    ProjectCapturePolicyUpdateRequest
  >("/api/v1/capture-policy", input);
}
