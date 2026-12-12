import { describe, expect, it } from "vitest";

import {
  RuleEvaluationUnscorableError,
  evaluateRule,
} from "../src/index.js";

describe("rule evaluation", () => {
  it("evaluates deterministic output comparators", () => {
    expect(
      evaluateRule(
        {
          name: "exact",
          version: 1,
          kind: "exact",
          config: { ignoreCase: true },
        },
        {
          expectedOutput: "Refund Approved",
          candidateOutput: "refund approved",
          latencyMs: 100,
          costMicros: 50,
          toolErrorCount: 0,
        },
      ),
    ).toMatchObject({ score: 1, pass: true });

    expect(
      evaluateRule(
        {
          name: "contains",
          version: 1,
          kind: "contains",
          config: { value: "approved" },
        },
        {
          expectedOutput: null,
          candidateOutput: "The refund was approved.",
          latencyMs: 100,
          costMicros: 50,
          toolErrorCount: 0,
        },
      ),
    ).toMatchObject({ score: 1, pass: true });

    expect(
      evaluateRule(
        {
          name: "regex",
          version: 1,
          kind: "regex",
          config: { pattern: "^\\{.*\\}$" },
        },
        {
          expectedOutput: null,
          candidateOutput: '{"status":"ok"}',
          latencyMs: 100,
          costMicros: 50,
          toolErrorCount: 0,
        },
      ),
    ).toMatchObject({ score: 1, pass: true });

    expect(
      evaluateRule(
        {
          name: "json",
          version: 1,
          kind: "json_valid",
          config: {},
        },
        {
          expectedOutput: null,
          candidateOutput: '{"status":"ok"}',
          latencyMs: 100,
          costMicros: 50,
          toolErrorCount: 0,
        },
      ),
    ).toMatchObject({ score: 1, pass: true });
  });

  it("evaluates trace metrics and rejects missing metrics", () => {
    expect(
      evaluateRule(
        {
          name: "latency",
          version: 1,
          kind: "max_latency_ms",
          config: { value: 500 },
        },
        {
          expectedOutput: null,
          candidateOutput: null,
          latencyMs: 250,
          costMicros: 50,
          toolErrorCount: 0,
        },
      ),
    ).toMatchObject({ score: 1, pass: true });

    expect(() =>
      evaluateRule(
        {
          name: "latency",
          version: 1,
          kind: "max_latency_ms",
          config: { value: 500 },
        },
        {
          expectedOutput: null,
          candidateOutput: null,
          latencyMs: null,
          costMicros: 50,
          toolErrorCount: 0,
        },
      ),
    ).toThrow(RuleEvaluationUnscorableError);
  });

  it("evaluates tool trajectory rules", () => {
    const trajectory = [
      {
        toolName: "search_orders",
        toolType: "function",
        argumentsSummary: '{"orderId":"123"}',
        resultSummary: "found",
        status: "OK" as const,
        errorType: null,
        durationMs: 20,
      },
      {
        toolName: "search_orders",
        toolType: "function",
        argumentsSummary: '{"orderId":"123"}',
        resultSummary: "found",
        status: "OK" as const,
        errorType: null,
        durationMs: 22,
      },
      {
        toolName: "refund_order",
        toolType: "function",
        argumentsSummary: '{"orderId":"123"}',
        resultSummary: null,
        status: "ERROR" as const,
        errorType: "TimeoutError",
        durationMs: 30,
      },
    ];
    const input = {
      expectedOutput: null,
      candidateOutput: null,
      latencyMs: 100,
      costMicros: 20,
      toolErrorCount: 1,
      stepCount: 5,
      trajectory,
    };

    expect(
      evaluateRule(
        {
          name: "must-refund",
          version: 1,
          kind: "required_tool",
          config: { toolName: "refund_order" },
        },
        input,
      ),
    ).toMatchObject({ score: 1, pass: true });
    expect(
      evaluateRule(
        {
          name: "no-danger",
          version: 1,
          kind: "forbidden_tool",
          config: { toolName: "delete_account" },
        },
        input,
      ),
    ).toMatchObject({ score: 1, pass: true });
    expect(
      evaluateRule(
        {
          name: "step-limit",
          version: 1,
          kind: "max_steps",
          config: { value: 4 },
        },
        input,
      ),
    ).toMatchObject({ score: 0, pass: false });
    expect(
      evaluateRule(
        {
          name: "repeat-limit",
          version: 1,
          kind: "max_duplicate_tool_calls",
          config: { maxRepeats: 1, toolName: "search_orders" },
        },
        input,
      ),
    ).toMatchObject({ score: 0, pass: false });
  });
});
