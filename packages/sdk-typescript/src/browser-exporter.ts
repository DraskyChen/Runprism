import { reserveMemory, releaseMemory } from "./memory-budget.js";
import type { Context } from "@opentelemetry/api";
import type {
  ReadableSpan,
  Span,
  SpanProcessor,
} from "@opentelemetry/sdk-trace";
import { ProtobufTraceSerializer } from "@opentelemetry/otlp-transformer";
import { recordDrop, recordTelemetryHealth } from "./telemetry-health.js";

export interface BrowserBatchConfig {
  maxSpans?: number;
  maxBytes?: number;
  flushIntervalMs?: number;
}
export interface FlushOptions {
  timeoutMs?: number;
  keepalive?: boolean;
}
export interface FlushResult {
  confirmed: number;
  rejected: number;
  pending: number;
  dropped: number;
}
interface Item {
  span: ReadableSpan;
  bytes: number;
  created: number;
  attempts: number;
  ready: number;
  priority: boolean;
}
export interface BrowserExportConfig {
  endpoint: string;
  browserKey: string;
  batch?: BrowserBatchConfig;
  queue?: { maxSpans?: number; maxBytes?: number };
  keepaliveBudgetBytes?: number;
  requestTimeoutMs?: number;
}
export class BrowserSpanProcessor implements SpanProcessor {
  private queue: Item[] = [];
  private inFlight = new Set<Item>();
  private controllers = new Set<AbortController>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private active = 0;
  private stopped = false;
  private paused = false;
  private flushing = 0;
  private keepalive = false;
  private keepaliveBytes = 0;
  private confirmed = 0;
  private rejected = 0;
  private dropped = 0;
  private bytes = 0;
  private changeListeners = new Set<() => void>();
  readonly maxSpans: number;
  readonly maxBytes: number;
  private readonly interval: number;
  private effectiveBatchSpans: number;
  constructor(private readonly config: BrowserExportConfig) {
    this.maxSpans = bound(config.batch?.maxSpans, 32, 1, 256);
    this.effectiveBatchSpans = this.maxSpans;
    this.maxBytes = bound(config.batch?.maxBytes, 256 * 1024, 1024, 256 * 1024);
    this.interval = bound(config.batch?.flushIntervalMs, 2000, 10, 60_000);
  }
  onStart(_span: Span, _parentContext: Context): void {}
  onEnd(span: ReadableSpan): void {
    if (this.stopped || this.paused) {
      this.drop("inactive");
      return;
    }
    let size: number;
    try {
      size = serialize([span]).byteLength * 3 + 512;
    } catch {
      this.drop("serialization");
      return;
    }
    const maxQueueSpans = bound(this.config.queue?.maxSpans, 2048, 1, 65536);
    const maxQueueBytes = bound(
      this.config.queue?.maxBytes,
      4 * 1024 * 1024,
      1024,
      16 * 1024 * 1024,
    );
    const priority =
      span.attributes["agent.span.type"] === "agent.run" ||
      span.status.code === 2;
    while (
      this.bytes + size > maxQueueBytes ||
      this.queue.length + this.inFlight.size >= maxQueueSpans
    ) {
      const index = this.queue.findIndex((item) => !item.priority);
      if (index < 0) {
        this.drop("queue_full");
        return;
      }
      this.remove(this.queue.splice(index, 1)[0]!);
      this.drop("queue_evicted");
    }
    if (!reserveMemory(size)) {
      this.drop("memory_budget");
      return;
    }
    this.queue.push({
      span,
      bytes: size,
      created: Date.now(),
      attempts: 0,
      ready: Date.now(),
      priority,
    });
    this.bytes += size;
    recordTelemetryHealth("queuedSpans");
    recordTelemetryHealth("queuedBytes", size);
    if (this.queue.length >= this.maxSpans || this.flushing > 0) this.pump();
    else this.schedule(this.interval);
  }
  private schedule(delay: number): void {
    if (this.stopped || this.paused) return;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.pump();
    }, delay);
  }
  private pump(): void {
    if (this.stopped || this.paused) return;
    while (this.active < 2) {
      const now = Date.now();
      this.queue.sort(
        (a, b) =>
          Number(b.priority) - Number(a.priority) || a.created - b.created,
      );
      const selected: Item[] = [];
      const limit = this.keepalive
        ? Math.min(
            this.maxBytes,
            bound(this.config.keepaliveBudgetBytes, 48 * 1024, 0, 48 * 1024) -
              this.keepaliveBytes,
          )
        : this.maxBytes;
      for (const item of [...this.queue]) {
        if (now - item.created >= 60_000) {
          this.queue.splice(this.queue.indexOf(item), 1);
          this.remove(item);
          this.drop("expired");
          continue;
        }
        if (item.ready > now) continue;
        if (selected.length >= this.effectiveBatchSpans) break;
        const body = serialize([...selected, item].map((entry) => entry.span));
        if (body.byteLength > limit) {
          if (selected.length === 0 && !this.keepalive) {
            this.queue.splice(this.queue.indexOf(item), 1);
            this.remove(item);
            this.drop("oversize");
          }
          continue;
        }
        selected.push(item);
      }
      if (selected.length === 0) break;
      for (const item of selected) {
        this.queue.splice(this.queue.indexOf(item), 1);
        this.inFlight.add(item);
      }
      this.active += 1;
      void this.send(selected, this.keepalive).finally(() => {
        this.active -= 1;
        for (const item of selected) this.inFlight.delete(item);
        this.changed();
        this.pump();
      });
    }
    if (this.queue.length > 0 && !this.keepalive && this.active < 2) {
      const next = Math.min(
        ...this.queue.map((item) =>
          Math.min(item.ready, item.created + 60_000),
        ),
      );
      this.schedule(Math.max(10, next - Date.now()));
    }
  }
  private async send(items: Item[], keepalive: boolean): Promise<void> {
    const body = serialize(items.map((item) => item.span));
    if (keepalive) this.keepaliveBytes += body.byteLength;
    const controller = new AbortController();
    this.controllers.add(controller);
    const timer = setTimeout(
      () => controller.abort(),
      Math.max(
        1,
        Math.min(
          bound(this.config.requestTimeoutMs, 10_000, 10, 30_000),
          60_000 -
            (Date.now() - Math.min(...items.map((item) => item.created))),
        ),
      ),
    );
    let retryAfter = 0;
    let retryable = true;
    try {
      const response = await fetch(this.config.endpoint, {
        method: "POST",
        credentials: "omit",
        keepalive,
        body: body as BodyInit,
        headers: {
          "content-type": "application/x-protobuf",
          authorization: `Bearer ${this.config.browserKey}`,
        },
        signal: controller.signal,
      });
      if (response.ok) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        const result =
          bytes.length === 0
            ? undefined
            : ProtobufTraceSerializer.deserializeResponse(bytes);
        const reported = Number(result?.partialSuccess?.rejectedSpans ?? 0);
        if (!Number.isFinite(reported))
          throw new Error("Invalid OTLP response");
        const rejected = Math.min(
          items.length,
          Math.max(0, Math.floor(reported)),
        );
        this.rejected += rejected;
        this.confirmed += items.length - rejected;
        recordTelemetryHealth("partialRejectedSpans", rejected);
        for (const item of items) this.remove(item);
        return;
      }
      if (response.status === 401 || response.status === 403) {
        this.paused = true;
        recordTelemetryHealth("authFailures");
        for (const queued of this.queue.splice(0)) {
          this.remove(queued);
          this.drop("authentication");
        }
      }
      if (response.status === 413 && items.length > 1) {
        this.effectiveBatchSpans = Math.max(1, Math.floor(items.length / 2));
        for (let index = 0; index < items.length; index++) {
          const item = items[index]!;
          if (item.attempts >= 3 || this.stopped) {
            this.remove(item);
            this.drop("retry_exhausted");
            continue;
          }
          item.attempts++;
          item.ready = Date.now() + index * 20;
          this.queue.push(item);
        }
        recordTelemetryHealth("retries");
        return;
      }
      retryable =
        response.status === 429 ||
        response.status === 408 ||
        response.status >= 500;
      const header = response.headers.get("retry-after");
      if (header !== null)
        retryAfter = /^\d+(\.\d+)?$/.test(header)
          ? Number(header) * 1000
          : Math.max(0, Date.parse(header) - Date.now());
    } catch {
      /* Network failures and timeouts share the retry budget. */
    } finally {
      clearTimeout(timer);
      this.controllers.delete(controller);
      if (keepalive) this.keepaliveBytes -= body.byteLength;
    }
    recordTelemetryHealth("exportFailures");
    for (const item of items) {
      if (
        !retryable ||
        this.stopped ||
        this.paused ||
        item.attempts >= 3 ||
        Date.now() - item.created >= 60_000
      ) {
        this.remove(item);
        this.drop(this.paused ? "authentication" : "retry_exhausted");
      } else {
        item.attempts++;
        item.ready =
          Date.now() +
          Math.max(
            retryAfter,
            Math.min(8000, 250 * 2 ** item.attempts) *
              (0.75 + Math.random() * 0.5),
          );
        this.queue.push(item);
        recordTelemetryHealth("retries");
      }
    }
  }
  private remove(item: Item): void {
    this.bytes -= item.bytes;
    releaseMemory(item.bytes);
    recordTelemetryHealth("queuedBytes", -item.bytes);
    recordTelemetryHealth("queuedSpans", -1);
    this.changed();
  }
  private drop(reason: string): void {
    this.dropped++;
    recordDrop(reason);
    this.changed();
  }
  private changed(): void {
    for (const listener of [...this.changeListeners]) listener();
  }
  totals(): Omit<FlushResult, "pending"> {
    return {
      confirmed: this.confirmed,
      rejected: this.rejected,
      dropped: this.dropped,
    };
  }
  async flush(options: FlushOptions = {}): Promise<FlushResult> {
    const snapshot = new Set([...this.queue, ...this.inFlight]);
    const initial = {
      confirmed: this.confirmed,
      rejected: this.rejected,
      dropped: this.dropped,
    };
    this.flushing++;
    if (options.keepalive) this.keepalive = true;
    this.pump();
    await new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout>;
      const done = () => {
        if (
          ![...snapshot].some(
            (item) => this.queue.includes(item) || this.inFlight.has(item),
          ) ||
          this.stopped ||
          this.paused
        ) {
          clearTimeout(timer);
          this.changeListeners.delete(done);
          resolve();
        }
      };
      timer = setTimeout(() => {
        this.changeListeners.delete(done);
        resolve();
      }, options.timeoutMs ?? 10_000);
      this.changeListeners.add(done);
      done();
    });
    this.flushing--;
    if (this.flushing === 0) this.keepalive = false;
    return {
      confirmed: this.confirmed - initial.confirmed,
      rejected: this.rejected - initial.rejected,
      dropped: this.dropped - initial.dropped,
      pending: [...snapshot].filter(
        (item) => this.queue.includes(item) || this.inFlight.has(item),
      ).length,
    };
  }
  async forceFlush(): Promise<void> {
    await this.flush();
  }
  async shutdown(): Promise<void> {
    this.stopped = true;
    if (this.timer !== undefined) clearTimeout(this.timer);
    for (const controller of this.controllers) controller.abort();
    for (const item of this.queue.splice(0)) {
      this.remove(item);
      this.drop("shutdown");
    }
    this.changed();
    // In-flight fetches settle through their abort signal; no retry is scheduled after this point.
    while (this.active > 0)
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}
function serialize(spans: ReadableSpan[]): Uint8Array {
  const body = ProtobufTraceSerializer.serializeRequest(spans);
  if (body === undefined) throw new Error("OTLP serialization failed");
  return body;
}
function bound(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  return Number.isFinite(value)
    ? Math.max(min, Math.min(max, Math.floor(value!)))
    : fallback;
}
