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
});
