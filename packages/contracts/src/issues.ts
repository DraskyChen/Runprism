export const ISSUE_RULE_VERSION = "v1";

export type IssueOutcome = "failed" | "recovered";

export interface RuntimeIssueSpanInput {
  spanId: string;
  spanType: string;
  name: string;
  status: string;
  errorType?: string | null;
  attributes: Record<string, unknown>;
}

export interface RuntimeIssueTraceInput {
  projectId: string;
  traceId: string;
  environment: string | null;
  appName: string | null;
  runName: string;
  serviceVersion: string | null;
  sessionId: string | null;
  runStatus: string | null;
  toolErrorCount: number;
  startTime: Date;
  spans: RuntimeIssueSpanInput[];
}

export interface ExtractedRuntimeIssueSignal {
  ruleVersion: string;
  fingerprint: string;
  environment: string;
  appName: string;
  operationName: string;
  errorType: string;
  errorTemplate: string;
  title: string;
  failingSpanId: string | null;
  outcome: IssueOutcome;
}

const UUID_PATTERN =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const ISO_TIMESTAMP_PATTERN =
  /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/gi;
const HEX_ID_PATTERN = /\b0x[0-9a-f]{4,}\b|\b[0-9a-f]{16,}\b/gi;
const PREFIXED_ID_PATTERN =
  /\b(?:(?:req|trace|span|sess|session|run|job|txn|err)[_-][a-z0-9_-]{3,}|(?:order|user|cust|id)[_-](?=[a-z0-9_-]*\d)[a-z0-9_-]{2,})\b/gi;
const KEY_VALUE_ID_PATTERN =
  /\b(request_id|trace_id|span_id|session_id|order_id|user_id|id)\s*[:=]\s*[^\s,;)]+/gi;
const DURATION_PATTERN = /\b\d+(?:\.\d+)?\s*(ms|s|sec|secs|seconds|us|µs)\b/gi;
const NUMBER_PATTERN = /\b\d+(?:\.\d+)?\b/g;

export function normalizeErrorTemplate(rawMessage: string | null | undefined): string {
  if (rawMessage === null || rawMessage === undefined) {
    return "";
  }
  const singleLine = rawMessage.replace(/\s+/g, " ").trim();
  if (singleLine === "") {
    return "";
  }
  const scrubbed = singleLine
    .replace(UUID_PATTERN, "<uuid>")
    .replace(ISO_TIMESTAMP_PATTERN, "<ts>")
    .replace(KEY_VALUE_ID_PATTERN, "$1=<id>")
    .replace(PREFIXED_ID_PATTERN, "<id>")
    .replace(HEX_ID_PATTERN, "<hex>")
    .replace(DURATION_PATTERN, "<n>$1")
    .replace(NUMBER_PATTERN, (match, offset, full: string) => {
      const prefix = full.slice(Math.max(0, offset - 12), offset).toLowerCase();
      if (/\b(?:http|status|code)\s*[:=]?\s*$/.test(prefix) && /^[45]\d\d$/.test(match)) {
        return match;
      }
      return "<n>";
    })
    .replace(/\s+/g, " ")
    .trim();
  return scrubbed.length > 180 ? `${scrubbed.slice(0, 177)}...` : scrubbed;
}

export function classifyRuntimeIssueOutcome(
  runStatus: string | null,
  toolErrorCount: number,
): IssueOutcome | null {
  if (runStatus === "failed" || runStatus === "timeout" || runStatus === "partial") {
    return "failed";
  }
  if (toolErrorCount > 0 && runStatus === "success") {
    return "recovered";
  }
  if (toolErrorCount > 0) {
    return "failed";
  }
  return null;
}

export function extractRuntimeIssueSignals(
  input: RuntimeIssueTraceInput,
): ExtractedRuntimeIssueSignal[] {
  const errorSpans = input.spans.filter((span) => span.status === "ERROR");
  const outcome =
    classifyRuntimeIssueOutcome(input.runStatus, input.toolErrorCount) ??
    (errorSpans.length > 0
      ? input.runStatus === "success"
        ? "recovered"
        : "failed"
      : null);
  if (outcome === null) {
    return [];
  }

  const environment = normalizeKeyPart(input.environment);
  const appName = normalizeKeyPart(input.appName);

  const prioritizedSpans = prioritizeErrorSpans(errorSpans);
  const seen = new Set<string>();
  const signals: ExtractedRuntimeIssueSignal[] = [];

  for (const span of prioritizedSpans) {
    const operationName = extractOperationName(span, input.runName);
    const errorType = extractErrorType(span, input.runStatus);
    const rawMessage = extractErrorMessage(span);
    const errorTemplate = normalizeErrorTemplate(rawMessage);
    const fingerprint = buildRuntimeFingerprint({
      environment,
      appName,
      operationName,
      errorType,
      errorTemplate,
    });
    if (seen.has(fingerprint)) {
      continue;
    }
    seen.add(fingerprint);
    signals.push({
      ruleVersion: ISSUE_RULE_VERSION,
      fingerprint,
      environment,
      appName,
      operationName,
      errorType,
      errorTemplate,
      title: buildIssueTitle(operationName, errorType, errorTemplate),
      failingSpanId: span.spanId,
      outcome,
    });
  }

  if (signals.length === 0) {
    const operationName = input.runName.trim() || "agent.run";
    const errorType =
      input.runStatus === "timeout"
        ? "TimeoutError"
        : input.runStatus === "partial"
          ? "PartialRunError"
          : "RuntimeError";
    const errorTemplate =
      input.runStatus === "timeout"
        ? "Agent run timed out"
        : input.runStatus === "partial"
          ? "Agent run completed partially"
          : "Agent run failed";
    const fingerprint = buildRuntimeFingerprint({
      environment,
      appName,
      operationName,
      errorType,
      errorTemplate,
    });
    signals.push({
      ruleVersion: ISSUE_RULE_VERSION,
      fingerprint,
      environment,
      appName,
      operationName,
      errorType,
      errorTemplate,
      title: buildIssueTitle(operationName, errorType, errorTemplate),
      failingSpanId: null,
      outcome,
    });
  }

  return signals;
}

export function buildRuntimeFingerprint(parts: {
  environment: string;
  appName: string;
  operationName: string;
  errorType: string;
  errorTemplate: string;
}): string {
  const canonical = [
    ISSUE_RULE_VERSION,
    "runtime_failure",
    parts.environment.toLowerCase(),
    parts.appName.toLowerCase(),
    parts.operationName.toLowerCase(),
    parts.errorType.toLowerCase(),
    parts.errorTemplate.toLowerCase(),
  ].join("|");
  return `rf:${ISSUE_RULE_VERSION}:${fnv1a64Hex(canonical)}`;
}

function prioritizeErrorSpans(
  errorSpans: RuntimeIssueSpanInput[],
): RuntimeIssueSpanInput[] {
  const toolSpans = errorSpans.filter((span) => span.spanType === "tool.call");
  if (toolSpans.length > 0) {
    return toolSpans;
  }
  const leafSpans = errorSpans.filter((span) => span.spanType !== "agent.run");
  if (leafSpans.length > 0) {
    return leafSpans;
  }
  return errorSpans;
}

function extractOperationName(
  span: RuntimeIssueSpanInput,
  fallbackRunName: string,
): string {
  const toolName = readStringAttr(span.attributes, [
    "agent.tool.name",
    "tool.name",
    "gen_ai.tool.name",
  ]);
  if (toolName !== null) {
    return toolName;
  }
  const spanName = span.name.trim();
  return spanName !== "" ? spanName : fallbackRunName.trim() || "agent.run";
}

function extractErrorType(
  span: RuntimeIssueSpanInput,
  runStatus: string | null,
): string {
  if (span.errorType !== null && span.errorType !== undefined && span.errorType.trim() !== "") {
    return span.errorType.trim();
  }
  const attrType = readStringAttr(span.attributes, [
    "agent.error.type",
    "error.type",
    "exception.type",
  ]);
  if (attrType !== null) {
    return attrType;
  }
  if (runStatus === "timeout") {
    return "TimeoutError";
  }
  if (span.spanType === "tool.call") {
    return "ToolError";
  }
  if (span.spanType === "llm.call") {
    return "LlmError";
  }
  return "RuntimeError";
}

function extractErrorMessage(span: RuntimeIssueSpanInput): string {
  return (
    readStringAttr(span.attributes, [
      "agent.error.message",
      "error.message",
      "exception.message",
      "otel.status_description",
    ]) ?? ""
  );
}

function readStringAttr(
  attributes: Record<string, unknown>,
  keys: string[],
): string | null {
  for (const key of keys) {
    const value = attributes[key];
    if (typeof value === "string" && value.trim() !== "") {
      return value.trim();
    }
  }
  return null;
}

function buildIssueTitle(
  operationName: string,
  errorType: string,
  errorTemplate: string,
): string {
  const base =
    errorTemplate !== ""
      ? `${operationName} · ${errorType}: ${errorTemplate}`
      : `${operationName} · ${errorType}`;
  return base.length > 160 ? `${base.slice(0, 157)}...` : base;
}

function normalizeKeyPart(value: string | null | undefined): string {
  return value === null || value === undefined ? "" : value.trim();
}

function fnv1a64Hex(input: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= BigInt(input.charCodeAt(i));
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, "0");
}
