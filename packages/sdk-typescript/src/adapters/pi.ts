// Structural integration: Pi and application frameworks are not runtime dependencies.
import {
  startAgentRun,
  reportFeedback,
  type AgentRunOptions,
  type AgentRunEndOptions,
  type LlmSpanHandle,
  type SpanHandle,
  type LlmCallTelemetry,
} from "runprism-otel-sdk";
export interface PiUsage {
  input?: number;
  output?: number;
  cacheRead?: number;
  reasoningOutputTokens?: number;
}
export interface PiTerminalTelemetry {
  usage?: PiUsage;
  model?: string;
  stopReason?: string;
  durationMs?: number;
  timeToFirstTokenMs?: number;
}
export function piTelemetry(value: PiTerminalTelemetry): LlmCallTelemetry {
  return {
    inputTokens: metric(value.usage?.input),
    outputTokens: metric(value.usage?.output),
    cachedTokens: metric(value.usage?.cacheRead),
    reasoningTokens: metric(value.usage?.reasoningOutputTokens),
    responseModel: value.model,
    finishReasons:
      value.stopReason === undefined ? undefined : [value.stopReason],
    ttftMs: metric(value.timeToFirstTokenMs),
    extensions:
      value.durationMs === undefined
        ? undefined
        : { "agent.x.inkapp.server_duration_ms": value.durationMs },
  };
}
export function createPiTelemetryAdapter(options: AgentRunOptions) {
  const run = startAgentRun(options);
  let ended = false;
  const requests = new Map<string, LlmSpanHandle>();
  const tools = new Map<string, SpanHandle>();
  return {
    run,
    startModelRequest(input: {
      requestId: string;
      provider: string;
      requestModel: string;
      inputContent?: unknown;
      retryCount?: number;
    }) {
      if (ended || requests.has(input.requestId)) return;
      requests.set(
        input.requestId,
        run.startLlmCall({
          ...input,
          streaming: true,
          extensions: { "agent.x.inkapp.request_id": input.requestId },
        }),
      );
    },
    completeModelRequest(
      requestId: string,
      telemetry: PiTerminalTelemetry,
      result: { outputContent?: unknown; error?: unknown } = {},
    ) {
      const span = requests.get(requestId);
      if (span === undefined) return;
      span.setTelemetry(piTelemetry(telemetry));
      span.end(result);
      requests.delete(requestId);
    },
    beforeToolCall(input: {
      callId: string;
      name: string;
      parentRequestId?: string;
      inputContent?: unknown;
    }) {
      if (ended || tools.has(input.callId)) return;
      tools.set(
        input.callId,
        run.startToolCall({
          ...input,
          extensions:
            input.parentRequestId === undefined
              ? undefined
              : { "agent.x.inkapp.parent_request_id": input.parentRequestId },
        }),
      );
    },
    afterToolCall(
      callId: string,
      result: { outputContent?: unknown; error?: unknown } = {},
    ) {
      tools.get(callId)?.end(result);
      tools.delete(callId);
    },
    end(result: AgentRunEndOptions = {}) {
      if (ended) return;
      ended = true;
      run.end(result);
      requests.clear();
      tools.clear();
    },
    reportFeedback(
      input: Omit<Parameters<typeof reportFeedback>[0], "traceId">,
    ) {
      return reportFeedback({ ...input, traceId: run.traceId });
    },
  };
}
function metric(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}
