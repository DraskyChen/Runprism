import {
  normalizeSpanType,
  type ContentRecorded,
  type SpanType,
} from "@runprism/contracts";

export interface NormalizedExternalSpan {
  attributes: Record<string, unknown>;
  spanType: SpanType;
  contentRecorded: ContentRecorded;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  reasoningTokens?: number;
}

/**
 * Normalize well-known OpenInference and OTel GenAI attributes without
 * discarding the original exporter attributes.
 */
export function normalizeExternalSpanAttributes(
  input: Record<string, unknown>,
): NormalizedExternalSpan {
  const attributes = { ...input };
  const externalKind =
    stringAttribute(attributes, "openinference.span.kind")?.toUpperCase();
  const operation = stringAttribute(attributes, "gen_ai.operation.name");
  const inferredType =
    externalKind === "LLM"
      ? "llm.call"
      : externalKind === "TOOL"
        ? "tool.call"
        : externalKind === "AGENT"
          ? "agent.run"
          : externalKind === "CHAIN"
            ? "agent.step"
            : externalKind === "RETRIEVER"
              ? "retrieval"
              : operation === "chat" ||
                  operation === "text_completion" ||
                  operation === "embeddings"
                ? "llm.call"
                : operation === "execute_tool"
                  ? "tool.call"
                  : operation === "create_agent" ||
                      operation === "invoke_agent"
                    ? "agent.run"
                    : operation === "retrieval"
                      ? "retrieval"
                      : "custom";
  const declaredType = stringAttribute(attributes, "agent.span.type");
  const spanType = normalizeSpanType(declaredType ?? inferredType);
  if (declaredType === undefined && inferredType !== "custom") {
    attributes["agent.span.type"] = inferredType;
  }

  setFirst(
    attributes,
    "gen_ai.request.model",
    attribute(attributes, "llm.model_name"),
    attribute(attributes, "gen_ai.response.model"),
  );
  setFirst(
    attributes,
    "gen_ai.provider.name",
    attribute(attributes, "llm.system"),
    attribute(attributes, "llm.provider"),
  );
  setFirst(
    attributes,
    "agent.tool.name",
    attribute(attributes, "tool.name"),
    attribute(attributes, "gen_ai.tool.name"),
  );
  setFirst(
    attributes,
    "agent.tool.call_id",
    attribute(attributes, "tool.id"),
    attribute(attributes, "gen_ai.tool.call.id"),
  );
  setFirst(
    attributes,
    "agent.retrieval.query.summary",
    summaryValue(attribute(attributes, "retrieval.query")),
    summaryValue(attribute(attributes, "input.value")),
  );

  const inputValue = firstValue(
    attribute(attributes, "input.value"),
    attribute(attributes, "gen_ai.input.messages"),
    attribute(attributes, "llm.input_messages"),
  );
  const outputValue = firstValue(
    attribute(attributes, "output.value"),
    attribute(attributes, "gen_ai.output.messages"),
    attribute(attributes, "llm.output_messages"),
  );
  setFirst(
    attributes,
    "agent.input.summary",
    summaryValue(inputValue),
  );
  setFirst(
    attributes,
    "agent.output.summary",
    summaryValue(outputValue),
  );

  const declaredContent = stringAttribute(attributes, "agent.content.recorded");
  const contentRecorded: ContentRecorded =
    declaredContent === "full" || inputValue !== undefined || outputValue !== undefined
      ? "full"
      : "metadata_only";
  attributes["agent.content.recorded"] = contentRecorded;

  return {
    attributes,
    spanType,
    contentRecorded,
    ...optional(
      "inputTokens",
      firstNumber(
        attribute(attributes, "gen_ai.usage.input_tokens"),
        attribute(attributes, "llm.token_count.prompt"),
        attribute(attributes, "llm.token_count.input"),
      ),
    ),
    ...optional(
      "outputTokens",
      firstNumber(
        attribute(attributes, "gen_ai.usage.output_tokens"),
        attribute(attributes, "llm.token_count.completion"),
        attribute(attributes, "llm.token_count.output"),
      ),
    ),
    ...optional(
      "cachedInputTokens",
      firstNumber(
        attribute(attributes, "agent.llm.tokens.cached"),
        attribute(attributes, "gen_ai.usage.cached_input_tokens"),
        attribute(attributes, "llm.token_count.prompt_details.cache_read"),
      ),
    ),
    ...optional(
      "reasoningTokens",
      firstNumber(
        attribute(attributes, "agent.llm.tokens.reasoning"),
        attribute(attributes, "gen_ai.usage.reasoning_tokens"),
        attribute(attributes, "llm.token_count.completion_details.reasoning"),
      ),
    ),
  };
}

function attribute(
  attributes: Record<string, unknown>,
  key: string,
): unknown {
  return attributes[key];
}

function setFirst(
  attributes: Record<string, unknown>,
  canonicalKey: string,
  ...candidates: unknown[]
): void {
  if (attributes[canonicalKey] !== undefined) {
    return;
  }
  const value = firstValue(...candidates);
  if (value !== undefined) {
    attributes[canonicalKey] = value;
  }
}

function firstValue(...values: unknown[]): unknown {
  return values.find(
    (value) =>
      value !== undefined &&
      value !== null &&
      (typeof value !== "string" || value !== ""),
  );
}

function firstNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === "string" && value.trim() !== "") {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return undefined;
}

function stringAttribute(
  attributes: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = attributes[key];
  return typeof value === "string" && value !== "" ? value : undefined;
}

function summaryValue(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const serialized =
    typeof value === "string" ? value : JSON.stringify(value);
  return serialized.slice(0, 256);
}

function optional<K extends string, V>(
  key: K,
  value: V | undefined,
): Record<K, V> | Record<string, never> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}
