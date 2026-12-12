import {
  context,
  SpanKind,
  SpanStatusCode,
  trace,
  type Attributes,
  type Context,
  type Span,
} from "@opentelemetry/api";

import { commonAttributes, recordError } from "./attributes.js";
import { captureContent } from "./content.js";
import { ATTR } from "./generated.js";
import { getAgentTracer } from "./runtime.js";

type AnyFunction = (...args: unknown[]) => unknown;
type AnyRecord = Record<string, unknown>;

interface ResourceLike {
  create?: AnyFunction;
}

interface ClientLike {
  baseURL?: unknown;
  chat?: {
    completions?: ResourceLike;
  };
  responses?: ResourceLike;
}

export interface WrapOpenAIOptions {
  /**
   * Provider written to gen_ai.provider.name. Defaults to "openai", or
   * "deepseek" when the client's baseURL contains "deepseek".
   */
  provider?: string;
  name?: string;
  /**
   * Upload request messages and the completed response as content when
   * Runprism content capture is enabled.
   */
  captureContent?: boolean;
  inputContent?: (request: AnyRecord) => unknown;
  outputContent?: (response: unknown, streamed: StreamedOutput) => unknown;
}

export interface StreamedOutput {
  text: string;
  chunks: unknown[];
}

interface Telemetry {
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  reasoningTokens?: number;
  responseModel?: string;
  finishReasons?: string[];
  streaming?: boolean;
}

interface StreamState {
  text: string;
  chunks: unknown[];
  telemetry: Telemetry;
}

/**
 * Wrap an OpenAI-compatible client without replacing its returned promises.
 * Both chat.completions.create and responses.create are instrumented.
 */
export function wrapOpenAI<T extends object>(
  client: T,
  options: WrapOpenAIOptions = {},
): T {
  if (client === null || typeof client !== "object") {
    throw new TypeError("wrapOpenAI expects an object client");
  }
  const target = client as unknown as ClientLike;
  const provider =
    options.provider ?? inferProvider(target.baseURL) ?? "openai";

  return new Proxy(client, {
    get(object, property, receiver) {
      if (property === "chat" && isObject(target.chat)) {
        return wrapChat(target.chat, provider, options);
      }
      if (property === "responses" && isObject(target.responses)) {
        return wrapResource(
          target.responses,
          "openai.responses",
          provider,
          options,
        );
      }
      return forward(object, property, receiver);
    },
  });
}

function wrapChat(
  chat: NonNullable<ClientLike["chat"]>,
  provider: string,
  options: WrapOpenAIOptions,
): NonNullable<ClientLike["chat"]> {
  return new Proxy(chat, {
    get(object, property, receiver) {
      if (property === "completions" && isObject(chat.completions)) {
        return wrapResource(
          chat.completions,
          "openai.chat.completions",
          provider,
          options,
        );
      }
      return forward(object, property, receiver);
    },
  });
}

function wrapResource(
  resource: ResourceLike,
  defaultName: string,
  provider: string,
  options: WrapOpenAIOptions,
): ResourceLike {
  return new Proxy(resource, {
    get(object, property, receiver) {
      if (property === "create" && typeof resource.create === "function") {
        return (...args: unknown[]) =>
          instrumentCreate(
            resource.create as AnyFunction,
            resource,
            args,
            options.name ?? defaultName,
            provider,
            options,
          );
      }
      return forward(object, property, receiver);
    },
  });
}

function instrumentCreate(
  create: AnyFunction,
  receiver: object,
  args: unknown[],
  name: string,
  provider: string,
  options: WrapOpenAIOptions,
): unknown {
  const request = isObject(args[0]) ? args[0] : {};
  const requestModel = stringValue(request.model) ?? "unknown";
  const streaming = request.stream === true;
  const span = getAgentTracer().startSpan(name, {
    kind: SpanKind.INTERNAL,
    attributes: {
      ...commonAttributes("llm.call"),
      [ATTR.genAiProviderName]: provider,
      [ATTR.genAiRequestModel]: requestModel,
      ...optional(ATTR.genAiRequestTemperature, numberValue(request.temperature)),
      ...optional(ATTR.genAiRequestTopP, numberValue(request.top_p)),
      ...optional(ATTR.genAiRequestMaxTokens, numberValue(request.max_tokens)),
      ...(streaming ? { [ATTR.agentLlmStreaming]: true } : {}),
    },
  });
  const spanContext = trace.setSpan(context.active(), span);
  const inputContent =
    options.captureContent === true
      ? captureContent(
          "llm_input",
          options.inputContent?.(request) ??
            request.messages ??
            request.input ??
            request,
        )
      : Promise.resolve(undefined);

  let result: unknown;
  try {
    result = context.with(spanContext, () =>
      Reflect.apply(create, receiver, args),
    );
  } catch (error) {
    finishError(span, inputContent, error);
    throw error;
  }

  if (isPromiseLike(result)) {
    let tracedStream: AsyncIterable<unknown> | undefined;
    Promise.resolve(result).then(
      (resolved) => {
        if (isAsyncIterable(resolved)) {
          tracedStream = traceStream(
            resolved,
            span,
            spanContext,
            inputContent,
            {
              text: "",
              chunks: [],
              telemetry: {
                ...readTelemetry(undefined),
                streaming: true,
              },
            },
            options,
          );
          return;
        }
        return finishSuccess(span, inputContent, resolved, options);
      },
      (error: unknown) => finishError(span, inputContent, error),
    );
    return instrumentPromise(result, (value) => {
      return tracedStream ?? value;
    });
  }

  if (isAsyncIterable(result)) {
    return traceStream(
      result,
      span,
      spanContext,
      inputContent,
      {
        text: "",
        chunks: [],
        telemetry: { ...readTelemetry(undefined), streaming: true },
      },
      options,
    );
  }
  void finishSuccess(span, inputContent, result, options);
  return result;
}

function instrumentPromise<T>(
  promise: PromiseLike<T>,
  transform: (value: unknown) => unknown,
): Promise<T> {
  return new Proxy(promise as Promise<T>, {
    get(target, property) {
      if (property === "then") {
        return (
          onFulfilled?: ((value: unknown) => unknown) | null,
          onRejected?: ((reason: unknown) => unknown) | null,
        ) =>
          Reflect.apply(target.then, target, [
            (value: T) =>
              onFulfilled === undefined || onFulfilled === null
                ? transform(value)
                : onFulfilled(transform(value)),
            onRejected,
          ]);
      }
      if (property === "catch") {
        return (onRejected?: ((reason: unknown) => unknown) | null) =>
          ProxyPromiseCatch(promise, transform, onRejected);
      }
      if (property === "finally") {
        return (onFinally?: (() => void) | null) =>
          Reflect.apply(target.finally, target, [
            () => {
              onFinally?.();
            },
          ]).then(transform);
      }
      if (
        (property === "withResponse" || property === "with_streaming_response") &&
        typeof target === "object"
      ) {
        const method = (target as unknown as Record<PropertyKey, unknown>)[
          property
        ];
        if (typeof method === "function") {
          return (...args: unknown[]) => {
            const responsePromise = Reflect.apply(method, target, args) as
              | PromiseLike<{ data?: unknown }>
              | undefined;
            return responsePromise === undefined
              ? undefined
              : instrumentPromise(responsePromise, (response) => {
                  if (
                    response !== null &&
                    typeof response === "object" &&
                    "data" in response
                  ) {
                    return { ...response, data: transform(response.data) };
                  }
                  return response;
                });
          };
        }
      }
      return forward(target, property, target);
    },
  });
}

function ProxyPromiseCatch<T>(
  promise: PromiseLike<T>,
  transform: (value: unknown) => unknown,
  onRejected?: ((reason: unknown) => unknown) | null,
): Promise<unknown> {
  return Promise.resolve(promise).then(transform).catch(onRejected);
}

function traceStream(
  stream: AsyncIterable<unknown>,
  span: Span,
  spanContext: Context,
  inputContent: Promise<string | undefined>,
  state: StreamState,
  options: WrapOpenAIOptions,
): AsyncIterable<unknown> {
  const iterator = stream[Symbol.asyncIterator]();
  let finished = false;

  const finish = async (
    error?: unknown,
    output?: StreamedOutput,
  ): Promise<void> => {
    if (finished) {
      return;
    }
    finished = true;
    if (error !== undefined) {
      await finishError(span, inputContent, error);
      return;
    }
    await finishSuccess(span, inputContent, output, options, state.telemetry);
  };

  const wrapped: AsyncIterableIterator<unknown> = {
    [Symbol.asyncIterator]() {
      return wrapped;
    },
    async next() {
      try {
        const chunk = await context.with(spanContext, () => iterator.next());
        if (chunk.done) {
          await finish(undefined, {
            text: state.text,
            chunks: state.chunks,
          });
          return chunk;
        }
        state.chunks.push(chunk.value);
        mergeTelemetry(state.telemetry, readTelemetry(chunk.value));
        state.text += readOutputText(chunk.value);
        return chunk;
      } catch (error) {
        await finish(error);
        throw error;
      }
    },
    async return() {
      await finish(undefined, { text: state.text, chunks: state.chunks });
      return iterator.return?.() ?? { done: true, value: undefined };
    },
    async throw(error?: unknown) {
      await finish(error ?? new Error("OpenAI stream was aborted"));
      if (iterator.throw !== undefined) {
        return iterator.throw(error);
      }
      throw error;
    },
  };
  return wrapped;
}

async function finishSuccess(
  span: Span,
  inputContent: Promise<string | undefined>,
  response: unknown,
  options: WrapOpenAIOptions,
  streamTelemetry?: Telemetry,
): Promise<void> {
  const telemetry = streamTelemetry ?? readTelemetry(response);
  writeTelemetry(span, telemetry);
  const outputContent =
    options.captureContent === true
      ? captureContent(
          "llm_output",
          options.outputContent?.(response, {
            text: streamTelemetry?.outputTokens === undefined
              ? readOutputText(response)
              : "",
            chunks:
              isObject(response) && Array.isArray(response.chunks)
                ? response.chunks
                : [],
          }) ?? response,
        )
      : Promise.resolve(undefined);
  await attachContent(span, inputContent, outputContent);
  span.setStatus({ code: SpanStatusCode.OK });
  span.end();
}

async function finishError(
  span: Span,
  inputContent: Promise<string | undefined>,
  error: unknown,
): Promise<void> {
  await attachContent(span, inputContent);
  span.setStatus({ code: SpanStatusCode.ERROR });
  recordError(span, error, "model");
  span.end();
}

async function attachContent(
  span: Span,
  inputContent: Promise<string | undefined>,
  outputContent: Promise<string | undefined> = Promise.resolve(undefined),
): Promise<void> {
  const [inputRef, outputRef] = await Promise.all([
    inputContent,
    outputContent,
  ]);
  if (inputRef === undefined && outputRef === undefined) {
    return;
  }
  span.setAttributes({
    [ATTR.agentContentRecorded]: "full",
    ...(inputRef === undefined ? {} : { [ATTR.agentInputRef]: inputRef }),
    ...(outputRef === undefined ? {} : { [ATTR.agentOutputRef]: outputRef }),
  });
}

function readTelemetry(value: unknown): Telemetry {
  const response = isObject(value) ? value : {};
  const usage = isObject(response.usage) ? response.usage : {};
  const promptDetails = isObject(usage.prompt_tokens_details)
    ? usage.prompt_tokens_details
    : {};
  const completionDetails = isObject(usage.completion_tokens_details)
    ? usage.completion_tokens_details
    : {};
  const inputDetails = isObject(usage.input_tokens_details)
    ? usage.input_tokens_details
    : {};
  const outputDetails = isObject(usage.output_tokens_details)
    ? usage.output_tokens_details
    : {};
  const choices = Array.isArray(response.choices) ? response.choices : [];
  const finishReasons = choices
    .map((choice) =>
      isObject(choice) ? stringValue(choice.finish_reason) : undefined,
    )
    .filter((reason): reason is string => reason !== undefined);

  return compactTelemetry({
    inputTokens:
      numberValue(usage.prompt_tokens) ?? numberValue(usage.input_tokens),
    outputTokens:
      numberValue(usage.completion_tokens) ?? numberValue(usage.output_tokens),
    cachedTokens:
      numberValue(promptDetails.cached_tokens) ??
      numberValue(inputDetails.cached_tokens) ??
      numberValue(usage.prompt_cache_hit_tokens),
    reasoningTokens:
      numberValue(completionDetails.reasoning_tokens) ??
      numberValue(outputDetails.reasoning_tokens),
    responseModel: stringValue(response.model),
    finishReasons: finishReasons.length === 0 ? undefined : finishReasons,
  });
}

function mergeTelemetry(target: Telemetry, next: Telemetry): void {
  for (const key of [
    "inputTokens",
    "outputTokens",
    "cachedTokens",
    "reasoningTokens",
    "responseModel",
    "finishReasons",
    "streaming",
  ] as const) {
    if (next[key] !== undefined) {
      target[key] = next[key] as never;
    }
  }
}

function writeTelemetry(span: Span, telemetry: Telemetry): void {
  span.setAttributes({
    ...optional(ATTR.genAiUsageInputTokens, telemetry.inputTokens),
    ...optional(ATTR.genAiUsageOutputTokens, telemetry.outputTokens),
    ...optional(ATTR.agentLlmTokensCached, telemetry.cachedTokens),
    ...optional(ATTR.agentLlmTokensReasoning, telemetry.reasoningTokens),
    ...optional(ATTR.genAiResponseModel, telemetry.responseModel),
    ...optional(
      ATTR.genAiResponseFinishReasons,
      telemetry.finishReasons,
    ),
    ...optional(ATTR.agentLlmStreaming, telemetry.streaming),
  });
}

function readOutputText(value: unknown): string {
  if (!isObject(value)) {
    return "";
  }
  if (typeof value.output_text === "string") {
    return value.output_text;
  }
  if (Array.isArray(value.choices)) {
    return value.choices
      .map((choice) => {
        if (!isObject(choice)) {
          return "";
        }
        if (typeof choice.text === "string") {
          return choice.text;
        }
        const message = isObject(choice.message) ? choice.message : undefined;
        if (typeof message?.content === "string") {
          return message.content;
        }
        const delta = isObject(choice.delta) ? choice.delta : undefined;
        return typeof delta?.content === "string" ? delta.content : "";
      })
      .join("");
  }
  const delta = isObject(value.delta) ? value.delta : undefined;
  return typeof delta?.text === "string" ? delta.text : "";
}

function compactTelemetry(telemetry: Telemetry): Telemetry {
  return Object.fromEntries(
    Object.entries(telemetry).filter(([, value]) => value !== undefined),
  ) as Telemetry;
}

function forward(
  object: object,
  property: PropertyKey,
  receiver: unknown,
): unknown {
  const value = Reflect.get(object, property, receiver);
  return typeof value === "function" ? value.bind(object) : value;
}

function inferProvider(baseURL: unknown): string | undefined {
  return typeof baseURL === "string" && /deepseek/i.test(baseURL)
    ? "deepseek"
    : undefined;
}

function isObject(value: unknown): value is AnyRecord {
  return value !== null && typeof value === "object";
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return isObject(value) && typeof value.then === "function";
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    Symbol.asyncIterator in value
  );
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function optional(key: string, value: unknown): Attributes {
  return value === undefined ? {} : { [key]: value };
}
