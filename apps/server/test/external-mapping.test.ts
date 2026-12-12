import { describe, expect, it } from "vitest";

import { normalizeExternalSpanAttributes } from "../src/infrastructure/otlp/external.js";

describe("external telemetry normalization", () => {
  it("maps OpenInference LLM attributes without discarding originals", () => {
    const normalized = normalizeExternalSpanAttributes({
      "openinference.span.kind": "LLM",
      "llm.model_name": "deepseek-flash",
      "llm.system": "deepseek",
      "llm.token_count.prompt": 120,
      "llm.token_count.completion": 30,
      "llm.token_count.prompt_details.cache_read": 40,
      "input.value": "What is my order status?",
      "output.value": "Your order shipped.",
      "openinference.custom": "preserved",
    });

    expect(normalized.spanType).toBe("llm.call");
    expect(normalized.attributes["agent.span.type"]).toBe("llm.call");
    expect(normalized.attributes["gen_ai.request.model"]).toBe(
      "deepseek-flash",
    );
    expect(normalized.attributes["gen_ai.provider.name"]).toBe("deepseek");
    expect(normalized.attributes["agent.input.summary"]).toContain(
      "order status",
    );
    expect(normalized.attributes["agent.output.summary"]).toContain(
      "shipped",
    );
    expect(normalized.attributes["openinference.custom"]).toBe("preserved");
    expect(normalized.contentRecorded).toBe("full");
    expect(normalized.inputTokens).toBe(120);
    expect(normalized.outputTokens).toBe(30);
    expect(normalized.cachedInputTokens).toBe(40);
  });

  it("maps OTel GenAI operations and tool identity", () => {
    const normalized = normalizeExternalSpanAttributes({
      "gen_ai.operation.name": "execute_tool",
      "gen_ai.tool.name": "query_order",
      "gen_ai.tool.call.id": "call-1",
      "gen_ai.usage.input_tokens": "7",
      "gen_ai.usage.output_tokens": "2",
    });

    expect(normalized.spanType).toBe("tool.call");
    expect(normalized.attributes["agent.tool.name"]).toBe("query_order");
    expect(normalized.attributes["agent.tool.call_id"]).toBe("call-1");
    expect(normalized.inputTokens).toBe(7);
    expect(normalized.outputTokens).toBe(2);
  });

  it("keeps Runprism-native span attributes authoritative", () => {
    const normalized = normalizeExternalSpanAttributes({
      "agent.span.type": "retrieval",
      "openinference.span.kind": "LLM",
      "agent.content.recorded": "metadata_only",
      "input.value": "query",
    });

    expect(normalized.spanType).toBe("retrieval");
    expect(normalized.contentRecorded).toBe("full");
  });
});
