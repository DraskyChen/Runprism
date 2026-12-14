import type {
  AlertNotificationConfig,
  AlertNotificationConfigUpdateRequest,
  AlertOverview,
  AlertRule,
  AlertRuleCreateRequest,
  AlertRuleUpdateRequest,
  IngestHealthResponse,
} from "@runprism/contracts";

import {
  deleteJson,
  getJson,
  patchJson,
  postJson,
  putJson,
} from "../../shared/http.js";

export async function fetchIngestHealth(
  windowHours: number,
): Promise<IngestHealthResponse> {
  return getJson<IngestHealthResponse>(
    `/api/v1/operations/ingest?windowHours=${windowHours}`,
  );
}

export async function fetchAlerts(projectId: string): Promise<AlertOverview> {
  return getJson<AlertOverview>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/alerts`,
  );
}

export async function createAlertRule(
  projectId: string,
  input: AlertRuleCreateRequest,
): Promise<AlertRule> {
  return postJson<AlertRule, AlertRuleCreateRequest>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/alert-rules`,
    input,
  );
}

export async function updateAlertRule(
  projectId: string,
  ruleId: string,
  input: AlertRuleUpdateRequest,
): Promise<AlertRule> {
  return patchJson<AlertRule, AlertRuleUpdateRequest>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/alert-rules/${encodeURIComponent(ruleId)}`,
    input,
  );
}

export async function deleteAlertRule(
  projectId: string,
  ruleId: string,
): Promise<void> {
  await deleteJson(
    `/api/v1/projects/${encodeURIComponent(projectId)}/alert-rules/${encodeURIComponent(ruleId)}`,
  );
}

export async function saveAlertNotification(
  projectId: string,
  input: AlertNotificationConfigUpdateRequest,
): Promise<AlertNotificationConfig> {
  return putJson<
    AlertNotificationConfig,
    AlertNotificationConfigUpdateRequest
  >(
    `/api/v1/projects/${encodeURIComponent(projectId)}/alert-notification`,
    input,
  );
}
