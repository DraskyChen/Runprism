import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { readFile, writeFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { build as viteBuild } from "vite";
import { chromium, firefox, webkit } from "@playwright/test";
const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const root = path.resolve(packageRoot, "../..");
const consumer = process.argv[2];
if (!consumer) throw new Error("Pass the tarball-installed consumer directory");
const temp = await mkdtemp(path.join(tmpdir(), "runprism-browser-smoke-"));
const spans = new Map();
const contents = new Map();
const feedbackEvents = new Set();
let server;
let app;
try {
  const source = `import * as sdk from 'runprism-otel-sdk'; import * as explicit from 'runprism-otel-sdk/browser'; import { createPiTelemetryAdapter } from 'runprism-otel-sdk/adapters/pi'; window.sdk = sdk; window.explicit = explicit; window.createPiTelemetryAdapter = createPiTelemetryAdapter;`;
  await writeFile(path.join(consumer, "entry.js"), source);
  await writeFile(
    path.join(consumer, "worker.js"),
    `import { configureTracing, startToolCall, deserializeTelemetryContext, forceFlushTracing, shutdownTracing } from 'runprism-otel-sdk/browser'; onmessage = async ({ data }) => { await configureTracing(data.config); startToolCall({ name: 'worker-tool', parent: deserializeTelemetryContext(data.parent) }).end(); await forceFlushTracing(); await shutdownTracing(); postMessage('done'); };`,
  );
  const bundle = await build({
    entryPoints: [
      path.join(consumer, "entry.js"),
      path.join(consumer, "worker.js"),
    ],
    outdir: temp,
    bundle: true,
    platform: "browser",
    format: "esm",
    target: "es2022",
    metafile: true,
  });
  for (const input of Object.keys(bundle.metafile.inputs))
    assert(
      !/sdk-node|platform\/node|sdk-typescript\/src\/dataset/.test(input),
      input,
    );
  await writeFile(
    path.join(consumer, "index.html"),
    '<script type="module" src="/entry.js"></script>',
  );
  await viteBuild({
    root: consumer,
    configFile: false,
    logLevel: "warn",
    build: {
      outDir: path.join(temp, "vite"),
      emptyOutDir: true,
      target: "es2022",
    },
  });
  await writeFile(
    path.join(consumer, "browser-types.ts"),
    `import { configureTracing, startAgentRun } from 'runprism-otel-sdk'; import * as explicit from 'runprism-otel-sdk/browser';\n// @ts-expect-error Node-only export must not be exposed\nimport { runDataset } from 'runprism-otel-sdk/browser';\nconst run = startAgentRun({ sessionId: 'types', taskType: 'code_change' }); run.startToolCall({ name: 'tool' }).end(); void configureTracing; void explicit;`,
  );
  await writeFile(
    path.join(consumer, "tsconfig.browser.json"),
    JSON.stringify({
      compilerOptions: {
        module: "ESNext",
        moduleResolution: "Bundler",
        customConditions: ["browser"],
        target: "ES2022",
        lib: ["ES2022", "DOM"],
        types: [],
        strict: true,
        noEmit: true,
        skipLibCheck: false,
      },
      files: ["browser-types.ts"],
    }),
  );
  execFileSync(
    path.join(packageRoot, "node_modules/.bin/tsc"),
    ["-p", path.join(consumer, "tsconfig.browser.json")],
    { stdio: "inherit" },
  );
  assert(
    !(await readFile(path.join(consumer, "package.json"), "utf8")).includes(
      "@types/node",
    ),
  );
  execFileSync("pnpm", ["--filter", "@runprism/server", "build"], {
    cwd: root,
    stdio: "inherit",
  });
  const { buildApp } = await import(path.join(root, "apps/server/dist/app.js"));
  const { createBrowserIngestService } = await import(
    path.join(root, "apps/server/dist/application/browser-ingest.js")
  );
  const { createOtlpIngestService } = await import(
    path.join(root, "apps/server/dist/application/ingest.js")
  );
  const { otlpCodec } = await import(
    path.join(root, "apps/server/dist/infrastructure/otlp/codec.js")
  );
  server = createServer(async (request, response) => {
    const file =
      request.url === "/entry.js"
        ? "entry.js"
        : request.url === "/worker.js"
          ? "worker.js"
          : undefined;
    response.setHeader("content-type", file ? "text/javascript" : "text/html");
    response.end(
      file
        ? await readFile(path.join(temp, file))
        : '<!doctype html><title>SDK consumer</title><script type="module" src="/entry.js"></script>',
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const record = {
    id: "00000000-0000-4000-8000-000000000002",
    projectId: "00000000-0000-4000-8000-000000000001",
    name: "smoke",
    appName: "browser-smoke",
    environment: "test",
    origins: [origin],
    contentEnabled: true,
    requestsPerMinute: 120,
    bytesPerDay: 52428800,
    contentBytesPerDay: 10485760,
    expiresAt: new Date(Date.now() + 600000).toISOString(),
    revokedAt: null,
  };
  const browserIngest = createBrowserIngestService({
    authenticate: async () => record,
    hasOrigin: async (value) => value === origin,
    policy: async () => ({ captureMode: "full", sampleRate: 1, version: 1 }),
    reserve: async () => true,
    ownsTrace: async (traceId) =>
      [...spans.values()].some((span) => span.traceId === traceId),
  });
  app = buildApp({
    dependencies: {
      browserIngest,
      humanAuth: { authenticate: async () => null },
      authorizeIngest: (request) =>
        browserIngest.authenticate(request.authorization, request.origin),
      ingest: createOtlpIngestService(otlpCodec, {
        persist: async (input) => {
          for (const span of input.spans)
            spans.set(`${span.traceId}:${span.spanId}`, span);
          return {
            acceptedCount: input.spans.length,
            rejectedCount: input.rejected.length,
          };
        },
      }),
      content: {
        upload: async (input) => {
          const contentId = crypto.randomUUID();
          contents.set(contentId, input.body.toString());
          return {
            contentId,
            sizeBytes: input.body.length,
            sha256: "smoke",
            status: "available",
          };
        },
      },
      feedback: {
        create: async (input) => {
          const id = `${input.traceId}:${input.eventId}`;
          const created = !feedbackEvents.has(id);
          feedbackEvents.add(id);
          return { created };
        },
      },
    },
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const endpoint = `http://127.0.0.1:${app.server.address().port}/v1/traces`;
  const config = {
    serviceName: "browser-smoke",
    serviceVersion: "smoke",
    appName: "browser-smoke",
    environment: "test",
    endpoint,
    browserKey: "rp_browser_smoke",
    contentCapture: "full",
  };
  for (const [name, engine] of Object.entries({
    chromium,
    firefox,
    webkit,
  }).filter(([name]) =>
    (process.env.SDK_BROWSER_ENGINES ?? "chromium,firefox,webkit")
      .split(",")
      .includes(name),
  )) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(origin);
      await page.waitForFunction(() => window.sdk !== undefined);
      const result = await page.evaluate(
        async ({ config }) => {
          const { sdk, explicit, createPiTelemetryAdapter } = window;
          if (sdk.configureTracing !== explicit.configureTracing)
            throw new Error("Runtime singleton diverged");
          if ("runDataset" in sdk || "runDataset" in explicit)
            throw new Error("Node API leaked");
          await sdk.configureTracing(config);
          const ids = [];
          await Promise.all(
            ["a", "b"].map(async (sessionId) => {
              const run = sdk.startAgentRun({
                sessionId,
                taskType: "code_change",
                inputContent: "alice@example.com",
              });
              ids.push(run.traceId);
              await Promise.resolve();
              await new Promise((resolve) =>
                setTimeout(resolve, sessionId === "a" ? 1 : 0),
              );
              const client = sdk.wrapOpenAI(
                {
                  responses: {
                    create: async () => ({
                      usage: { input_tokens: 3, output_tokens: 1 },
                    }),
                  },
                },
                { parent: run.context },
              );
              await client.responses.create();
              await run.withToolCall(
                {
                  name: "tool",
                  inputContent: "input",
                  extractOutputContent: (result) => result,
                },
                async () => "result",
              );
              const llm = run.startLlmCall({
                provider: "test",
                requestModel: "model",
              });
              await (async function* () {
                yield 1;
              })().next();
              llm.setTelemetry({ inputTokens: 0, outputTokens: 0 });
              llm.end();
              llm.end();
              run.end({ status: "success" });
            }),
          );
          const pi = createPiTelemetryAdapter({
            sessionId: "pi",
            taskType: "code_change",
          });
          pi.startModelRequest({
            requestId: "req",
            provider: "deepseek",
            requestModel: "model",
          });
          pi.completeModelRequest("req", {
            usage: {
              input: 100,
              output: 20,
              cacheRead: 30,
              reasoningOutputTokens: 5,
            },
            durationMs: 12,
            timeToFirstTokenMs: 3,
          });
          pi.beforeToolCall({
            callId: "tool",
            name: "write_file",
            parentRequestId: "req",
          });
          pi.afterToolCall("tool");
          pi.end({ status: "success" });
          ids.push(pi.run.traceId);
          const workerRun = sdk.startAgentRun({
            sessionId: "worker",
            taskType: "code_change",
          });
          workerRun.addExpectedChildSpans(1);
          const worker = new Worker("/worker.js", { type: "module" });
          await new Promise((resolve, reject) => {
            worker.onmessage = resolve;
            worker.onerror = reject;
            worker.postMessage({
              config,
              parent: sdk.serializeTelemetryContext(workerRun.context),
            });
          });
          worker.terminate();
          workerRun.end({ status: "success" });
          ids.push(workerRun.traceId);
          const flush = await sdk.forceFlushTracing();
          const feedback = await pi.reportFeedback({
            eventId: "stable-event",
            type: "thumbs_up",
          });
          await pi.reportFeedback({
            eventId: "stable-event",
            type: "thumbs_up",
          });
          await sdk.shutdownTracing();
          return { ids, flush, feedback, health: sdk.getTelemetryHealth() };
        },
        { config },
      );
      assert.equal(result.feedback.sent, true);
      assert.equal(result.flush.pending, 0);
      for (const id of result.ids) {
        const collected = [...spans.values()].filter(
          (span) => span.traceId === id,
        );
        const root = collected.find((span) => span.spanType === "agent.run");
        assert(root, `${name}: missing root`);
        assert.equal(
          collected.length - 1,
          root.attributes["agent.run.expected_child_spans"],
        );
        for (const child of collected.filter((span) => span !== root))
          assert.equal(child.parentSpanId, root.spanId);
        assert(
          collected.every(
            (span) =>
              span.resourceAttributes["agent.ingest.credential_kind"] ===
              "browser",
          ),
        );
      }
      const mapped = [...spans.values()].find(
        (span) =>
          span.traceId === result.ids[2] && span.spanType === "llm.call",
      );
      assert.equal(mapped.inputTokens, 100);
      assert.equal(mapped.cachedInputTokens, 30);
      assert.equal(mapped.reasoningTokens, 5);
      assert.equal(mapped.ttftMs, 3);
      assert.equal(mapped.attributes["agent.x.inkapp.server_duration_ms"], 12);
      const live = await page.evaluate(
        async ({ config }) => {
          await window.sdk.configureTracing(config);
          const run = window.sdk.startAgentRun({
            sessionId: "navigation",
            taskType: "code_change",
          });
          run.startLlmCall({ provider: "test", requestModel: "model" });
          return run.traceId;
        },
        { config },
      );
      await page.goto(`${origin}/left`);
      await new Promise((resolve) => setTimeout(resolve, 300));
      const leaving = [...spans.values()].find(
        (span) => span.traceId === live && span.spanType === "agent.run",
      );
      assert.equal(
        leaving?.attributes["agent.run.status"],
        "partial",
        `${name}: pagehide root`,
      );
      assert.deepEqual(errors, []);
      console.log(
        `${name} ${browser.version()}: native async/await, cross-origin protobuf/content/feedback, Worker and navigation passed`,
      );
    } finally {
      await browser.close();
    }
  }
  assert(
    [...contents.values()].some((value) => value.includes("[REDACTED_EMAIL]")),
  );
  console.log(
    "Tarball browser declarations (without Node types), esbuild and Vite consumers passed.",
  );
} finally {
  await app?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  await rm(temp, { recursive: true, force: true });
}
