import { DEFAULT_PROJECT_ID } from "@runprism/contracts";

export interface StoredTraceSpan {
  trace_id: string;
  project_id?: string;
  span_id: string;
  parent_span_id: string | null;
  service_name: string | null;
  service_version: string | null;
  environment: string | null;
  span_type: string;
  name: string;
  start_time: Date;
  end_time: Date;
  duration_ms: string;
  status: string;
  resource_attributes: Record<string, unknown>;
  attributes: Record<string, unknown>;
  input_tokens: string | null;
  output_tokens: string | null;
  cached_input_tokens: string | null;
  cost_micros: string | null;
}

export interface AggregatedTrace {
  traceId: string;
  projectId: string;
  sessionId: string | null;
  rootSpanId: string | null;
  appName: string | null;
  runName: string;
  serviceName: string | null;
  serviceVersion: string | null;
  environment: string | null;
  taskType: string | null;
  promptVersion: string | null;
  evalCaseId: string | null;
  model: string | null;
  runStatus: string | null;
  stopReason: string | null;
  firstSpanAt: Date;
  lastSpanAt: Date;
  startTime: Date;
  endTime: Date;
  rootEndedAt: Date | null;
  durationMs: number;
  stepCount: number;
  llmCallCount: number;
  toolCallCount: number;
  toolErrorCount: number;
  usageMissingCount: number;
  costMissingCount: number;
  inputTokens: number;
  outputTokens: number;
  costMicros: number;
  completeness: "complete" | "incomplete";
  ingestState: "open" | "sealed_complete" | "sealed_partial";
  sealedAt: Date | null;
  sealAfter: Date | null;
}

export interface TraceAggregationClock {
  now: Date;
  rootSealGraceMs: number;
  idleTimeoutMs: number;
}

export function aggregateTraceSpans(
  traceId: string,
  spans: StoredTraceSpan[],
  clock: TraceAggregationClock,
): AggregatedTrace {
  const spanIds = new Set(spans.map((span) => span.span_id));
  const root =
    spans.find((span) => span.span_type === "agent.run") ??
    spans.find(
      (span) =>
        span.parent_span_id === null || !spanIds.has(span.parent_span_id),
    );
  const llmSpans = spans.filter((span) => span.span_type === "llm.call");
  const toolSpans = spans.filter((span) => span.span_type === "tool.call");
  const firstSpan = spans[0];
  const lastSpan = spans[spans.length - 1];
  const fallback = root ?? firstSpan;
  if (
    firstSpan === undefined ||
    lastSpan === undefined ||
    fallback === undefined
  ) {
    throw new Error(`Trace ${traceId} has no usable spans`);
  }

  const rootAttributes = root?.attributes ?? {};
  const firstLlm = llmSpans[0];
  const runStatus =
    stringValue(rootAttributes["agent.run.status"]) ??
    (root?.status === "ERROR" ? "failed" : null);
  const model =
    firstLlm === undefined
      ? null
      : (stringValue(firstLlm.attributes["gen_ai.request.model"]) ?? null);
  const promptVersion =
    stringValue(rootAttributes["agent.prompt.version"]) ??
    (firstLlm === undefined
      ? null
      : (stringValue(firstLlm.attributes["agent.prompt.version"]) ?? null));
  const evalCaseId = stringValue(rootAttributes["agent.eval.case_id"]);
  const sealAfter =
    root === undefined
      ? new Date(lastSpan.end_time.getTime() + clock.idleTimeoutMs)
      : new Date(root.end_time.getTime() + clock.rootSealGraceMs);
  const sealed = clock.now >= sealAfter;
  const expected = rootAttributes["agent.run.expected_child_spans"];
  const expectedMismatch =
    typeof expected === "number" &&
    Number.isSafeInteger(expected) &&
    expected >= 0 &&
    spanIds.size - 1 !== expected;
  const missingParent = spans.some(
    (span) => span.parent_span_id !== null && !spanIds.has(span.parent_span_id),
  );
  const browserRuntime =
    root?.resource_attributes["agent.ingest.credential_kind"] === "browser" ||
    ["browser", "worker"].includes(
      String(root?.resource_attributes["agent.sdk.runtime"]),
    );
  const incomplete =
    root === undefined ||
    (browserRuntime && root.span_type !== "agent.run") ||
    expectedMismatch ||
    missingParent;
  const ingestState = !sealed
    ? "open"
    : incomplete
      ? "sealed_partial"
      : "sealed_complete";

  return {
    traceId,
    projectId: root?.project_id ?? firstSpan.project_id ?? DEFAULT_PROJECT_ID,
    sessionId: stringValue(rootAttributes["agent.session.id"]) ?? null,
    rootSpanId: root?.span_id ?? null,
    appName:
      stringValue(fallback.resource_attributes["agent.app.name"]) ?? null,
    runName: root?.name ?? fallback.name,
    serviceName: root?.service_name ?? fallback.service_name,
    serviceVersion: root?.service_version ?? fallback.service_version,
    environment: root?.environment ?? fallback.environment,
    taskType: stringValue(rootAttributes["agent.task.type"]),
    promptVersion,
    evalCaseId,
    model,
    runStatus,
    stopReason: stringValue(rootAttributes["agent.run.stop_reason"]),
    firstSpanAt: firstSpan.start_time,
    lastSpanAt: lastSpan.end_time,
    startTime: firstSpan.start_time,
    endTime: lastSpan.end_time,
    rootEndedAt: root?.end_time ?? null,
    durationMs: lastSpan.end_time.getTime() - firstSpan.start_time.getTime(),
    stepCount: llmSpans.length + toolSpans.length,
    llmCallCount: llmSpans.length,
    toolCallCount: toolSpans.length,
    toolErrorCount: toolSpans.filter((span) => span.status === "ERROR").length,
    costMissingCount: llmSpans.filter((span) => span.cost_micros === null)
      .length,
    usageMissingCount: llmSpans.filter(
      (span) => span.input_tokens === null || span.output_tokens === null,
    ).length,
    inputTokens: sumNumeric(spans, "input_tokens"),
    outputTokens: sumNumeric(spans, "output_tokens"),
    costMicros: sumNumeric(spans, "cost_micros"),
    completeness: incomplete ? "incomplete" : "complete",
    ingestState,
    sealedAt: sealed ? clock.now : null,
    sealAfter: sealed ? null : sealAfter,
  };
}

function sumNumeric(
  spans: StoredTraceSpan[],
  field: "input_tokens" | "output_tokens" | "cost_micros",
): number {
  return spans.reduce(
    (total, span) => total + (span[field] === null ? 0 : Number(span[field])),
    0,
  );
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}
