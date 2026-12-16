import type {
  IngestHealthResponse,
  MeResponse,
  ReviewItem,
  TraceDetail as ApiTraceDetail,
  TraceListItem,
  TraceListResponse,
  TraceSpan as ApiTraceSpan,
} from "@runprism/contracts";

import {
  getJson,
  getText,
  HttpError,
  postJson,
} from "../../shared/http.js";
import type {
  ReviewInput,
  SpanStatus,
  SpanType,
  TraceFilters,
  TraceSpanView,
  TraceStatus,
  TraceView,
} from "./model.js";

export interface TracePage {
  items: TraceView[];
  nextCursor: string | null;
}

export interface TraceConversation {
  trace: TraceView;
  spans: TraceSpanView[];
  messages: TraceConversationMessage[];
  reasoning: TraceReasoningStep[];
}

export interface TraceConversationMessage {
  id: string;
  role: "system" | "user";
  content: string;
}

export interface TraceReasoningStep {
  id: string;
  spanId: string;
  text: string;
  latencyMs: number;
}

export async function fetchTraces(
  filters: TraceFilters,
  cursor: string | null = null,
  startedAfter = filters.startedAfter ??
    new Date(Date.now() - rangeMilliseconds(filters.timeRange)).toISOString(),
): Promise<TracePage> {
  const params = queryParameters(filters, startedAfter);
  if (cursor !== null) {
    params.set("cursor", cursor);
  }
  params.set("limit", "50");
  const body = await getJson<TraceListResponse>(
    `/api/v1/traces?${params.toString()}`,
  );
  return {
    items: body.items.map(toTraceView),
    nextCursor: body.nextCursor,
  };
}

export async function fetchTraceDetail(
  traceId: string,
  canViewContent: boolean,
): Promise<TraceView> {
  const body = await getJson<ApiTraceDetail>(
    `/api/v1/traces/${encodeURIComponent(traceId)}`,
  );
  const parentBySpanId = new Map(
    body.spans.map((span) => [span.spanId, span.parentSpanId]),
  );
  const hydratedSpans = await Promise.all(
    body.spans.map(async (span) => {
      const [inputContent, outputContent] = await Promise.all([
        fetchContent(span.inputContentRef, canViewContent),
        fetchContent(span.outputContentRef, canViewContent),
      ]);
      return toSpanView(
        span,
        parentBySpanId,
        inputContent,
        outputContent,
      );
    }),
  );
  return {
    ...toTraceView(body),
    spans: hydratedSpans,
    scores: body.scores,
    evaluationExecutions: body.evaluationExecutions,
    feedback: body.feedback,
    reviews: body.reviews,
  };
}

export async function fetchTraceConversation(
  traceId: string,
  canViewContent: boolean,
): Promise<TraceConversation> {
  const body = await getJson<ApiTraceDetail>(
    `/api/v1/traces/${encodeURIComponent(traceId)}`,
  );
  const parentBySpanId = new Map(
    body.spans.map((span) => [span.spanId, span.parentSpanId]),
  );
  const selectedSpans = body.spans.slice(0, 24);
  const hydratedSpans = await Promise.all(
    selectedSpans.map(async (span) => {
      const [inputContent, outputContent] = await Promise.all([
        fetchContent(span.inputContentRef, canViewContent),
        fetchContent(span.outputContentRef, canViewContent),
      ]);
      return toSpanView(
        span,
        parentBySpanId,
        inputContent,
        outputContent,
      );
    }),
  );
  return buildTraceConversation({
    ...toTraceView(body),
    spans: hydratedSpans,
    scores: body.scores,
    evaluationExecutions: body.evaluationExecutions,
    feedback: body.feedback,
    reviews: body.reviews,
  });
}

export function buildTraceConversation(
  trace: TraceView,
): TraceConversation {
  return {
    trace,
    spans: trace.spans,
    messages: extractTraceConversationMessages(trace.spans),
    reasoning: extractReasoningSteps(trace.spans),
  };
}

export async function fetchMe(): Promise<MeResponse> {
  return getJson<MeResponse>("/api/v1/me");
}

export async function fetchIngestHealth(
  windowHours: number,
): Promise<IngestHealthResponse> {
  return getJson<IngestHealthResponse>(
    `/api/v1/operations/ingest?windowHours=${windowHours}`,
  );
}

export async function submitTraceReview(
  traceId: string,
  input: ReviewInput,
): Promise<ReviewItem> {
  return postJson<ReviewItem, ReviewInput>(
    `/api/v1/traces/${encodeURIComponent(traceId)}/reviews`,
    input,
  );
}

function queryParameters(
  filters: TraceFilters,
  startedAfter: string,
): URLSearchParams {
  const params = new URLSearchParams();
  params.set("startedAfter", startedAfter);
  if (filters.credentialKind !== undefined && filters.credentialKind !== "all") params.set("credentialKind", filters.credentialKind);
  if (filters.startedBefore !== undefined) {
    params.set("startedBefore", filters.startedBefore);
  }
  setText(params, "search", filters.search);
  setFilter(params, "status", filters.status);
  setFilter(params, "environment", filters.environment);
  setText(params, "appName", filters.appName);
  setText(params, "taskType", filters.taskType);
  setText(params, "model", filters.model);
  setText(params, "promptVersion", filters.promptVersion);
  setText(params, "serviceVersion", filters.serviceVersion);
  setFilter(params, "hasErrors", filters.hasErrors);
  setFilter(params, "reviewStatus", filters.reviewStatus);
  return params;
}

function setText(
  params: URLSearchParams,
  key: string,
  value: string,
): void {
  const normalized = value.trim();
  if (normalized !== "") {
    params.set(key, normalized);
  }
}

function setFilter(
  params: URLSearchParams,
  key: string,
  value: string,
): void {
  if (value !== "all") {
    params.set(key, value);
  }
}

function rangeMilliseconds(range: TraceFilters["timeRange"]): number {
  return range === "24h"
    ? 24 * 60 * 60 * 1000
    : range === "7d"
      ? 7 * 24 * 60 * 60 * 1000
      : 30 * 24 * 60 * 60 * 1000;
}

function toTraceView(trace: TraceListItem): TraceView {
  return {
    id: trace.traceId,
    runName: trace.runName,
    userId: trace.userId ?? "",
    sessionId: trace.sessionId ?? "unknown",
    appName: trace.appName ?? "unknown",
    serviceVersion: trace.serviceVersion ?? "unknown",
    taskType: trace.taskType ?? "other",
    model: trace.model ?? "unknown",
    promptVersion: trace.promptVersion ?? "unknown",
    evalCaseId: trace.evalCaseId,
    environment: trace.environment ?? "unknown",
    status: normalizeTraceStatus(trace.runStatus),
    ingestState: trace.ingestState,
    latencyMs: trace.latencyMs ?? 0,
    costKnown: trace.costMicros !== null,
    usageKnown: trace.inputTokens !== null && trace.outputTokens !== null,
    credentialKind: trace.credentialKind,
    costMicros: trace.costMicros ?? 0,
    inputTokens: trace.inputTokens ?? 0,
    outputTokens: trace.outputTokens ?? 0,
    inputSummary: trace.inputSummary ?? "",
    outputSummary: trace.outputSummary ?? "",
    stepCount: trace.stepCount ?? 0,
    toolErrorCount: trace.toolErrorCount ?? 0,
    reviewStatus: trace.reviewStatus,
    startedAt: trace.startedAt ?? new Date(0).toISOString(),
    spans: [],
    scores: [],
    evaluationExecutions: [],
    feedback: [],
    reviews: [],
  };
}

function toSpanView(
  span: ApiTraceSpan,
  parentBySpanId: ReadonlyMap<string, string | null>,
  inputContent: FetchedContent,
  outputContent: FetchedContent,
): TraceSpanView {
  const attributesText = JSON.stringify(span.attributes, null, 2);
  const spanType = normalizeSpanType(span.spanType);
  return {
    id: span.spanId,
    parentId: span.parentSpanId,
    name: span.name,
    type: spanType,
    status: normalizeSpanStatus(span.status),
    depth: spanDepth(span, parentBySpanId),
    startTime: span.startTime,
    endTime: span.endTime,
    latencyMs: span.durationMs,
    ...(span.inputTokens === null ? {} : { inputTokens: span.inputTokens }),
    ...(span.outputTokens === null ? {} : { outputTokens: span.outputTokens }),
    ...(span.costMicros === null ? {} : { costMicros: span.costMicros }),
    input:
      inputContent.text ??
      stringAttribute(span.attributes, "agent.input.summary") ??
      (spanType === "tool"
        ? stringAttribute(span.attributes, "agent.tool.args.summary")
        : undefined) ??
      attributesText,
    output:
      outputContent.text ??
      stringAttribute(span.attributes, "agent.output.summary") ??
      stringAttribute(span.attributes, "agent.error.message") ??
      (span.outputContentRef === null
        ? "No output summary captured."
        : `Content reference: ${span.outputContentRef}`),
    inputDownloadable: inputContent.downloadable,
    outputDownloadable: outputContent.downloadable,
    metadata: Object.fromEntries(
      Object.entries(span.attributes).map(([key, value]) => [
        key,
        typeof value === "string" ? value : JSON.stringify(value),
      ]),
    ),
  };
}

interface FetchedContent {
  text: string | undefined;
  downloadable: boolean;
}

async function fetchContent(
  contentId: string | null,
  canViewContent: boolean,
): Promise<FetchedContent> {
  if (contentId === null) {
    return { text: undefined, downloadable: false };
  }
  if (!canViewContent) {
    return {
      text: "Content viewing requires reviewer permission.",
      downloadable: false,
    };
  }
  try {
    return {
      text: await getText(`/api/v1/content/${encodeURIComponent(contentId)}`),
      downloadable: true,
    };
  } catch (error) {
    if (error instanceof HttpError && error.status === 410) {
      return {
        text: "Content expired under the configured retention policy.",
        downloadable: false,
      };
    }
    if (error instanceof HttpError && error.status === 403) {
      return {
        text: "Content viewing requires reviewer permission.",
        downloadable: false,
      };
    }
    return { text: "Content is unavailable.", downloadable: false };
  }
}

function spanDepth(
  span: ApiTraceSpan,
  parentBySpanId: ReadonlyMap<string, string | null>,
): number {
  let depth = 0;
  let parentId = span.parentSpanId;
  const visited = new Set<string>();
  while (parentId !== null && depth < 32 && !visited.has(parentId)) {
    visited.add(parentId);
    const nextParentId = parentBySpanId.get(parentId);
    if (nextParentId === undefined) {
      break;
    }
    depth += 1;
    parentId = nextParentId;
  }
  return depth;
}

function normalizeTraceStatus(
  status: TraceListItem["runStatus"],
): TraceStatus {
  switch (status) {
    case "success":
    case "failed":
    case "partial":
    case "cancelled":
    case "timeout":
      return status;
    default:
      return "partial";
  }
}

function normalizeSpanType(type: ApiTraceSpan["spanType"]): SpanType {
  switch (type) {
    case "llm.call":
      return "llm";
    case "tool.call":
      return "tool";
    case "retrieval":
      return "retrieval";
    default:
      return "agent";
  }
}

function normalizeSpanStatus(status: ApiTraceSpan["status"]): SpanStatus {
  switch (status) {
    case "ERROR":
      return "error";
    case "UNSET":
      return "partial";
    default:
      return "ok";
  }
}

function stringAttribute(
  attributes: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = attributes[key];
  return typeof value === "string" ? value : undefined;
}

function extractTraceConversationMessages(
  spans: TraceSpanView[],
): TraceConversationMessage[] {
  const messages: TraceConversationMessage[] = [];
  const seen = new Set<string>();

  for (const span of spans) {
    const parsed = parseJson(span.input);
    const candidates = extractMessages(parsed);

    for (const candidate of candidates) {
      const content = messageContent(candidate.content).trim();
      if (content === "") {
        continue;
      }

      const role = normalizeMessageRole(candidate.role);
      if (role === null) {
        continue;
      }

      const key = `${role}:${content}`;
      if (seen.has(key)) {
        continue;
      }

      seen.add(key);
      messages.push({
        id: `${span.id}-${role}-${messages.length}`,
        role,
        content,
      });
    }

    const summary = stringAttribute(
      span.metadata,
      "agent.input.summary",
    );
    if (summary !== undefined && !seen.has(`user:${summary}`)) {
      seen.add(`user:${summary}`);
      messages.push({
        id: `${span.id}-user-summary`,
        role: "user",
        content: summary,
      });
    }
  }

  return messages.filter(
    (message, index, all) =>
      all.findIndex(
        (candidate) =>
          candidate.role === message.role &&
          candidate.content === message.content,
      ) === index,
  );
}

function extractMessages(
  value: unknown,
): Array<{ role: unknown; content: unknown }> {
  if (Array.isArray(value)) {
    return value
      .filter(isRecord)
      .map((message) => ({
        role: message.role,
        content: message.content,
      }));
  }

  if (!isRecord(value)) {
    return [];
  }

  for (const key of ["messages", "input", "prompt", "conversation"]) {
    const nested = extractMessages(value[key]);
    if (nested.length > 0) {
      return nested;
    }
  }

  const systemPrompt = firstString(value, [
    "system",
    "system_prompt",
    "systemPrompt",
  ]);
  const userPrompt = firstString(value, [
    "request",
    "user_input",
    "userInput",
    "prompt",
    "query",
  ]);

  return [
    ...(systemPrompt === undefined
      ? []
      : [{ role: "system", content: systemPrompt }]),
    ...(userPrompt === undefined
      ? []
      : [{ role: "user", content: userPrompt }]),
  ];
}

function normalizeMessageRole(
  role: unknown,
): TraceConversationMessage["role"] | null {
  if (typeof role !== "string") {
    return null;
  }

  const normalized = role.toLowerCase();
  return normalized === "system" || normalized === "user"
    ? normalized
    : null;
}

function messageContent(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  if (Array.isArray(value)) {
    return value
      .map((part) => {
        if (typeof part === "string") {
          return part;
        }
        if (isRecord(part)) {
          return typeof part.text === "string" ? part.text : "";
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }

  return value === undefined ? "" : JSON.stringify(value, null, 2);
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function firstString(
  value: Record<string, unknown>,
  keys: string[],
): string | undefined {
  for (const key of keys) {
    if (typeof value[key] === "string" && value[key].trim() !== "") {
      return value[key];
    }
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function extractReasoningSteps(
  spans: TraceSpanView[],
): TraceReasoningStep[] {
  return spans.flatMap((span) => {
    if (span.type !== "llm") {
      return [];
    }

    const text = extractThought(span.output);
    return text === null
      ? []
      : [
          {
            id: `${span.id}-reasoning`,
            spanId: span.id,
            text,
            latencyMs: span.latencyMs,
          },
        ];
  });
}

function extractThought(output: string): string | null {
  const parsed = parseJson(output);
  if (isRecord(parsed) && typeof parsed.thought === "string") {
    return parsed.thought;
  }

  const patterns = [
    /thought\s*=\s*'((?:\\.|[^'])*)'/s,
    /thought\s*=\s*"((?:\\.|[^"])*)"/s,
    /"thought"\s*:\s*"((?:\\.|[^"])*)"/s,
    /thought\s*:\s*'((?:\\.|[^'])*)'/s,
    /thought\s*:\s*"((?:\\.|[^"])*)"/s,
  ];

  for (const pattern of patterns) {
    const match = output.match(pattern);
    if (match?.[1] !== undefined) {
      return decodeEscapedText(match[1]);
    }
  }

  return null;
}

function decodeEscapedText(value: string): string {
  return value
    .replaceAll("\\'", "'")
    .replaceAll('\\"', '"')
    .replaceAll("\\n", "\n")
    .replaceAll("\\\\", "\\");
}
