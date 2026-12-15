import type {
  AlertOverview,
  Environment,
  ExperimentSummary,
  IssueListResponse,
  MetricsOverviewResponse,
  ReleaseReportListResponse,
  TraceCandidateListResponse,
} from "@runprism/contracts";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  resolveTimeWindow,
  type FrozenTimeWindow,
  type RunScope,
} from "../../shared/console-url.js";
import { HttpError } from "../../shared/http.js";
import { fetchCandidates } from "../candidates/api.js";
import { fetchExperiments } from "../evaluations/api.js";
import { fetchIssues } from "../issues/api.js";
import { fetchMetricsOverview } from "../metrics/api.js";
import type { DashboardFilters } from "../metrics/model.js";
import { fetchAlerts } from "../operations/api.js";
import { fetchReleaseReports } from "../reports/api.js";

export interface OverviewSectionState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
}

export function useOverview(projectId: string, scope: RunScope) {
  const [windowState, setWindowState] = useState<FrozenTimeWindow>(() =>
    resolveTimeWindow(scope),
  );
  const [metrics, setMetrics] = useState<
    OverviewSectionState<MetricsOverviewResponse>
  >({ data: null, loading: true, error: null });
  const [previousMetrics, setPreviousMetrics] = useState<
    OverviewSectionState<MetricsOverviewResponse>
  >({ data: null, loading: true, error: null });
  const [candidates, setCandidates] = useState<
    OverviewSectionState<TraceCandidateListResponse>
  >({ data: null, loading: true, error: null });
  const [issues, setIssues] = useState<
    OverviewSectionState<IssueListResponse>
  >({ data: null, loading: true, error: null });
  const [alerts, setAlerts] = useState<OverviewSectionState<AlertOverview>>({
    data: null,
    loading: true,
    error: null,
  });
  const [experiments, setExperiments] = useState<
    OverviewSectionState<ExperimentSummary[]>
  >({ data: null, loading: true, error: null });
  const [reports, setReports] = useState<
    OverviewSectionState<ReleaseReportListResponse>
  >({ data: null, loading: true, error: null });

  const generation = useRef(0);

  const load = useCallback(
    async (activeProjectId: string, activeScope: RunScope) => {
      const request = ++generation.current;
      const frozen = resolveTimeWindow(activeScope);
      setWindowState(frozen);
      setMetrics((prev) => ({ ...prev, loading: true }));
      setPreviousMetrics((prev) => ({ ...prev, loading: true }));
      setCandidates((prev) => ({ ...prev, loading: true }));
      setIssues((prev) => ({ ...prev, loading: true }));
      setAlerts((prev) => ({ ...prev, loading: true }));
      setExperiments((prev) => ({ ...prev, loading: true }));
      setReports((prev) => ({ ...prev, loading: true }));

      const metricsFilters: DashboardFilters = {
        timeRange:
          activeScope.timeRange === "7d" || activeScope.timeRange === "30d"
            ? activeScope.timeRange
            : "24h",
        environment: activeScope.environment,
        appName: activeScope.appName,
        taskType: "",
        model: "",
        promptVersion: "",
        serviceVersion: activeScope.serviceVersion,
      };

      const [
        metricsResult,
        previousMetricsResult,
        candidatesResult,
        issuesResult,
        alertsResult,
        experimentsResult,
        reportsResult,
      ] = await Promise.allSettled([
        fetchMetricsOverview(
          metricsFilters,
          frozen.startedAfter,
          frozen.startedBefore,
        ),
        fetchMetricsOverview(
          metricsFilters,
          frozen.previousStartedAfter,
          frozen.previousStartedBefore,
        ),
        fetchCandidates({
          filter: "active",
          startedAfter: frozen.startedAfter,
          startedBefore: frozen.startedBefore,
          environment: activeScope.environment,
          appName: activeScope.appName,
          serviceVersion: activeScope.serviceVersion,
          limit: 20,
        }),
        fetchIssues({
          status: "open",
          startedAfter: frozen.startedAfter,
          startedBefore: frozen.startedBefore,
          ...(activeScope.environment !== "all"
            ? { environment: activeScope.environment as Environment }
            : {}),
          ...(activeScope.appName.trim() !== ""
            ? { appName: activeScope.appName.trim() }
            : {}),
          ...(activeScope.serviceVersion.trim() !== ""
            ? { serviceVersion: activeScope.serviceVersion.trim() }
            : {}),
          limit: 5,
        }),
        fetchAlerts(activeProjectId),
        fetchExperiments(),
        fetchReleaseReports(5),
      ]);

      if (request !== generation.current) {
        return;
      }

      setMetrics(toSectionState(metricsResult, "Unable to load runtime metrics"));
      setPreviousMetrics(
        toSectionState(previousMetricsResult, "Unable to load comparison metrics"),
      );
      setCandidates(
        toSectionState(candidatesResult, "Unable to load active signals"),
      );
      setIssues(
        toSectionState(issuesResult, "Unable to load open issues"),
      );
      setAlerts(toSectionState(alertsResult, "Unable to load project alerts"));
      setExperiments(
        toSectionState(experimentsResult, "Unable to load experiments"),
      );
      setReports(
        toSectionState(reportsResult, "Unable to load release reports"),
      );
    },
    [],
  );

  useEffect(() => {
    const hasText =
      scope.appName.trim() !== "" || scope.serviceVersion.trim() !== "";
    const timeout = window.setTimeout(
      () => void load(projectId, scope),
      hasText ? 250 : 0,
    );
    return () => window.clearTimeout(timeout);
  }, [load, projectId, scope]);

  const anyLoading =
    metrics.loading ||
    candidates.loading ||
    issues.loading ||
    alerts.loading ||
    experiments.loading ||
    reports.loading;

  return {
    window: windowState,
    metrics,
    previousMetrics,
    candidates,
    issues,
    alerts,
    experiments,
    reports,
    anyLoading,
    refresh: () => void load(projectId, scope),
  };
}

function toSectionState<T>(
  result: PromiseSettledResult<T>,
  fallback: string,
): OverviewSectionState<T> {
  if (result.status === "fulfilled") {
    return { data: result.value, loading: false, error: null };
  }
  const reason = result.reason;
  const message =
    reason instanceof HttpError && reason.status === 401
      ? "Your session expired. Sign in again."
      : reason instanceof Error
        ? reason.message
        : fallback;
  return { data: null, loading: false, error: message };
}
