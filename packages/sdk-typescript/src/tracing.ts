import {
  ATTR,
  normalizeTaskType,
  type ContentRecorded,
  type ErrorCategory,
  type RunStatus,
  type ToolType,
} from "./generated.js";
import {
  context,
  createContextKey,
  SpanKind,
  SpanStatusCode,
  trace,
  type Attributes,
  type Span,
  type Context,
} from "@opentelemetry/api";
import {
  commonAttributes,
  extensionAttributes,
  redact,
  recordError,
  summarize,
  type CommonSpanOptions,
} from "./attributes.js";
import { captureContent, createRunCaptureContext } from "./content.js";
import {
  getAgentTracer,
  registerOpenRun,
  trackTelemetry,
} from "./runtime-state.js";
import { parentContext, type TelemetryContext } from "./telemetry-context.js";
import { recordTelemetryHealth, safely } from "./telemetry-health.js";

export interface ContentSpanOptions<TResult = unknown> {
  inputContent?: unknown;
  extractOutputContent?: (result: TResult) => unknown;
  parent?: TelemetryContext;
}
export interface AgentRunOptions<TResult = unknown>
  extends CommonSpanOptions, ContentSpanOptions<TResult> {
  name?: string;
  sessionId: string;
  taskType: string;
  runId?: string;
  userId?: string;
  promptVersion?: string;
  evalCaseId?: string;
}
export interface SpanEndOptions {
  error?: unknown;
  outputSummary?: string;
  outputContent?: unknown;
  interrupted?: boolean;
}
export interface AgentRunEndOptions extends SpanEndOptions {
  status?: RunStatus;
  stopReason?: string;
}
export interface SpanHandle {
  readonly context: TelemetryContext;
  readonly traceId: string;
  readonly spanId: string;
  end(result?: SpanEndOptions): void;
}
export interface LlmSpanHandle extends SpanHandle {
  setTelemetry(value: LlmCallTelemetry): void;
}
export interface AgentRunHandle {
  complete(status: RunStatus, stopReason?: string): void;
  setUserId(userId: string): void;
  setCost(costMicros: number, currency: string): void;
  setOutputSummary(outputSummary: string): void;
}
export interface AgentRunSpanHandle
  extends AgentRunHandle, Omit<SpanHandle, "end"> {
  end(result?: AgentRunEndOptions): void;
  addExpectedChildSpans(count: number): void;
  startLlmCall(options: LlmCallOptions): LlmSpanHandle;
  startToolCall(options: ToolCallOptions): SpanHandle;
  startRetrieval(options: RetrievalOptions): SpanHandle;
  startSubAgent(options: SubAgentOptions): SpanHandle;
  withLlmCall<T>(
    options: LlmCallOptions<T>,
    operation: () => Promise<T>,
  ): Promise<T>;
  withToolCall<T>(
    options: ToolCallOptions<T>,
    operation: () => Promise<T>,
  ): Promise<T>;
  withRetrieval<T>(
    options: RetrievalOptions<T>,
    operation: () => Promise<T>,
  ): Promise<T>;
  withSubAgent<T>(
    options: SubAgentOptions<T>,
    operation: () => Promise<T>,
  ): Promise<T>;
}
export interface LlmCallTelemetry {
  extensions?: Record<string, string | number | boolean>;
  outputSummary?: string;
  inputTokens?: number;
  outputTokens?: number;
  responseModel?: string;
  finishReasons?: string[];
  cachedTokens?: number;
  reasoningTokens?: number;
  ttftMs?: number;
  streaming?: boolean;
  retryCount?: number;
  costMicros?: number;
}
export interface LlmCallOptions<TResult = unknown>
  extends CommonSpanOptions, LlmCallTelemetry, ContentSpanOptions<TResult> {
  name?: string;
  provider: string;
  requestModel: string;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  promptId?: string;
  promptVersion?: string;
  extractTelemetry?: (result: TResult) => LlmCallTelemetry;
}
export interface ToolCallOptions<TResult = unknown>
  extends CommonSpanOptions, ContentSpanOptions<TResult> {
  name: string;
  type?: ToolType;
  callId?: string;
  argsSummary?: string;
  retryCount?: number;
}
export interface RetrievalOptions<TResult = unknown>
  extends CommonSpanOptions, ContentSpanOptions<TResult> {
  name?: string;
  source?: string;
  query?: string;
  topK?: number;
  resultCount?: number;
  documentIds?: string[];
  scores?: number[];
}
export interface SubAgentOptions<TResult = unknown>
  extends CommonSpanOptions, ContentSpanOptions<TResult> {
  name: string;
  role?: string;
}
export interface TraceToolOptions<
  TArgs extends unknown[],
  TResult,
> extends Omit<
  ToolCallOptions<TResult>,
  "name" | "inputContent" | "extractOutputContent"
> {
  inputContent?: (args: TArgs) => unknown;
  extractOutputContent?: (result: TResult) => unknown;
}
interface RunState {
  ended: boolean;
  descendants: number;
  children: Set<InternalHandle>;
}
const RUN_KEY = createContextKey("runprism.run_owner");
interface InternalHandle extends LlmSpanHandle {
  readonly span: Span;
  readonly ended: boolean;
  setAttributes(attributes: Attributes): void;
}
function makeHandle(
  name: string,
  attributes: Attributes,
  options: ContentSpanOptions,
  category: ErrorCategory,
  prefix: string,
  root = false,
): InternalHandle {
  const parent = parentContext(options.parent, root);
  const owner = parent.getValue(RUN_KEY) as RunState | undefined;
  const blocked = owner?.ended === true;
  if (blocked) recordTelemetryHealth("lateMutations");
  const span = blocked
    ? trace.wrapSpanContext({
        traceId: "0".repeat(32),
        spanId: "0".repeat(16),
        traceFlags: 0,
      })
    : getAgentTracer().startSpan(
        name,
        { kind: SpanKind.INTERNAL, attributes },
        parent,
      );
  let otel = trace.setSpan(parent, span);
  if (root)
    otel = createRunCaptureContext(
      `${span.spanContext().traceId}:${span.spanContext().spanId}`,
      otel,
    );
  const input = blocked
    ? Promise.resolve(undefined)
    : captureOptional(`${prefix}_input`, options.inputContent, otel);
  let ended = blocked;
  let hasInput = typeof attributes[ATTR.genAiUsageInputTokens] === "number";
  let hasOutput = typeof attributes[ATTR.genAiUsageOutputTokens] === "number";
  const handle: InternalHandle = {
    span,
    context: { otel },
    traceId: span.spanContext().traceId,
    spanId: span.spanContext().spanId,
    get ended() {
      return ended;
    },
    setAttributes(value) {
      if (ended) {
        recordTelemetryHealth("lateMutations");
        return;
      }
      safely(() => span.setAttributes(value));
    },
    setTelemetry(value) {
      if (ended) {
        recordTelemetryHealth("lateMutations");
        return;
      }
      if (value.inputTokens !== undefined) hasInput = true;
      if (value.outputTokens !== undefined) hasOutput = true;
      safely(() => span.setAttributes(llmTelemetryAttributes(value)));
    },
    end(result = {}) {
      if (ended) {
        recordTelemetryHealth("lateMutations");
        return;
      }
      ended = true;
      owner?.children.delete(handle);
      const endTime = Date.now();
      if (prefix === "llm" && !(hasInput && hasOutput))
        recordTelemetryHealth("usageMissing");
      safely(() => {
        if (result.outputSummary !== undefined)
          span.setAttribute(
            ATTR.agentOutputSummary,
            summarize(result.outputSummary) ?? "",
          );
        if (result.interrupted)
          span.setAttribute("agent.x.runprism.interrupted", true);
        if (result.error !== undefined)
          recordError(span, result.error, category);
        if (!root)
          span.setStatus({
            code:
              result.error !== undefined || result.interrupted
                ? SpanStatusCode.ERROR
                : SpanStatusCode.OK,
          });
      });
      const output = captureOptional(
        `${prefix}_output`,
        result.outputContent,
        otel,
      );
      const finish = async () => {
        try {
          const [inputRef, outputRef] = await Promise.all([input, output]);
          if (inputRef !== undefined || outputRef !== undefined)
            span.setAttributes({
              [ATTR.agentContentRecorded]: "full",
              ...optional(ATTR.agentInputRef, inputRef),
              ...optional(ATTR.agentOutputRef, outputRef),
            });
        } catch {
          recordTelemetryHealth("telemetryErrors");
        } finally {
          span.end(endTime);
        }
      };
      trackTelemetry(finish());
    },
  };
  if (!blocked && owner !== undefined) {
    owner.descendants += span.isRecording() ? 1 : 0;
    owner.children.add(handle);
  }
  return handle;
}
export function startAgentRun(options: AgentRunOptions): AgentRunSpanHandle {
  const handle = makeHandle(
    options.name ?? "agent.run",
    {
      ...commonAttributes("agent.run", options),
      [ATTR.agentSessionId]: options.sessionId,
      [ATTR.agentTaskType]: normalizeTaskType(options.taskType),
      ...optional(ATTR.agentRunId, options.runId),
      ...optional(ATTR.agentUserId, options.userId),
      ...optional(ATTR.agentPromptVersion, options.promptVersion),
      ...optional(ATTR.agentEvalCaseId, options.evalCaseId),
    },
    options,
    "other",
    "agent",
    true,
  );
  const state: RunState = { ended: false, descendants: 0, children: new Set() };
  const bound: TelemetryContext = {
    otel: handle.context.otel.setValue(RUN_KEY, state),
  };
  let status: RunStatus | undefined;
  let stopReason: string | undefined;
  const untrack = registerOpenRun((leaving) =>
    run.end({ status: "partial", interrupted: leaving }),
  );
  const run: AgentRunSpanHandle = {
    context: bound,
    traceId: handle.traceId,
    spanId: handle.spanId,
    addExpectedChildSpans(count) {
      if (state.ended || !Number.isSafeInteger(count) || count < 0) {
        recordTelemetryHealth("lateMutations");
        return;
      }
      state.descendants += count;
    },
    complete(value, reason) {
      if (state.ended) {
        recordTelemetryHealth("lateMutations");
        return;
      }
      status = value;
      stopReason = reason;
    },
    setUserId(value) {
      handle.setAttributes({ [ATTR.agentUserId]: value });
    },
    setCost(value, currency) {
      handle.setAttributes({
        [ATTR.agentRunCostTotal]: value,
        [ATTR.agentCostCurrency]: currency,
      });
    },
    setOutputSummary(value) {
      handle.setAttributes({
        [ATTR.agentOutputSummary]: summarize(value) ?? "",
      });
    },
    end(result = {}) {
      if (state.ended) {
        recordTelemetryHealth("lateMutations");
        return;
      }
      state.ended = true;
      untrack();
      for (const child of [...state.children]) child.end({ interrupted: true });
      const finalStatus =
        result.error === undefined
          ? (result.status ?? status ?? "partial")
          : "failed";
      const reason =
        result.stopReason ??
        (result.error === undefined ? stopReason : "error");
      handle.setAttributes({
        [ATTR.agentRunExpectedChildSpans]: state.descendants,
        [ATTR.agentRunStatus]: finalStatus,
        ...optional(ATTR.agentRunStopReason, reason),
      });
      handle.span.setStatus({
        code:
          finalStatus === "success" ? SpanStatusCode.OK : SpanStatusCode.ERROR,
      });
      handle.end(result);
    },
    startLlmCall: (value) => startLlmCall({ ...value, parent: bound }),
    startToolCall: (value) => startToolCall({ ...value, parent: bound }),
    startRetrieval: (value) => startRetrieval({ ...value, parent: bound }),
    startSubAgent: (value) => startSubAgent({ ...value, parent: bound }),
    withLlmCall: (value, operation) =>
      withLlmCall({ ...value, parent: bound }, operation),
    withToolCall: (value, operation) =>
      withToolCall({ ...value, parent: bound }, operation),
    withRetrieval: (value, operation) =>
      withRetrieval({ ...value, parent: bound }, operation),
    withSubAgent: (value, operation) =>
      withSubAgent({ ...value, parent: bound }, operation),
  };
  return run;
}
export async function withAgentRun<T>(
  options: AgentRunOptions<T>,
  operation: (run: AgentRunSpanHandle) => Promise<T>,
): Promise<T> {
  const run = startAgentRun(options as AgentRunOptions);
  return context.with(run.context.otel, async () => {
    try {
      const result = await operation(run);
      run.end({
        outputContent: safely(() => options.extractOutputContent?.(result)),
      });
      return result;
    } catch (error) {
      run.end({ error });
      throw error;
    }
  });
}
export function startLlmCall(options: LlmCallOptions): LlmSpanHandle {
  return makeHandle(
    options.name ?? "chat",
    {
      ...commonAttributes("llm.call", options),
      [ATTR.genAiProviderName]: options.provider,
      [ATTR.genAiRequestModel]: options.requestModel,
      ...optional(ATTR.genAiRequestTemperature, options.temperature),
      ...optional(ATTR.genAiRequestTopP, options.topP),
      ...optional(ATTR.genAiRequestMaxTokens, options.maxTokens),
      ...optional(ATTR.agentPromptId, options.promptId),
      ...optional(ATTR.agentPromptVersion, options.promptVersion),
      ...llmTelemetryAttributes(pickTelemetry(options)),
    },
    options,
    "model",
    "llm",
  );
}
export function startToolCall(options: ToolCallOptions): SpanHandle {
  return makeHandle(
    options.name,
    {
      ...commonAttributes("tool.call", options),
      [ATTR.agentToolName]: options.name,
      ...optional(ATTR.agentToolType, options.type),
      ...optional(ATTR.agentToolCallId, options.callId),
      ...optional(ATTR.agentToolRetryCount, options.retryCount),
      ...optional(ATTR.agentToolArgsSummary, summarize(options.argsSummary)),
    },
    options,
    "tool",
    "tool",
  );
}
export function startRetrieval(options: RetrievalOptions): SpanHandle {
  return makeHandle(
    options.name ?? "retrieval",
    {
      ...commonAttributes("retrieval", options),
      ...optional(ATTR.agentRetrievalSource, options.source),
      ...optional(ATTR.agentRetrievalQuerySummary, summarize(options.query)),
      ...optional(ATTR.agentRetrievalTopK, options.topK),
      ...optional(ATTR.agentRetrievalResultCount, options.resultCount),
      ...optional(ATTR.agentRetrievalDocIds, options.documentIds?.slice(0, 20)),
      ...optional(ATTR.agentRetrievalScores, options.scores?.slice(0, 20)),
    },
    options,
    "other",
    "retrieval",
  );
}
export function startSubAgent(options: SubAgentOptions): SpanHandle {
  return makeHandle(
    options.name,
    {
      ...commonAttributes("sub_agent", options),
      [ATTR.agentSubAgentName]: options.name,
      ...optional(ATTR.agentSubAgentRole, options.role),
    },
    options,
    "other",
    "sub_agent",
  );
}
async function withHandle<T>(
  handle: SpanHandle,
  options: ContentSpanOptions<T>,
  operation: () => Promise<T>,
  telemetry?: (result: T) => void,
): Promise<T> {
  return context.with(handle.context.otel, async () => {
    try {
      const result = await operation();
      safely(() => telemetry?.(result));
      handle.end({
        outputContent: safely(() => options.extractOutputContent?.(result)),
      });
      return result;
    } catch (error) {
      handle.end({ error });
      throw error;
    }
  });
}
export async function withLlmCall<T>(
  options: LlmCallOptions<T>,
  operation: () => Promise<T>,
): Promise<T> {
  const handle = startLlmCall(options as LlmCallOptions);
  return withHandle(handle, options, operation, (result) =>
    handle.setTelemetry(options.extractTelemetry?.(result) ?? {}),
  );
}
export async function withToolCall<T>(
  options: ToolCallOptions<T>,
  operation: () => Promise<T>,
): Promise<T> {
  return withHandle(
    startToolCall(options as ToolCallOptions),
    options,
    operation,
  );
}
export async function withRetrieval<T>(
  options: RetrievalOptions<T>,
  operation: () => Promise<T>,
): Promise<T> {
  return withHandle(
    startRetrieval(options as RetrievalOptions),
    options,
    operation,
  );
}
export async function withSubAgent<T>(
  options: SubAgentOptions<T>,
  operation: () => Promise<T>,
): Promise<T> {
  return withHandle(
    startSubAgent(options as SubAgentOptions),
    options,
    operation,
  );
}
export function traceTool<TArgs extends unknown[], TResult>(
  name: string,
  operation: (...args: TArgs) => TResult | Promise<TResult>,
  options: TraceToolOptions<TArgs, TResult> = {},
): (...args: TArgs) => Promise<TResult> {
  return (...args) =>
    withToolCall(
      {
        ...options,
        name,
        inputContent: safely(() => options.inputContent?.(args)),
      },
      async () => operation(...args),
    );
}
export function currentTraceId(parent?: TelemetryContext): string | undefined {
  return trace.getSpan(parentContext(parent))?.spanContext().traceId;
}
export function currentSpanId(parent?: TelemetryContext): string | undefined {
  return trace.getSpan(parentContext(parent))?.spanContext().spanId;
}
function captureOptional(
  kind: string,
  value: unknown,
  parent: Context,
): Promise<string | undefined> {
  return value === undefined
    ? Promise.resolve(undefined)
    : captureContent(kind, value, parent);
}
function optional(
  key: string,
  value: string | number | boolean | string[] | number[] | undefined,
): Attributes {
  return value === undefined
    ? {}
    : { [key]: Array.isArray(value) ? value : value };
}

function pickTelemetry(options: LlmCallTelemetry): LlmCallTelemetry {
  return {
    ...optionalValue("extensions", options.extensions),
    ...optionalValue("outputSummary", options.outputSummary),
    ...optionalValue("inputTokens", options.inputTokens),
    ...optionalValue("outputTokens", options.outputTokens),
    ...optionalValue("responseModel", options.responseModel),
    ...optionalValue("finishReasons", options.finishReasons),
    ...optionalValue("cachedTokens", options.cachedTokens),
    ...optionalValue("reasoningTokens", options.reasoningTokens),
    ...optionalValue("ttftMs", options.ttftMs),
    ...optionalValue("streaming", options.streaming),
    ...optionalValue("retryCount", options.retryCount),
    ...optionalValue("costMicros", options.costMicros),
  };
}

function llmTelemetryAttributes(telemetry: LlmCallTelemetry): Attributes {
  return {
    ...extensionAttributes(telemetry.extensions),
    ...optional(
      ATTR.agentOutputSummary,
      telemetry.outputSummary === undefined
        ? undefined
        : summarize(telemetry.outputSummary),
    ),
    ...optional(ATTR.genAiUsageInputTokens, telemetry.inputTokens),
    ...optional(ATTR.genAiUsageOutputTokens, telemetry.outputTokens),
    ...optional(ATTR.genAiResponseModel, telemetry.responseModel),
    ...optional(ATTR.genAiResponseFinishReasons, telemetry.finishReasons),
    ...optional(ATTR.agentLlmTokensCached, telemetry.cachedTokens),
    ...optional(ATTR.agentLlmTokensReasoning, telemetry.reasoningTokens),
    ...optional(ATTR.agentLlmTtftMs, telemetry.ttftMs),
    ...optional(ATTR.agentLlmStreaming, telemetry.streaming),
    ...optional(ATTR.agentLlmRetryCount, telemetry.retryCount),
    ...optional(ATTR.agentLlmCost, telemetry.costMicros),
  };
}

function optionalValue<K extends keyof LlmCallTelemetry>(
  key: K,
  value: LlmCallTelemetry[K],
): Partial<Pick<LlmCallTelemetry, K>> {
  return value === undefined
    ? {}
    : ({ [key]: value } as Pick<LlmCallTelemetry, K>);
}

export function redactForSummary(value: string): string | undefined {
  return summarize(value) ?? redact(value);
}

export type { ContentRecorded };
