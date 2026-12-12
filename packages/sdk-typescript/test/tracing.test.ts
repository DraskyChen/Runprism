import { createHash } from "node:crypto";

import {
  ATTR,
  SDK_VERSION,
  configureTracing,
  redact,
  runDataset,
  shutdownTracing,
  traceTool,
  withAgentRun,
  withLlmCall,
  withToolCall,
  wrapOpenAI,
} from "../src/index.js";
import { SpanStatusCode } from "@opentelemetry/api";
import { InMemorySpanExporter } from "@opentelemetry/sdk-trace";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const exporter = new InMemorySpanExporter();

beforeAll(async () => {
  await configureTracing({
    serviceName: "test-agent",
    serviceVersion: "1.2.3",
    appName: "runprism-tests",
    environment: "test",
    endpoint: "http://127.0.0.1:4318/v1/traces",
    spanExporter: exporter,
    simpleExporter: true,
    autoDetectResources: false,
  });
});

afterAll(async () => {
  await shutdownTracing();
});

describe("Runprism TypeScript SDK", () => {
  it("exposes the packaged SDK version", () => {
    expect(SDK_VERSION).toBe("0.2.0");
  });

  it("creates one trace for the run, LLM call, and failed tool call", async () => {
    exporter.reset();

    await withAgentRun(
      {
        sessionId: "session-1",
        taskType: "refund",
        evalCaseId: "refund-case-001",
        inputSummary: "user=alice@example.com phone=13800138000",
      },
      async (run) => {
        await withLlmCall(
          {
            provider: "test-provider",
            requestModel: "test-model",
            inputTokens: 120,
            outputTokens: 30,
          },
          async () => "model response",
        );

        await expect(
          withToolCall(
            {
              name: "query_order",
              argsSummary: "order=12346",
            },
            async () => {
              throw new Error("tool failed");
            },
          ),
        ).rejects.toThrow("tool failed");

        run.complete("success", "final_answer");
      },
    );

    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const spans = exporter.getFinishedSpans();
    const root = requiredSpan(spans, "agent.run");
    const llm = requiredSpan(spans, "chat");
    const tool = requiredSpan(spans, "query_order");

    expect(root.resource.attributes["agent.sdk.version"]).toBe(SDK_VERSION);
    expect(root.attributes[ATTR.agentSpanType]).toBe("agent.run");
    expect(root.attributes[ATTR.agentRunStatus]).toBe("success");
    expect(root.attributes[ATTR.agentRunStopReason]).toBe("final_answer");
    expect(root.attributes[ATTR.agentEvalCaseId]).toBe("refund-case-001");
    expect(root.attributes[ATTR.agentInputSummary]).toBe(
      "user=[REDACTED_EMAIL] phone=[REDACTED_PHONE]",
    );
    expect(llm.parentSpanContext?.spanId).toBe(root.spanContext().spanId);
    expect(tool.parentSpanContext?.spanId).toBe(root.spanContext().spanId);
    expect(llm.spanContext().traceId).toBe(root.spanContext().traceId);
    expect(tool.spanContext().traceId).toBe(root.spanContext().traceId);
    expect(tool.attributes[ATTR.agentErrorCategory]).toBe("tool");
    expect(tool.status.code).toBe(SpanStatusCode.ERROR);
  });

  it("redacts common sensitive values", () => {
    expect(
      redact(
        "alice@example.com 13800138000 Bearer abcdefghijk sk-secret12345",
      ),
    ).toBe(
      "[REDACTED_EMAIL] [REDACTED_PHONE] Bearer [REDACTED_TOKEN] [REDACTED_API_KEY]",
    );
  });

  it("wraps non-streaming OpenAI-compatible calls and maps usage", async () => {
    exporter.reset();
    const client = {
      baseURL: "https://api.deepseek.com",
      chat: {
        completions: {
          create: async () => ({
            model: "deepseek-flash",
            choices: [{ finish_reason: "stop" }],
            usage: {
              prompt_tokens: 120,
              completion_tokens: 30,
              prompt_cache_hit_tokens: 40,
            },
          }),
        },
      },
    };

    const wrapped = wrapOpenAI(client);
    const response = await withAgentRun(
      {
        sessionId: "wrapper-session",
        taskType: "support",
      },
      async (run) => {
        const result = await wrapped.chat.completions.create({
          model: "deepseek-flash",
          messages: [{ role: "user", content: "hello" }],
        });
        run.complete("success");
        return result;
      },
    );

    expect(response.model).toBe("deepseek-flash");
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const spans = exporter.getFinishedSpans();
    const root = requiredSpan(spans, "agent.run");
    const llm = requiredSpan(spans, "openai.chat.completions");
    expect(llm.parentSpanContext?.spanId).toBe(root.spanContext().spanId);
    expect(llm.attributes[ATTR.genAiProviderName]).toBe("deepseek");
    expect(llm.attributes[ATTR.genAiUsageInputTokens]).toBe(120);
    expect(llm.attributes[ATTR.genAiUsageOutputTokens]).toBe(30);
    expect(llm.attributes[ATTR.agentLlmTokensCached]).toBe(40);
    expect(llm.attributes[ATTR.genAiResponseModel]).toBe("deepseek-flash");
    expect(llm.attributes[ATTR.genAiResponseFinishReasons]).toEqual(["stop"]);
  });

  it("records usage after an OpenAI-compatible stream is consumed", async () => {
    exporter.reset();
    const client = {
      chat: {
        completions: {
          create: async () =>
            (async function* () {
              yield {
                model: "deepseek-flash",
                choices: [{ delta: { content: "hel" } }],
              };
              yield {
                model: "deepseek-flash",
                choices: [
                  { delta: { content: "lo" }, finish_reason: "stop" },
                ],
                usage: {
                  prompt_tokens: 10,
                  completion_tokens: 2,
                  prompt_tokens_details: { cached_tokens: 4 },
                },
              };
            })(),
        },
      },
    };

    const wrapped = wrapOpenAI(client, { provider: "deepseek" });
    const stream = await wrapped.chat.completions.create({
      model: "deepseek-flash",
      messages: [{ role: "user", content: "hello" }],
      stream: true,
    });
    const chunks: unknown[] = [];
    for await (const chunk of stream) {
      chunks.push(chunk);
    }

    expect(chunks).toHaveLength(2);
    const llm = requiredSpan(exporter.getFinishedSpans(), "openai.chat.completions");
    expect(llm.attributes[ATTR.genAiUsageInputTokens]).toBe(10);
    expect(llm.attributes[ATTR.genAiUsageOutputTokens]).toBe(2);
    expect(llm.attributes[ATTR.agentLlmTokensCached]).toBe(4);
    expect(llm.attributes[ATTR.agentLlmStreaming]).toBe(true);
    expect(llm.attributes[ATTR.genAiResponseFinishReasons]).toEqual(["stop"]);
  });

  it("runs a dataset, injects case context, and creates an experiment", async () => {
    exporter.reset();
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const promptContent = "Use only the supplied evidence.";
    const fetcher: typeof fetch = async (input, init) => {
      const url = String(input);
      requests.push({ url, init });
      if (url.includes("/api/v1/ci/datasets/")) {
        return Response.json({
          datasetId: "00000000-0000-4000-8000-000000000001",
          revisionId: "00000000-0000-4000-8000-000000000002",
          revision: 1,
          items: [
            {
              itemId: "item-1",
              caseId: "case-1",
              appName: "refund-agent",
              promptVersion: "old-prompt",
              taskType: "refund",
              model: "deepseek-flash",
              sourceStartedAt: null,
              inputContentRef: "content-input-1",
              baselineOutputContentRef: "content-baseline-1",
              expectedOutputContentRef: null,
              expectedBehavior: "Answer with evidence.",
              tags: ["refund"],
            },
            {
              itemId: "item-2",
              caseId: "case-2",
              appName: "refund-agent",
              promptVersion: "old-prompt",
              taskType: "refund",
              model: "deepseek-flash",
              sourceStartedAt: null,
              inputContentRef: "content-input-2",
              baselineOutputContentRef: "content-baseline-2",
              expectedOutputContentRef: null,
              expectedBehavior: "Answer with evidence.",
              tags: ["refund"],
            },
          ],
        });
      }
      if (url.includes("/api/v1/content/")) {
        return new Response(
          url.endsWith("content-input-1") ? "refund order 1" : "refund order 2",
          {
            headers: { "content-type": "text/plain" },
          },
        );
      }
      if (url.endsWith("/api/v1/ci/experiments") && init?.method === "POST") {
        return Response.json(
          {
            experimentId: "00000000-0000-4000-8000-000000000010",
            status: "queued",
          },
          { status: 201 },
        );
      }
      if (url.includes("/api/v1/ci/experiments/")) {
        return Response.json({
          experimentId: "00000000-0000-4000-8000-000000000010",
          status: "completed",
          scoredCases: 2,
        });
      }
      throw new Error(`Unexpected request ${init?.method ?? "GET"} ${url}`);
    };

    const result = await runDataset({
      baseUrl: "http://runprism.test",
      token: "rp_test",
      datasetId: "00000000-0000-4000-8000-000000000001",
      revisionId: "00000000-0000-4000-8000-000000000002",
      evaluatorIds: ["00000000-0000-4000-8000-000000000003"],
      prompt: { name: "refund-agent", content: promptContent },
      fetcher,
      concurrency: 2,
      run: async (item) => `answer: ${item.input}`,
    });

    expect(result.experiment.status).toBe("completed");
    expect(result.cases.map((item) => item.caseId)).toEqual([
      "case-1",
      "case-2",
    ]);
    const createRequest = requests.find(
      (request) =>
        request.url.endsWith("/api/v1/ci/experiments") &&
        request.init?.method === "POST",
    );
    const body = JSON.parse(String(createRequest?.init?.body)) as {
      prompt: { content: string };
      traceSelector: { promptVersion: string; serviceVersion: string };
      candidateSelections: Array<{ caseId: string; traceId: string }>;
    };
    expect(body.prompt.content).toBe(promptContent);
    expect(body.traceSelector.promptVersion).toBe(
      createHash("sha256").update(promptContent).digest("hex"),
    );
    expect(body.traceSelector.serviceVersion).toBe("1.2.3");
    expect(body.candidateSelections).toHaveLength(2);

    const spans = exporter.getFinishedSpans().filter(
      (span) => span.attributes[ATTR.agentRunId] !== undefined,
    );
    expect(spans).toHaveLength(2);
    expect(
      spans.map((span) => span.attributes[ATTR.agentEvalCaseId]).sort(),
    ).toEqual(["case-1", "case-2"]);
  });

  it("wraps a synchronous tool function", async () => {
    exporter.reset();
    const queryOrder = traceTool("query_order", (orderId: string) => {
      return `found-${orderId}`;
    });

    await expect(queryOrder("123")).resolves.toBe("found-123");
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const tool = requiredSpan(exporter.getFinishedSpans(), "query_order");
    expect(tool.attributes[ATTR.agentToolName]).toBe("query_order");
  });

  it("preserves an APIPromise-style withResponse helper", async () => {
    exporter.reset();
    const response = {
      model: "test-model",
      choices: [{ finish_reason: "stop" }],
      usage: { prompt_tokens: 5, completion_tokens: 2 },
    };
    const base = Promise.resolve(response);
    const apiPromise = Object.assign(base, {
      withResponse: async () => ({
        data: await base,
        response: { status: 200 },
      }),
    });
    const client = {
      chat: {
        completions: {
          create: () => apiPromise,
        },
      },
    };

    const wrapped = wrapOpenAI(client);
    const result = await wrapped.chat.completions.create({
      model: "test-model",
    }).withResponse();

    expect(result.data.model).toBe("test-model");
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const llm = requiredSpan(
      exporter.getFinishedSpans(),
      "openai.chat.completions",
    );
    expect(llm.attributes[ATTR.genAiUsageInputTokens]).toBe(5);
  });
});

function requiredSpan<T extends { name: string }>(
  spans: T[],
  name: string,
): T {
  const span = spans.find((candidate) => candidate.name === name);
  if (span === undefined) {
    throw new Error(`Missing span ${name}`);
  }
  return span;
}

