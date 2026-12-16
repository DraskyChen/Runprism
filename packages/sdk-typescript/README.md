# Runprism TypeScript SDK

OpenTelemetry tracing helpers for Node.js and browser agents that send traces to Runprism.

Current release: [`0.3.0`](https://github.com/DraskyChen/Runprism/releases/tag/sdk-v0.3.0)
on [npm](https://www.npmjs.com/package/runprism-otel-sdk).

## Requirements

- Node.js 22.15 or newer for the Node runtime; modern browsers for the browser runtime
- A Runprism OTLP endpoint and ingest token

## Install

```bash
npm install runprism-otel-sdk@0.3.0
```

The package is ESM-only. Version `0.3.0` adds browser and Worker runtimes.
Browser receivers require the server from `sdk-v0.3.0` or newer and migration `031_browser_ingest.sql` before browser keys can be issued. The earlier `0.2.0` release is Node-only.

Chromium, Firefox and desktop WebKit are covered in CI. iOS Safari and Android Chrome real-device validation and the INKAPP live pilot remain pending; mobile background/termination delivery is not guaranteed.
See the [browser implementation and acceptance record](../../docs/sdk-browser-runtime-implementation.zh-CN.md).

## Browser quick start

Create a public browser key under **Project settings → Browser keys**, bind the exact origins,
application and environment, then use the package root or explicit browser entry:

```ts
import { configureTracing, startAgentRun, forceFlushTracing } from "runprism-otel-sdk/browser";

await configureTracing({
  serviceName: "studio",
  serviceVersion: "build-sha",
  appName: "inkapp-ai-studio",
  environment: "test",
  endpoint: "https://runprism.example.com/v1/traces",
  browserKey: "rp_browser_example",
  contentCapture: "metadata_only",
});

const run = startAgentRun({ runId: "business-run-id", sessionId: "project-id", taskType: "code_change" });
try {
  await run.withLlmCall({ provider: "deepseek", requestModel: "model-id" }, async () => callModel());
  await run.withToolCall({ name: "write_file" }, async () => executeTool());
  run.end({ status: "success", stopReason: "final_answer" });
} catch (error) {
  run.end({ error });
  throw error;
}
const result = await forceFlushTracing({ timeoutMs: 3000 });
```

Use bound `run.with*` / `run.start*` methods after `await`, or pass `parent: run.context`
to top-level helpers and `wrapOpenAI`. The browser runtime owns its provider and does not replace a host's global OTel provider.
`end()` is idempotent and does not wait for content or export. `run.complete()` in `withAgentRun` records business status; the callback's completion ends the run.

The package root selects Node or browser through conditional exports. Explicit `/node` and `/browser`
entries share their runtime singleton with the matching root. `runDataset` is only available in Node.
The structural `runprism-otel-sdk/adapters/pi` entry exports `createPiTelemetryAdapter` and `piTelemetry` without requiring Pi or Vue.
Use a distinct request ID for every real model attempt; terminal events do not create or repeat spans.

Browser full-text capture requires both `contentCapture: "full"` and the server's key/project policy.
Policy refresh runs every minute; unavailable or expired policy degrades to metadata only.
Only text is uploaded, with redaction, a 256 KiB item cap, shared memory reservations and two concurrent content uploads.
Over-capacity content is dropped; it does not delay business results. `getTelemetryHealth()` reports the loss.

Browser export uses bounded protobuf batches, up to three retries and a 60-second lifetime.
`forceFlushTracing` returns `{ confirmed, rejected, pending, dropped }`; confirmation requires a server response.
Hidden pages and BFCache events flush without ending active runs. A non-BFCache departure attempts to end runs as `partial`.
Keepalive bodies share a 48 KiB SDK budget. Process termination, offline work and navigation may lose data.

Workers configure their own runtime. Transfer `serializeTelemetryContext(run.context)` and reconstruct it with
`deserializeTelemetryContext` in the worker; coordinate worker flush before ending the host run.
Call `run.addExpectedChildSpans(n)` for recording spans created in another realm so completeness accounting includes them.
Do not structured-clone the opaque context itself. The host decides which realm records each tool.

Use `reportFeedback({ traceId, eventId, type })` after ending a run. The SDK flushes first and retries a temporary 404 within a bounded deadline.
Keep the same `eventId` for a retry; create a new event for an edit. Browser feedback is a client claim.
Keys are public write credentials; they do not identify a person. Revoke old keys after rotating application configuration.
Add the HTTPS receiver origin to the application's CSP `connect-src`. HTTP is supported only for localhost development.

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
