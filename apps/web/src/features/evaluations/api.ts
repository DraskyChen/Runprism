import type {
  EvaluationCreateRequest,
  EvaluationAutomation,
  EvaluationAutomationBackfillRequest,
  EvaluationAutomationBackfillResponse,
  EvaluationAutomationCreateRequest,
  EvaluationAutomationPreviewRequest,
  EvaluationAutomationPreviewResponse,
  EvaluationDeepReviewRule,
  EvaluationDeepReviewRuleCreateRequest,
  EvaluationExecutionSummary,
  EvaluationComparison,
  EvaluationDetail,
  EvaluatorCalibration,
  EvaluationPreflight,
  EvaluationPreflightRequest,
  EvaluationSummary,
  EvaluationTrialRequest,
  EvaluationTrialResult,
  EvaluatorTemplate,
  EvaluatorTemplateCreateRequest,
  ExperimentCreateRequest,
  ExperimentComparison,
  ExperimentDetail,
  ExperimentSummary,
} from "@runprism/contracts";

import {
  getJson,
  patchJson,
  postJson,
  projectAwareHeaders,
} from "../../shared/http.js";

export async function fetchEvaluations(): Promise<EvaluationSummary[]> {
  return getJson<EvaluationSummary[]>("/api/v1/evaluations");
}

export async function fetchEvaluatorTemplates(): Promise<EvaluatorTemplate[]> {
  return getJson<EvaluatorTemplate[]>("/api/v1/evaluators");
}

export async function fetchEvaluatorCalibration(
  evaluatorId: string,
): Promise<EvaluatorCalibration> {
  return getJson<EvaluatorCalibration>(
    `/api/v1/evaluators/${encodeURIComponent(evaluatorId)}/calibration`,
  );
}

export async function fetchEvaluationAutomations(): Promise<
  EvaluationAutomation[]
> {
  return getJson<EvaluationAutomation[]>(
    "/api/v1/evaluation-automations",
  );
}

export async function saveEvaluationAutomation(
  input: EvaluationAutomationCreateRequest,
): Promise<EvaluationAutomation> {
  return postJson<EvaluationAutomation, EvaluationAutomationCreateRequest>(
    "/api/v1/evaluation-automations",
    input,
  );
}

export async function previewEvaluationAutomation(
  input: EvaluationAutomationPreviewRequest,
): Promise<EvaluationAutomationPreviewResponse> {
  return postJson<
    EvaluationAutomationPreviewResponse,
    EvaluationAutomationPreviewRequest
  >("/api/v1/evaluation-automations/preview", input);
}

export async function fetchEvaluationExecutions(
  automationId: string,
  limit = 20,
): Promise<EvaluationExecutionSummary[]> {
  return getJson<EvaluationExecutionSummary[]>(
    `/api/v1/evaluation-automations/${encodeURIComponent(automationId)}/executions?limit=${limit}`,
  );
}

export async function retryEvaluationExecution(
  executionId: string,
): Promise<void> {
  const response = await fetch(
    `/api/v1/evaluation-executions/${encodeURIComponent(executionId)}/retry`,
    {
      method: "POST",
      headers: projectAwareHeaders({ accept: "application/json" }),
      credentials: "same-origin",
    },
  );
  if (!response.ok) {
    throw new Error(`Unable to retry evaluation execution (${response.status})`);
  }
}

export async function updateEvaluationAutomation(
  automationId: string,
  enabled: boolean,
): Promise<EvaluationAutomation> {
  return patchJson<EvaluationAutomation, { enabled: boolean }>(
    `/api/v1/evaluation-automations/${encodeURIComponent(automationId)}`,
    { enabled },
  );
}

export async function backfillEvaluationAutomation(
  automationId: string,
  input: EvaluationAutomationBackfillRequest,
): Promise<EvaluationAutomationBackfillResponse> {
  return postJson<
    EvaluationAutomationBackfillResponse,
    EvaluationAutomationBackfillRequest
  >(
    `/api/v1/evaluation-automations/${encodeURIComponent(automationId)}/backfill`,
    input,
  );
}

export async function fetchDeepReviewRules(
  sourceAutomationId: string,
): Promise<EvaluationDeepReviewRule[]> {
  return getJson<EvaluationDeepReviewRule[]>(
    `/api/v1/evaluation-deep-review-rules?sourceAutomationId=${encodeURIComponent(sourceAutomationId)}`,
  );
}

export async function createDeepReviewRule(
  input: EvaluationDeepReviewRuleCreateRequest,
): Promise<EvaluationDeepReviewRule> {
  return postJson<
    EvaluationDeepReviewRule,
    EvaluationDeepReviewRuleCreateRequest
  >("/api/v1/evaluation-deep-review-rules", input);
}

export async function deleteDeepReviewRule(ruleId: string): Promise<void> {
  const response = await fetch(
    `/api/v1/evaluation-deep-review-rules/${encodeURIComponent(ruleId)}`,
    {
      method: "DELETE",
      headers: projectAwareHeaders({ accept: "application/json" }),
      credentials: "same-origin",
    },
  );
  if (!response.ok) {
    throw new Error(`Unable to delete deep review rule (${response.status})`);
  }
}

export async function createEvaluatorTemplate(
  input: EvaluatorTemplateCreateRequest,
): Promise<EvaluatorTemplate> {
  return postJson<EvaluatorTemplate, EvaluatorTemplateCreateRequest>(
    "/api/v1/evaluators",
    input,
  );
}

export async function fetchEvaluation(
  evaluationId: string,
): Promise<EvaluationDetail> {
  return getJson<EvaluationDetail>(
    `/api/v1/evaluations/${encodeURIComponent(evaluationId)}`,
  );
}

export async function createEvaluation(
  input: EvaluationCreateRequest,
): Promise<EvaluationDetail> {
  return postJson<EvaluationDetail, EvaluationCreateRequest>(
    "/api/v1/evaluations",
    input,
  );
}

export async function createExperiment(
  input: ExperimentCreateRequest,
): Promise<ExperimentDetail> {
  return postJson<ExperimentDetail, ExperimentCreateRequest>(
    "/api/v1/experiments",
    input,
  );
}

export async function fetchExperiments(): Promise<ExperimentSummary[]> {
  return getJson<ExperimentSummary[]>("/api/v1/experiments");
}

export async function compareExperiments(
  experimentIds: string[],
): Promise<ExperimentComparison> {
  return postJson<ExperimentComparison, { experimentIds: string[] }>(
    "/api/v1/experiments/compare",
    { experimentIds },
  );
}

export async function fetchEvaluationPreflight(
  input: EvaluationPreflightRequest,
): Promise<EvaluationPreflight> {
  return postJson<EvaluationPreflight, EvaluationPreflightRequest>(
    "/api/v1/evaluations/preflight",
    input,
  );
}

export async function runEvaluatorTrial(
  input: EvaluationTrialRequest,
): Promise<EvaluationTrialResult> {
  return postJson<EvaluationTrialResult, EvaluationTrialRequest>(
    "/api/v1/evaluations/trial",
    input,
  );
}

export async function cancelEvaluation(
  evaluationId: string,
): Promise<EvaluationDetail> {
  return postJson<EvaluationDetail, Record<string, never>>(
    `/api/v1/evaluations/${encodeURIComponent(evaluationId)}/cancel`,
    {},
  );
}

export async function fetchEvaluationComparison(
  baselineId: string,
  candidateId: string,
): Promise<EvaluationComparison> {
  return getJson<EvaluationComparison>(
    `/api/v1/evaluations/${encodeURIComponent(baselineId)}/compare/${encodeURIComponent(candidateId)}`,
  );
}
