import type {
  MetricsBreakdownResponse,
  MetricsDimension,
  MetricsOverviewResponse,
} from "@runprism/contracts";
import { useCallback, useEffect, useRef, useState } from "react";

import { computeAlignedTimeWindow } from "../../shared/console-url.js";
import { HttpError } from "../../shared/http.js";
import {
  fetchMetricsBreakdown,
  fetchMetricsOverview,
} from "./api.js";
import {
  DASHBOARD_FILTERS,
  type DashboardFilters,
} from "./model.js";

export function useDashboard(
  initialFilters: Partial<DashboardFilters> = {},
  fixedWindow?: { startedAfter?: string; startedBefore?: string },
) {
  const [filters, setFilters] =
    useState<DashboardFilters>({
      ...DASHBOARD_FILTERS,
      ...initialFilters,
    });
  const [dimension, setDimension] = useState<MetricsDimension>("app");
  const [overview, setOverview] = useState<MetricsOverviewResponse | null>(null);
  const [breakdown, setBreakdown] =
    useState<MetricsBreakdownResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [customWindow, setCustomWindow] = useState<{
    startedAfter?: string;
    startedBefore?: string;
  }>(fixedWindow ?? {});
  const generation = useRef(0);

  const load = useCallback(
    async (
      activeFilters: DashboardFilters,
      activeDimension: MetricsDimension,
      activeWindow: { startedAfter?: string; startedBefore?: string },
    ) => {
      const request = ++generation.current;
      const window =
        activeWindow.startedAfter !== undefined &&
        activeWindow.startedBefore !== undefined
          ? {
              startedAfter: activeWindow.startedAfter,
              startedBefore: activeWindow.startedBefore,
            }
          : computeAlignedTimeWindow(activeFilters.timeRange);
      setLoading(true);
      try {
        const [nextOverview, nextBreakdown] = await Promise.all([
          fetchMetricsOverview(
            activeFilters,
            window.startedAfter,
            window.startedBefore,
          ),
          fetchMetricsBreakdown(
            activeFilters,
            window.startedAfter,
            activeDimension,
            window.startedBefore,
          ),
        ]);
        if (request !== generation.current) {
          return;
        }
        setOverview(nextOverview);
        setBreakdown(nextBreakdown);
        setError(null);
      } catch (loadError) {
        if (request === generation.current) {
          setError(
            loadError instanceof HttpError && loadError.status === 401
              ? "Your session expired. Sign in again."
              : loadError instanceof Error
                ? loadError.message
                : "Unable to load metrics",
          );
        }
      } finally {
        if (request === generation.current) {
          setLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    const timeout = window.setTimeout(
      () => void load(filters, dimension, customWindow),
      hasTextFilter(filters) ? 250 : 0,
    );
    return () => window.clearTimeout(timeout);
  }, [customWindow, dimension, filters, load]);

  return {
    filters,
    setFilter<Key extends keyof DashboardFilters>(
      key: Key,
      value: DashboardFilters[Key],
    ) {
      if (key === "timeRange") {
        setCustomWindow({});
      }
      setFilters((current) => ({ ...current, [key]: value }));
    },
    dimension,
    setDimension,
    overview,
    breakdown,
    loading,
    error,
    refresh: () => load(filters, dimension, customWindow),
  };
}

function hasTextFilter(filters: DashboardFilters): boolean {
  return [
    filters.appName,
    filters.taskType,
    filters.model,
    filters.promptVersion,
    filters.serviceVersion,
  ].some((value) => value.trim() !== "");
}
