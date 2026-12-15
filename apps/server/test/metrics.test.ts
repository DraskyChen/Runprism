import type {
  MetricQualityRow,
  MetricRollupRow,
} from "@runprism/metrics";
import { describe, expect, it } from "vitest";

import {
  createMetricsService,
  InvalidMetricsQueryError,
} from "../src/application/metrics.js";

describe("metrics service", () => {
  it("returns bucket-aligned summaries and series", async () => {
    const metrics = createMetricsService(
      {
        async load() {
          return {
            rows: [
              row({
                bucketStart: new Date("2026-11-22T00:00:00.000Z"),
                traceCount: 2,
                successCount: 1,
                failedCount: 1,
              }),
              row({
                bucketStart: new Date("2026-11-22T01:00:00.000Z"),
                model: "deepseek-v4-pro",
                traceCount: 1,
                successCount: 1,
                failedCount: 0,
              }),
            ],
            qualityRows: [
              qualityRow({
                traceCount: 2,
                negativeFeedbackTraceCount: 1,
                onlineEvaluationCount: 2,
                passedEvaluationCount: 1,
                scoreCount: 2,
                scoreSum: 1.2,
              }),
              qualityRow({
                bucketStart: new Date("2026-11-22T01:00:00.000Z"),
                model: "deepseek-v4-pro",
                traceCount: 1,
                onlineEvaluationCount: 1,
                passedEvaluationCount: 1,
                scoreCount: 1,
                scoreSum: 0.9,
              }),
            ],
            dataThrough: new Date("2026-11-22T02:00:00.000Z"),
          };
        },
      },
      { now: () => new Date("2026-11-22T01:20:00.000Z") },
    );

    const response = await metrics.overview({
      startedAfter: "2026-11-22T00:00:00.000Z",
      startedBefore: "2026-11-22T01:20:00.000Z",
    });

    expect(response.scope).toMatchObject({
      startedAfter: "2026-11-22T00:00:00.000Z",
      startedBefore: "2026-11-22T02:00:00.000Z",
      granularity: "hour",
      dataThrough: "2026-11-22T02:00:00.000Z",
    });
    expect(response.summary.traceCount).toBe(3);
    expect(response.summary.successRate).toBeCloseTo(2 / 3);
    expect(response.summary.negativeFeedbackRate).toBeCloseTo(1 / 3);
    expect(response.summary.onlineEvaluationPassRate).toBeCloseTo(2 / 3);
    expect(response.summary.averageScore).toBeCloseTo(0.7);
    expect(response.series).toHaveLength(2);
  });

  it("groups a selected dimension and sorts by trace count", async () => {
    const metrics = createMetricsService({
      async load() {
        return {
          rows: [
            row({ model: "small", traceCount: 1 }),
            row({ model: "large", traceCount: 3 }),
          ],
            qualityRows: [
              qualityRow({
                model: "small",
                traceCount: 1,
                negativeFeedbackTraceCount: 1,
                onlineEvaluationCount: 1,
                scoreCount: 1,
                scoreSum: 0.2,
              }),
              qualityRow({
                model: "large",
                traceCount: 3,
                onlineEvaluationCount: 3,
                passedEvaluationCount: 2,
                scoreCount: 3,
                scoreSum: 2.4,
              }),
            ],
          dataThrough: null,
        };
      },
    });

    const response = await metrics.breakdown({
      startedAfter: "2026-11-22T00:00:00.000Z",
      startedBefore: "2026-11-22T01:00:00.000Z",
      dimension: "model",
    });

    expect(response.items.map((item) => item.value)).toEqual([
      "large",
      "small",
    ]);
    expect(response.items[0]?.traceShare).toBe(0.75);
    expect(response.items[0]?.onlineEvaluationPassRate).toBeCloseTo(2 / 3);
    expect(response.items[0]?.averageScore).toBeCloseTo(0.8);
  });

  it("rejects invalid ranges and dimensions", async () => {
    const metrics = createMetricsService({
      load: async () => ({ rows: [], qualityRows: [], dataThrough: null }),
    });

    await expect(
      metrics.overview({
        startedAfter: "2026-11-22T02:00:00.000Z",
        startedBefore: "2026-11-22T01:00:00.000Z",
      }),
    ).rejects.toBeInstanceOf(InvalidMetricsQueryError);

    await expect(
      metrics.breakdown({
        dimension: "invalid" as "app",
      }),
    ).rejects.toBeInstanceOf(InvalidMetricsQueryError);
  });

  it("reports unpriced LLM calls and per-evaluator online quality", async () => {
    const metrics = createMetricsService(
      {
        async load() {
          return {
            rows: [
              row({
                traceCount: 10,
                successCount: 8,
                failedCount: 2,
                costMicros: 0,
              }),
            ],
            qualityRows: [
              qualityRow({
                traceCount: 10,
                onlineEvaluationCount: 6,
                passedEvaluationCount: 4,
                scoreCount: 6,
                scoreSum: 4.5,
              }),
            ],
            dataThrough: new Date("2026-11-22T01:00:00.000Z"),
            unpricedLlmCallCount: 4,
            evaluatorQualityRows: [
              {
                evaluatorVersionId: "ev-1",
                evaluatorName: "answer-quality",
                evaluatorVersion: 2,
                evaluatedTraceCount: 5,
                scoredCount: 5,
                passedCount: 4,
                failedCount: 1,
                unscorableCount: 0,
                scoreCount: 5,
                scoreSum: 4.0,
              },
              {
                evaluatorVersionId: "ev-2",
                evaluatorName: "tool-policy",
                evaluatorVersion: 1,
                evaluatedTraceCount: 4,
                scoredCount: 2,
                passedCount: 0,
                failedCount: 2,
                unscorableCount: 2,
                scoreCount: 2,
                scoreSum: 0.5,
              },
            ],
          };
        },
      },
      { now: () => new Date("2026-11-22T01:00:00.000Z") },
    );

    const response = await metrics.overview({
      startedAfter: "2026-11-22T00:00:00.000Z",
      startedBefore: "2026-11-22T01:00:00.000Z",
    });

    expect(response.unpricedLlmCallCount).toBe(4);
    expect(response.evaluatorQuality).toEqual([
      {
        evaluatorVersionId: "ev-2",
        evaluatorName: "tool-policy",
        evaluatorVersion: 1,
        evaluatedTraceCount: 4,
        scoredCount: 2,
        passedCount: 0,
        failedCount: 2,
        unscorableCount: 2,
        passRate: 0,
        averageScore: 0.25,
        sampleCoverage: 0.4,
      },
      {
        evaluatorVersionId: "ev-1",
        evaluatorName: "answer-quality",
        evaluatorVersion: 2,
        evaluatedTraceCount: 5,
        scoredCount: 5,
        passedCount: 4,
        failedCount: 1,
        unscorableCount: 0,
        passRate: 0.8,
        averageScore: 0.8,
        sampleCoverage: 0.5,
      },
    ]);
  });
});

function qualityRow(
  overrides: Partial<MetricQualityRow> = {},
): MetricQualityRow {
  return {
    bucketStart: new Date("2026-11-22T00:00:00.000Z"),
    appName: "agent",
    environment: "prod",
    taskType: "support",
    model: "deepseek-flash",
    promptVersion: "v1",
    serviceVersion: "1.0.0",
    traceCount: 1,
    negativeFeedbackTraceCount: 0,
    onlineEvaluationCount: 0,
    passedEvaluationCount: 0,
    scoreCount: 0,
    scoreSum: 0,
    ...overrides,
  };
}

function row(overrides: Partial<MetricRollupRow> = {}): MetricRollupRow {
  return {
    bucketStart: new Date("2026-11-22T00:00:00.000Z"),
    appName: "agent",
    environment: "prod",
    taskType: "support",
    model: "deepseek-flash",
    promptVersion: "v1",
    serviceVersion: "1.0.0",
    runStatus: "success",
    traceCount: 1,
    successCount: 1,
    failedCount: 0,
    partialCount: 0,
    cancelledCount: 0,
    timeoutCount: 0,
    unknownCount: 0,
    costMicros: 100,
    inputTokens: 10,
    outputTokens: 20,
    toolCallCount: 1,
    toolTraceCount: 1,
    toolErrorTraceCount: 0,
    durationCount: 1,
    latencyLe50: 0,
    latencyLe100: 1,
    latencyLe250: 1,
    latencyLe500: 1,
    latencyLe1000: 1,
    latencyLe2000: 1,
    latencyLe5000: 1,
    latencyLe10000: 1,
    latencyLe30000: 1,
    latencyLe60000: 1,
    ...overrides,
  };
}
