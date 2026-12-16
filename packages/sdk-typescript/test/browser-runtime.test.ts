import { afterEach, describe, expect, it, vi } from "vitest";
import { trace } from "@opentelemetry/api";
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from "@opentelemetry/sdk-trace";
import {
  configureTracing,
  forceFlushTracing,
  shutdownTracing,
  startAgentRun,
  withLlmCall,
  wrapOpenAI,
  getTelemetryHealth,
  resetTelemetryHealth,
  currentTraceId,
  serializeTelemetryContext,
  deserializeTelemetryContext,
} from "../src/browser.js";
import { BrowserSpanProcessor } from "../src/browser-exporter.js";
import { configureContentCapture } from "../src/content.js";
const config = {
  serviceName: "browser-test",
  serviceVersion: "test",
  appName: "browser-test",
  environment: "test" as const,
  endpoint: "http://localhost:4318/v1/traces",
  browserKey: "rp_browser_test",
};
function policy(captureMode = "metadata_only") {
  return Response.json({
    appName: config.appName,
    environment: "test",
    captureMode,
    sampleRate: 1,
    contentMaxBytes: 262144,
    maxSpans: 128,
    maxBytes: 262144,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
}
afterEach(async () => {
  await shutdownTracing();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe("browser explicit context and span lifecycle", () => {
  it("disables invalid receiver configurations without sending requests or failing business code", async () => {
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => policy());
    await expect(
      configureTracing({
        ...config,
        endpoint: "http://public.example/v1/traces",
      }),
    ).resolves.toBeUndefined();
    expect(fetcher).not.toHaveBeenCalled();
    await expect(
      configureTracing({ ...config, browserKey: "private-project-token" }),
    ).resolves.toBeUndefined();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("keeps interleaved awaits, timers, wrappers and callbacks in their own trace without replacing the host", async () => {
    const global = trace.getTracerProvider();
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    const shutdown = vi.spyOn(provider, "shutdown");
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => policy());
    await configureTracing({ ...config, tracerProvider: provider });
    const runA = startAgentRun({ sessionId: "a", taskType: "code_change" });
    const runB = startAgentRun({ sessionId: "b", taskType: "code_change" });
    await Promise.all(
      [runA, runB].map(async (run) => {
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
        await run.withLlmCall(
          { provider: "test", requestModel: "test" },
          async () => 1,
        );
        await withLlmCall(
          { provider: "explicit", requestModel: "test", parent: run.context },
          async () => 2,
        );
        const wrapped = wrapOpenAI(
          {
            responses: {
              create: async () => ({
                usage: { input_tokens: 0, output_tokens: 0 },
              }),
            },
          },
          { parent: run.context },
        );
        await wrapped.responses.create();
        run.end({ status: "success" });
        run.end({ status: "failed" });
      }),
    );
    await forceFlushTracing();
    const spans = exporter.getFinishedSpans();
    expect(spans).toHaveLength(8);
    for (const run of [runA, runB]) {
      const children = spans.filter(
        (span) => span.parentSpanContext?.spanId === run.spanId,
      );
      expect(children).toHaveLength(3);
      expect(
        children.every((span) => span.spanContext().traceId === run.traceId),
      ).toBe(true);
      expect(
        spans.find((span) => span.spanContext().spanId === run.spanId)
          ?.attributes["agent.run.expected_child_spans"],
      ).toBe(3);
      expect(
        currentTraceId(
          deserializeTelemetryContext(serializeTelemetryContext(run.context)!),
        ),
      ).toBe(run.traceId);
    }
    expect(trace.getTracerProvider()).toBe(global);
    await shutdownTracing();
    expect(shutdown).not.toHaveBeenCalled();
    await provider.shutdown();
  });
  it("isolates extraction/serialization failures and fixes end time before asynchronous content upload", async () => {
    resetTelemetryHealth();
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    let release: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/config")) return policy("full");
      await pending;
      return Response.json({ contentId: "owned-content" });
    });
    await configureTracing({
      ...config,
      contentCapture: "full",
      tracerProvider: provider,
    });
    const run = startAgentRun({
      sessionId: "content",
      taskType: "code_change",
    });
    const started = Date.now();
    const result = await run.withLlmCall(
      {
        provider: "test",
        requestModel: "test",
        inputContent: "hello",
        extractTelemetry() {
          throw new Error("extractor");
        },
        extractOutputContent() {
          throw new Error("extractor");
        },
      },
      async () => "business result",
    );
    expect(result).toBe("business result");
    const ended = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 30));
    release!();
    run.end({ status: "success" });
    await forceFlushTracing();
    const llm = exporter
      .getFinishedSpans()
      .find((span) => span.name === "chat")!;
    const end = llm.endTime[0] * 1000 + llm.endTime[1] / 1e6;
    expect(end).toBeGreaterThanOrEqual(started - 1);
    expect(end).toBeLessThanOrEqual(ended + 1);
    expect(llm.attributes["agent.input.ref"]).toBe("owned-content");
    expect(getTelemetryHealth().telemetryErrors).toBe(2);
    const circular: any = {};
    circular.self = circular;
    configureContentCapture({
      enabled: true,
      endpoint: "http://localhost/content",
      ownerApp: "test",
    });
    const next = startAgentRun({
      sessionId: "bad-json",
      taskType: "code_change",
      inputContent: circular,
    });
    next.end();
    await forceFlushTracing();
    expect(getTelemetryHealth().contentDropped).toBeGreaterThan(0);
  });
  it("merges usage delivered in separate telemetry callbacks", async () => {
    resetTelemetryHealth();
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => policy());
    await configureTracing({ ...config, tracerProvider: provider });
    const run = startAgentRun({
      sessionId: "incremental",
      taskType: "code_change",
    });
    const llm = run.startLlmCall({ provider: "test", requestModel: "test" });
    llm.setTelemetry({ inputTokens: 0 });
    llm.setTelemetry({ outputTokens: 0 });
    llm.end();
    run.end();
    await forceFlushTracing();
    expect(getTelemetryHealth().usageMissing).toBe(0);
    expect(
      exporter.getFinishedSpans().find((span) => span.name === "chat")
        ?.attributes["gen_ai.usage.output_tokens"],
    ).toBe(0);
  });
  it("closes unfinished children once, leaves completed children unchanged and refuses new children after end", async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => policy());
    await configureTracing({ ...config, tracerProvider: provider });
    const run = startAgentRun({ sessionId: "cancel", taskType: "code_change" });
    run.startToolCall({ name: "done" }).end();
    const unfinished = run.startLlmCall({
      provider: "test",
      requestModel: "test",
    });
    run.end({ status: "cancelled", stopReason: "user_abort" });
    unfinished.end();
    run.startToolCall({ name: "late" }).end();
    await forceFlushTracing();
    const spans = exporter.getFinishedSpans();
    expect(spans).toHaveLength(3);
    expect(spans.find((span) => span.name === "done")?.status.code).toBe(1);
    expect(
      spans.find((span) => span.name === "chat")?.attributes[
        "agent.x.runprism.interrupted"
      ],
    ).toBe(true);
    expect(
      spans.find((span) => span.name === "agent.run")?.attributes[
        "agent.run.status"
      ],
    ).toBe("cancelled");
  });
  it("keeps hidden/BFCache runs open and closes only non-BFCache departures", async () => {
    const document = Object.assign(new EventTarget(), {
      visibilityState: "visible",
    });
    const window = new EventTarget();
    vi.stubGlobal("document", document);
    vi.stubGlobal("window", window);
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => policy());
    await configureTracing({ ...config, tracerProvider: provider });
    const run = startAgentRun({
      sessionId: "bfcache",
      taskType: "code_change",
    });
    document.visibilityState = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(
      Object.assign(new Event("pagehide"), { persisted: true }),
    );
    await forceFlushTracing();
    expect(exporter.getFinishedSpans()).toHaveLength(0);
    run.startToolCall({ name: "after-resume" }).end();
    run.end({ status: "success" });
    await forceFlushTracing();
    expect(exporter.getFinishedSpans()).toHaveLength(2);
    const leaving = startAgentRun({
      sessionId: "leaving",
      taskType: "code_change",
    });
    window.dispatchEvent(
      Object.assign(new Event("pagehide"), { persisted: false }),
    );
    await forceFlushTracing();
    expect(
      exporter
        .getFinishedSpans()
        .find((span) => span.spanContext().traceId === leaving.traceId)
        ?.attributes["agent.run.status"],
    ).toBe("partial");
  });
  it("inherits each run's sampling decision across asynchronous content callbacks", async () => {
    const uploads: string[] = [];
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input).endsWith("/config")) return policy("full");
      uploads.push(JSON.parse(String(init?.body)).content);
      return Response.json({ contentId: "owned" });
    });
    await configureTracing({
      ...config,
      contentCapture: "full",
      tracerProvider: provider,
    });
    const capture = {
      enabled: true,
      endpoint: "http://localhost/content",
      ownerApp: "test",
    };
    configureContentCapture({ ...capture, sampleRate: 1 });
    const sampled = startAgentRun({
      sessionId: "sampled",
      taskType: "code_change",
    });
    configureContentCapture({ ...capture, sampleRate: 0 });
    const skipped = startAgentRun({
      sessionId: "skipped",
      taskType: "code_change",
    });
    configureContentCapture({ ...capture, sampleRate: 1 });
    await Promise.all(
      [sampled, skipped].map(async (run, index) => {
        await Promise.resolve();
        await run.withToolCall(
          {
            name: "tool",
            inputContent: index === 0 ? "sampled-content" : "skipped-content",
          },
          async () => 1,
        );
        run.end();
      }),
    );
    await forceFlushTracing();
    expect(uploads).toEqual(["sampled-content"]);
  });
});
describe("bounded fetch exporter", () => {
  it("honors partial success and never retries acknowledged spans", async () => {
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(new Uint8Array([10, 2, 8, 1])));
    const processor = new BrowserSpanProcessor(config);
    const provider = new TracerProvider({ spanProcessors: [processor] });
    provider.getTracer("test").startSpan("one").end();
    provider.getTracer("test").startSpan("two").end();
    expect(await processor.flush()).toEqual({
      confirmed: 1,
      rejected: 1,
      pending: 0,
      dropped: 0,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({
      credentials: "omit",
      headers: { authorization: "Bearer rp_browser_test" },
    });
    await processor.shutdown();
  });
  it("retries 503/429 within the retry budget and respects Retry-After", async () => {
    vi.useFakeTimers();
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(
        async () =>
          new Response(null, { status: 429, headers: { "retry-after": "2" } }),
      );
    const processor = new BrowserSpanProcessor(config);
    const provider = new TracerProvider({ spanProcessors: [processor] });
    provider.getTracer("test").startSpan("one").end();
    const flush = processor.flush({ timeoutMs: 30000 });
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20000);
    expect(await flush).toEqual({
      confirmed: 0,
      rejected: 0,
      pending: 0,
      dropped: 1,
    });
    expect(fetcher).toHaveBeenCalledTimes(4);
    await processor.shutdown();
  });
  it("expires a batch at 60 seconds even when Retry-After is longer", async () => {
    vi.useFakeTimers();
    const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(null, {
          status: 429,
          headers: { "retry-after": "120" },
        }),
    );
    const processor = new BrowserSpanProcessor(config);
    const provider = new TracerProvider({ spanProcessors: [processor] });
    provider.getTracer("test").startSpan("expires").end();
    const result = processor.flush({ timeoutMs: 61000 });
    await vi.advanceTimersByTimeAsync(60001);
    expect(await result).toEqual({
      confirmed: 0,
      rejected: 0,
      pending: 0,
      dropped: 1,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    await processor.shutdown();
  });
  it("splits on 413, bounds queue memory and stops permanently after shutdown", async () => {
    const sizes: number[] = [];
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (_url, init) => {
        sizes.push((init!.body as Uint8Array).byteLength);
        return sizes.length === 1
          ? new Response(null, { status: 413 })
          : new Response(null, { status: 200 });
      });
    const processor = new BrowserSpanProcessor({
      ...config,
      queue: { maxSpans: 2 },
    });
    const provider = new TracerProvider({ spanProcessors: [processor] });
    for (let i = 0; i < 3; i++)
      provider.getTracer("test").startSpan(`span${i}`).end();
    const result = await processor.flush();
    expect(result.confirmed).toBe(2);
    expect(sizes).toHaveLength(3);
    expect(sizes[1]).toBeLessThan(sizes[0]!);
    await processor.shutdown();
    provider.getTracer("test").startSpan("late").end();
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it("pauses authentication failures and limits aggregate keepalive bodies", async () => {
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 401 }));
    const processor = new BrowserSpanProcessor({
      ...config,
      keepaliveBudgetBytes: 128,
    });
    const provider = new TracerProvider({ spanProcessors: [processor] });
    provider.getTracer("test").startSpan("span-with-resource-overhead").end();
    const small = await processor.flush({ keepalive: true, timeoutMs: 5 });
    expect(small.pending).toBe(1);
    expect(fetcher).not.toHaveBeenCalled();
    const normal = await processor.flush();
    expect(normal.dropped).toBe(1);
    provider.getTracer("test").startSpan("late").end();
    expect(fetcher).toHaveBeenCalledTimes(1);
    await processor.shutdown();
  });
});
