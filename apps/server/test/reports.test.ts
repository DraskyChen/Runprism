import { describe, expect, it } from "vitest";
import {
  evaluateReleaseReport,
  renderReleaseReportMarkdown,
  type ReleaseExperimentInput,
} from "@runprism/contracts";

function makeExperiment(
  overrides: Partial<ReleaseExperimentInput> = {},
): ReleaseExperimentInput {
  return {
    experimentId: "00000000-0000-4000-8000-000000000001",
    name: "baseline-v1",
    datasetId: "00000000-0000-4000-8000-000000000100",
    datasetName: "Support Regression",
    datasetRevisionId: "00000000-0000-4000-8000-000000000201",
    datasetRevision: 1,
    candidateAppName: "support-agent",
    candidateServiceVersion: "v1.0.0",
    candidatePromptVersion: "p1",
    candidateEnvironment: "staging",
    status: "completed",
    promptSnapshot: {
      name: "support-system",
      content: "You are a helpful support agent.",
      contentHash: "hash-v1",
    },
    evaluations: [
      {
        evaluatorId: "ev-rule-v1",
        evaluatorName: "tool-success",
        evaluatorVersion: 1,
        averageScore: 1,
        scoredCases: 2,
        passedCases: 2,
        totalCases: 2,
        averageCostMicros: 1200,
        p95LatencyMs: 420,
        cases: [
          {
            caseId: "case-1",
            traceId: "trace-b1",
            status: "completed",
            score: 1,
            passed: true,
            reason: "ok",
          },
          {
            caseId: "case-2",
            traceId: "trace-b2",
            status: "completed",
            score: 1,
            passed: true,
            reason: "ok",
          },
        ],
      },
    ],
    ...overrides,
  };
}

describe("evaluateReleaseReport (5 mandatory Stage 3 gate test cases)", () => {
  it("Case 1: returns Passed when all required results are complete and meet thresholds", () => {
    const baseline = makeExperiment();
    const candidate = makeExperiment({
      experimentId: "00000000-0000-4000-8000-000000000002",
      name: "candidate-v2",
      candidateServiceVersion: "v1.1.0",
    });

    const report = evaluateReleaseReport({
      baseline,
      candidate,
      datasetCaseIds: ["case-1", "case-2"],
      policy: {
        maxScoreDrop: 0.05,
        maxPassRateDrop: 0.05,
        maxRegressions: 0,
        minCoverage: 1.0,
        enforcementMode: "enforce",
      },
    });

    expect(report.verdict).toBe("passed");
    expect(report.blockers).toHaveLength(0);
    expect(report.gaps).toHaveLength(0);
    expect(report.metrics.effectiveCoverage).toBe(1);
    expect(report.metrics.regressedCaseCount).toBe(0);
    expect(report.metrics.regressedPairCount).toBe(0);
  });

  it("Case 2: returns Blocked with 1 regressed case and 2 regressed pairs when 2 evaluators flip pass -> fail on same case", () => {
    const baseline = makeExperiment({
      evaluations: [
        {
          evaluatorId: "ev-a-v1",
          evaluatorName: "accuracy",
          evaluatorVersion: 1,
          averageScore: 1,
          scoredCases: 1,
          passedCases: 1,
          totalCases: 1,
          cases: [
            {
              caseId: "case-1",
              traceId: "trace-b1",
              status: "completed",
              score: 1,
              passed: true,
              reason: "ok",
            },
          ],
        },
        {
          evaluatorId: "ev-b-v1",
          evaluatorName: "policy",
          evaluatorVersion: 1,
          averageScore: 1,
          scoredCases: 1,
          passedCases: 1,
          totalCases: 1,
          cases: [
            {
              caseId: "case-1",
              traceId: "trace-b1",
              status: "completed",
              score: 1,
              passed: true,
              reason: "ok",
            },
          ],
        },
      ],
    });
    const candidate = makeExperiment({
      experimentId: "00000000-0000-4000-8000-000000000002",
      name: "candidate-v2",
      evaluations: [
        {
          evaluatorId: "ev-a-v1",
          evaluatorName: "accuracy",
          evaluatorVersion: 1,
          averageScore: 0,
          scoredCases: 1,
          passedCases: 0,
          totalCases: 1,
          cases: [
            {
              caseId: "case-1",
              traceId: "trace-c1",
              status: "completed",
              score: 0,
              passed: false,
              reason: "wrong refund amount",
            },
          ],
        },
        {
          evaluatorId: "ev-b-v1",
          evaluatorName: "policy",
          evaluatorVersion: 1,
          averageScore: 0,
          scoredCases: 1,
          passedCases: 0,
          totalCases: 1,
          cases: [
            {
              caseId: "case-1",
              traceId: "trace-c1",
              status: "completed",
              score: 0,
              passed: false,
              reason: "skipped order check",
            },
          ],
        },
      ],
    });

    const report = evaluateReleaseReport({
      baseline,
      candidate,
      datasetCaseIds: ["case-1"],
      policy: { maxRegressions: 0 },
    });

    expect(report.verdict).toBe("blocked");
    expect(report.metrics.regressedCaseCount).toBe(1);
    expect(report.metrics.regressedPairCount).toBe(2);
  });

  it("Case 3: returns Blocked AND preserves missing gaps when a critical case fails while another case is missing", () => {
    const baseline = makeExperiment();
    const candidate = makeExperiment({
      experimentId: "00000000-0000-4000-8000-000000000002",
      name: "candidate-v2",
      evaluations: [
        {
          evaluatorId: "ev-rule-v1",
          evaluatorName: "tool-success",
          evaluatorVersion: 1,
          averageScore: 0,
          scoredCases: 1,
          passedCases: 0,
          totalCases: 2,
          cases: [
            {
              caseId: "case-1",
              traceId: "trace-c1",
              status: "completed",
              score: 0,
              passed: false,
              reason: "critical timeout",
            },
            {
              caseId: "case-2",
              traceId: null,
              status: "missing",
              score: null,
              passed: null,
              reason: "candidate trace not found",
            },
          ],
        },
      ],
    });

    const report = evaluateReleaseReport({
      baseline,
      candidate,
      datasetCaseIds: ["case-1", "case-2"],
      policy: {
        criticalCaseIds: ["case-1"],
        maxRegressions: 5,
        maxScoreDrop: 1,
        maxPassRateDrop: 1,
      },
    });

    expect(report.verdict).toBe("blocked");
    expect(
      report.blockers.some((b) => b.code === "critical_case_failed"),
    ).toBe(true);
    expect(report.gaps.some((g) => g.code === "missing_results")).toBe(true);
    expect(report.metrics.missingPairCount).toBe(1);
  });

  it("Case 4: returns Needs review for no baseline, dataset revision mismatch, and evaluator version mismatch", () => {
    const baseline = makeExperiment();
    const candidate = makeExperiment({
      experimentId: "00000000-0000-4000-8000-000000000002",
      name: "candidate-v2",
    });

    // 4a. No baseline
    const noBaseline = evaluateReleaseReport({
      baseline: null,
      candidate,
      datasetCaseIds: ["case-1", "case-2"],
    });
    expect(noBaseline.verdict).toBe("needs_review");
    expect(noBaseline.gaps.some((g) => g.code === "missing_baseline")).toBe(
      true,
    );

    // 4b. Revision mismatch (no cross-revision delta!)
    const revisionMismatch = evaluateReleaseReport({
      baseline,
      candidate: makeExperiment({
        experimentId: "00000000-0000-4000-8000-000000000002",
        datasetRevisionId: "00000000-0000-4000-8000-000000000202",
        datasetRevision: 2,
      }),
      datasetCaseIds: ["case-1", "case-2"],
    });
    expect(revisionMismatch.verdict).toBe("needs_review");
    expect(revisionMismatch.datasetRevisionMismatch).toBe(true);
    expect(revisionMismatch.evaluators[0]?.meanDelta).toBeNull();
    expect(revisionMismatch.evaluators[0]?.passRateDelta).toBeNull();

    // 4c. Evaluator version mismatch
    const versionMismatch = evaluateReleaseReport({
      baseline,
      candidate: makeExperiment({
        experimentId: "00000000-0000-4000-8000-000000000002",
        evaluations: [
          {
            ...candidate.evaluations[0]!,
            evaluatorId: "ev-rule-v2",
            evaluatorVersion: 2,
          },
        ],
      }),
      datasetCaseIds: ["case-1", "case-2"],
    });
    expect(versionMismatch.verdict).toBe("needs_review");
    expect(
      versionMismatch.gaps.some(
        (g) => g.code === "evaluator_version_mismatch",
      ),
    ).toBe(true);
    expect(versionMismatch.evaluators[0]?.versionMismatch).toBe(true);
  });

  it("Case 5: returns Needs review for partial missing/errored results without counting them as regressions", () => {
    const baseline = makeExperiment();
    const candidate = makeExperiment({
      experimentId: "00000000-0000-4000-8000-000000000002",
      evaluations: [
        {
          evaluatorId: "ev-rule-v1",
          evaluatorName: "tool-success",
          evaluatorVersion: 1,
          averageScore: 1,
          scoredCases: 1,
          passedCases: 1,
          totalCases: 2,
          cases: [
            {
              caseId: "case-1",
              traceId: "trace-c1",
              status: "completed",
              score: 1,
              passed: true,
              reason: "ok",
            },
            {
              caseId: "case-2",
              traceId: "trace-c2",
              status: "unscorable",
              score: null,
              passed: null,
              reason: "judge timed out",
            },
          ],
        },
      ],
    });

    const report = evaluateReleaseReport({
      baseline,
      candidate,
      datasetCaseIds: ["case-1", "case-2"],
    });

    expect(report.verdict).toBe("needs_review");
    expect(report.metrics.regressedCaseCount).toBe(0);
    expect(report.metrics.regressedPairCount).toBe(0);
    expect(report.metrics.missingPairCount).toBe(1);
    expect(report.metrics.effectiveCoverage).toBe(0.5);
  });

  it("classifies a case with both improvement and regression as regressed in summary while keeping all pairs", () => {
    const baseline = makeExperiment({
      evaluations: [
        {
          evaluatorId: "ev-a-v1",
          evaluatorName: "accuracy",
          evaluatorVersion: 1,
          averageScore: 1,
          scoredCases: 1,
          passedCases: 1,
          totalCases: 1,
          cases: [
            {
              caseId: "case-1",
              traceId: "trace-b1",
              status: "completed",
              score: 1,
              passed: true,
              reason: "ok",
            },
          ],
        },
        {
          evaluatorId: "ev-b-v1",
          evaluatorName: "tone",
          evaluatorVersion: 1,
          averageScore: 0,
          scoredCases: 1,
          passedCases: 0,
          totalCases: 1,
          cases: [
            {
              caseId: "case-1",
              traceId: "trace-b1",
              status: "completed",
              score: 0,
              passed: false,
              reason: "too terse",
            },
          ],
        },
      ],
    });
    const candidate = makeExperiment({
      experimentId: "00000000-0000-4000-8000-000000000002",
      evaluations: [
        {
          evaluatorId: "ev-a-v1",
          evaluatorName: "accuracy",
          evaluatorVersion: 1,
          averageScore: 0,
          scoredCases: 1,
          passedCases: 0,
          totalCases: 1,
          cases: [
            {
              caseId: "case-1",
              traceId: "trace-c1",
              status: "completed",
              score: 0,
              passed: false,
              reason: "wrong answer",
            },
          ],
        },
        {
          evaluatorId: "ev-b-v1",
          evaluatorName: "tone",
          evaluatorVersion: 1,
          averageScore: 1,
          scoredCases: 1,
          passedCases: 1,
          totalCases: 1,
          cases: [
            {
              caseId: "case-1",
              traceId: "trace-c1",
              status: "completed",
              score: 1,
              passed: true,
              reason: "friendly",
            },
          ],
        },
      ],
    });

    const report = evaluateReleaseReport({
      baseline,
      candidate,
      datasetCaseIds: ["case-1"],
    });

    expect(report.cases[0]?.category).toBe("regressed");
    expect(report.cases[0]?.regressedCount).toBe(1);
    expect(report.cases[0]?.improvedCount).toBe(1);
    expect(report.cases[0]?.pairs).toHaveLength(2);

    const md = renderReleaseReportMarkdown({
      reportId: "00000000-0000-4000-8000-000000000999",
      projectId: "00000000-0000-4000-8000-000000000001",
      title: "v2 vs v1",
      baselineName: "baseline-v1",
      candidateName: "candidate-v2",
      datasetLabel: "Support Regression · r1",
      baseUrl: "http://localhost:3000",
      report,
    });
    expect(md).toContain("reportId=00000000-0000-4000-8000-000000000999");
    expect(md).toContain("1 case(s) · 1 result pair(s)");
  });
});
