import { captureDecision, withCaptureDecision } from "./content.js";
import {
  context,
  createTraceState,
  ROOT_CONTEXT,
  trace,
  TraceFlags,
  type Context,
} from "@opentelemetry/api";

/** Created by the SDK. Carries no credentials and must not be structured-cloned. */
export interface TelemetryContext {
  readonly otel: Context;
}
export interface SerializedTelemetryContext {
  traceparent: string;
  tracestate?: string;
  captureEnabled?: boolean;
}
export function serializeTelemetryContext(
  parent: TelemetryContext,
): SerializedTelemetryContext | undefined {
  const span = trace.getSpanContext(parent.otel);
  if (span === undefined) return undefined;
  return {
    captureEnabled: captureDecision(parent.otel),
    traceparent: `00-${span.traceId}-${span.spanId}-${span.traceFlags.toString(16).padStart(2, "0")}`,
    ...(span.traceState === undefined
      ? {}
      : { tracestate: span.traceState.serialize() }),
  };
}
export function deserializeTelemetryContext(
  value: SerializedTelemetryContext,
): TelemetryContext {
  const match = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/.exec(
    value.traceparent,
  );
  if (!match || /^0+$/.test(match[1]!) || /^0+$/.test(match[2]!))
    throw new TypeError("Invalid traceparent");
  return {
    otel: withCaptureDecision(
      trace.setSpanContext(ROOT_CONTEXT, {
        traceId: match[1]!,
        spanId: match[2]!,
        traceFlags: parseInt(match[3]!, 16) & TraceFlags.SAMPLED,
        isRemote: true,
        ...(value.tracestate === undefined
          ? {}
          : { traceState: createTraceState(value.tracestate) }),
      }),
      value.captureEnabled === true,
    ),
  };
}
export function parentContext(
  parent?: TelemetryContext,
  root = false,
): Context {
  return parent?.otel ?? (root ? ROOT_CONTEXT : context.active());
}
