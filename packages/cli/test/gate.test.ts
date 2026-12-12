import { describe, expect, it } from "vitest";

import {
  evaluateExperimentGate,
  renderGateMarkdown,
  type ExperimentComparisonData,
} from "../src/gate.js";

const comparison: ExperimentComparisonData = {
  experiments: [
    {
      experimentId: "baseline",
      name: "Baseline",
      datasetRevisionId: "revision-1",
    },
    {
      experimentId: "candidate",
      name: "Candidate",
      datasetRevisionId: "revision-1",
    },
  ],
  scores: [
    {
      name: "quality",
      experimentMeans: [0.8, 0.77],
      experimentPassRates: [0.9, 0.85],
      deltas: [null, -0.03],
    },
  ],
  cases: [
    {
      caseId: "case-1",
      results: [
        {
          experimentId: "baseline",
          evaluatorName: "quality",
          traceId: "trace-baseline",
          status: "completed",
          score: 1,
          passed: true,
          reason: null,
        },
        {
          experimentId: "candidate",
          evaluatorName: "quality",
          traceId: "trace-candidate",
          status: "completed",
          score: 0.5,
          passed: false,
          reason: "Missing evidence",
        },
      ],
    },
  ],
};

describe("experiment gate", () => {
  it("allows jitter inside the configured threshold", () => {
    const report = evaluateExperimentGate(
      comparison,
      "baseline",
      "candidate",
      {
        maxScoreDrop: 0.05,
        maxPassRateDrop: 0.1,
        maxRegressions: 1,
      },
    );

    expect(report.passed).toBe(true);
    expect(report.regressions).toHaveLength(1);
  });

  it("fails on score, pass-rate, and case regressions", () => {
    const report = evaluateExperimentGate(
      comparison,
      "baseline",
      "candidate",
      {
        maxScoreDrop: 0.01,
        maxPassRateDrop: 0.02,
        maxRegressions: 0,
      },
    );

    expect(report.passed).toBe(false);
    expect(report.reasons).toEqual([
      "quality mean dropped by 0.030",
      "quality pass rate dropped by 0.050",
      "1 case/evaluator results regressed (maximum 0)",
    ]);
    const markdown = renderGateMarkdown(report, {
      baselineName: "Baseline",
      candidateName: "Candidate",
      baseUrl: "http://runprism.test",
    });
    expect(markdown).toContain("Runprism regression gate: Failed");
    expect(markdown).toContain(
      "http://runprism.test/console?view=traces&traceId=trace-candidate",
    );
    expect(markdown).not.toContain("Missing evidence");
  });

  it("fails when the candidate has no scored results", () => {
    const report = evaluateExperimentGate(
      {
        ...comparison,
        scores: [
          {
            name: "quality",
            experimentMeans: [0.8, null],
            experimentPassRates: [0.9, null],
            deltas: [null, null],
          },
        ],
      },
      "baseline",
      "candidate",
      {
        maxScoreDrop: 0.05,
        maxPassRateDrop: 0.05,
        maxRegressions: 0,
      },
    );

    expect(report.passed).toBe(false);
    expect(report.reasons).toContain(
      "The candidate experiment has no scored evaluator results",
    );
  });
});
