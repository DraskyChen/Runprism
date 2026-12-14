# Runprism TypeScript SDK

OpenTelemetry tracing helpers for Node.js agents that send traces to Runprism.

Current release: [`0.2.0`](https://github.com/DraskyChen/Runprism/releases/tag/sdk-v0.2.0)
on [npm](https://www.npmjs.com/package/runprism-otel-sdk).

## Requirements

- Node.js 20 or newer
- A Runprism OTLP endpoint and ingest token

## Install

```bash
npm install runprism-otel-sdk@0.2.0
```

The package is ESM-only and does not support browser runtimes.

## Quick start

```ts
import {
  configureTracing,
  shutdownTracing,
  withAgentRun,
  withLlmCall,
  withToolCall,
} from "runprism-otel-sdk";

await configureTracing({
  serviceName: "support-agent",
  serviceVersion: "1.4.0",
  appName: "customer-support",
  environment: "prod",
  endpoint: "https://runprism.example.com/v1/traces",
  headers: {
    authorization: `Bearer ${process.env.RUNPRISM_INGEST_TOKEN}`,
  },
});

try {
  await withAgentRun(
    {
      sessionId: "session-123",
      taskType: "support",
      inputSummary: "Resolve a duplicate subscription",
    },
    async (run) => {
      await withLlmCall(
        {
          provider: "deepseek",
          requestModel: "deepseek-flash",
          inputTokens: 420,
          outputTokens: 80,
        },
        async () => "Call the subscription tool.",
      );

      await withToolCall(
        {
          name: "cancel_subscription",
          argsSummary: '{"subscriptionId":"sub-b"}',
        },
        async () => ({ cancelled: true }),
      );

      run.complete("success", "final_answer");
    },
  );
} finally {
  await shutdownTracing();
}
```

To capture complete input and output content, set `contentCapture: "full"` and
provide `contentToken`. Captured content is redacted and uploaded through the
Runprism server before its content ID is attached to the span.

Projects can also provide a signed capture policy through
`RUNPRISM_CAPTURE_CONFIG`. The SDK verifies it locally with
`RUNPRISM_CAPTURE_CONFIG_KEY`, applies its root-run sampling, and falls back to
`metadata_only` when the configuration is missing, expired, or invalid.
`getTelemetryHealth()` reports rejected configuration, dropped content, and
failed span exports without affecting application execution.

The package exposes `SDK_VERSION`, contract constants such as `ATTR`, and
helpers for `agent.run`, `llm.call`, `tool.call`, `retrieval`, and `sub_agent`
spans.

## Regression datasets

Use a Project API Token with `datasets:read`, `datasets:content:read`, and
`experiments:run` scopes:

```ts
import { runDataset } from "runprism-otel-sdk";

const result = await runDataset({
  datasetId,
  revisionId,
  token: process.env.RUNPRISM_PROJECT_TOKEN!,
  evaluatorIds: [evaluatorId],
  prompt: { name: "support-agent", content: promptText },
  run: async (item, context) => {
    // context.evalCaseId and promptVersion are also attached to the root Span.
    return agent(item.input);
  },
});

console.log(result.experiment.experimentId);
```

`runDataset` reads each snapshot, runs cases with bounded concurrency, creates
an `agent.run` root Span per case, flushes traces, creates an experiment, and
polls until the worker finishes. Configure full content capture for dataset
runs; `metadata_only` traces are not eligible for evaluation.

## OpenAI-compatible clients

`wrapOpenAI` instruments `chat.completions.create` and `responses.create`
without replacing the client's returned promise or response object. Token
usage is read automatically, including DeepSeek cache-hit tokens and streaming
usage returned on the final chunk.

```ts
import OpenAI from "openai";
import { wrapOpenAI } from "runprism-otel-sdk";

const client = wrapOpenAI(
  new OpenAI({ baseURL: "https://api.deepseek.com" }),
);
const response = await client.chat.completions.create({
  model: "deepseek-flash",
  messages: [{ role: "user", content: "Hello" }],
});
```

Use `traceTool(name, implementation)` around tools that are not already wrapped
with `withToolCall`. Set the wrapper option `captureContent: true` only when
Runprism content capture is enabled for the task.

## License

Apache-2.0. See [LICENSE](LICENSE).
