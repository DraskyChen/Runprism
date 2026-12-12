import type { AgentTrajectoryStep } from "@runprism/contracts";

export function normalizeAgentTrajectory(
  value: unknown,
): AgentTrajectoryStep[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    if (typeof item !== "object" || item === null) {
      return [];
    }
    const row = item as Record<string, unknown>;
    const toolName =
      typeof row.tool_name === "string" ? row.tool_name.trim() : "";
    if (toolName === "") {
      return [];
    }
    const durationMs =
      typeof row.duration_ms === "number" && Number.isFinite(row.duration_ms)
        ? Math.max(0, row.duration_ms)
        : Number(row.duration_ms);
    return [
      {
        toolName,
        toolType: nullableString(row.tool_type),
        argumentsSummary: nullableString(row.arguments_summary),
        resultSummary: nullableString(row.result_summary),
        status:
          row.status === "OK" || row.status === "ERROR"
            ? row.status
            : "UNSET",
        errorType: nullableString(row.error_type),
        durationMs: Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0,
      },
    ];
  });
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== ""
    ? value
    : null;
}
