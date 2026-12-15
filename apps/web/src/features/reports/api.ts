import type {
  ReleaseReportCreateRequest,
  ReleaseReportDetail,
  ReleaseReportListResponse,
} from "@runprism/contracts";

import { getJson, getText, postJson } from "../../shared/http.js";

export async function fetchReleaseReports(
  limit = 30,
): Promise<ReleaseReportListResponse> {
  return getJson<ReleaseReportListResponse>(`/api/v1/reports?limit=${limit}`);
}

export async function fetchReleaseReport(
  reportId: string,
): Promise<ReleaseReportDetail> {
  return getJson<ReleaseReportDetail>(
    `/api/v1/reports/${encodeURIComponent(reportId)}`,
  );
}

export async function createReleaseReport(
  payload: ReleaseReportCreateRequest,
): Promise<ReleaseReportDetail> {
  return postJson<ReleaseReportDetail, ReleaseReportCreateRequest>(
    "/api/v1/reports",
    payload,
  );
}

export async function fetchReleaseReportMarkdown(
  reportId: string,
): Promise<string> {
  const baseUrl = window.location.origin;
  return getText(
    `/api/v1/reports/${encodeURIComponent(reportId)}/markdown?baseUrl=${encodeURIComponent(baseUrl)}`,
  );
}
