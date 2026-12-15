export type ReleaseVerdict = "passed" | "needs_review" | "blocked";
export type ReleaseEnforcementMode = "observe" | "enforce";

export type ReleaseGapCode =
  | "missing_baseline"
  | "dataset_revision_mismatch"
  | "evaluator_version_mismatch"
  | "missing_results"
  | "insufficient_coverage"
  | "no_comparable_results";

export type ReleaseBlockerCode =
  | "critical_case_failed"
  | "regressions_exceeded"
  | "score_drop_exceeded"
  | "pass_rate_drop_exceeded";

export type ReleasePairStatus =
  | "regressed"
  | "improved"
  | "unchanged_pass"
  | "unchanged_fail"
  | "missing";

export type ReleaseCaseCategory =
  | "regressed"
  | "missing"
  | "improved"
  | "unchanged";

export interface ReleaseGatePolicySnapshot {
  maxScoreDrop: number;
  maxPassRateDrop: number;
  maxRegressions: number;
  minCoverage: number;
  criticalCaseIds: string[];
  requiredEvaluators: string[];
  enforcementMode: ReleaseEnforcementMode;
}

export const DEFAULT_RELEASE_GATE_POLICY: ReleaseGatePolicySnapshot = {
  maxScoreDrop: 0.05,
  maxPassRateDrop: 0.05,
  maxRegressions: 0,
  minCoverage: 1.0,
  criticalCaseIds: [],
  requiredEvaluators: [],
  enforcementMode: "observe",
};

export interface ReleaseExperimentCaseInput {
  caseId: string;
  traceId: string | null;
  status: string;
  score: number | null;
  passed: boolean | null;
  reason: string | null;
}

export interface ReleaseExperimentEvaluatorInput {
  evaluatorId?: string | null;
  evaluatorName: string;
  evaluatorVersion: number;
  averageScore: number | null;
  scoredCases: number;
  passedCases: number;
  totalCases: number;
  averageCostMicros?: number | null;
  p95LatencyMs?: number | null;
  cases: ReleaseExperimentCaseInput[];
}

export interface ReleaseExperimentInput {
  experimentId: string;
  name: string;
  datasetId: string;
  datasetName: string;
  datasetRevisionId: string;
  datasetRevision: number;
  candidateAppName: string | null;
  candidateServiceVersion: string | null;
  candidatePromptVersion: string | null;
  candidateEnvironment: string | null;
  status: string;
  promptSnapshot?: {
    name: string;
    content: string;
    contentHash: string;
  } | null;
  evaluations: ReleaseExperimentEvaluatorInput[];
}

export interface ReleaseReportGap {
  code: ReleaseGapCode;
  message: string;
  evaluatorName?: string;
  caseId?: string;
  baselineVersion?: number | null;
  candidateVersion?: number | null;
}

export interface ReleaseReportBlocker {
  code: ReleaseBlockerCode;
  message: string;
  evaluatorName?: string;
  caseId?: string;
  traceId?: string | null;
}

export interface ReleaseEvaluatorSummary {
  evaluatorName: string;
  baselineVersionId: string | null;
  candidateVersionId: string | null;
  baselineVersion: number | null;
  candidateVersion: number | null;
  versionMismatch: boolean;
  required: boolean;
  baselineMean: number | null;
  candidateMean: number | null;
  meanDelta: number | null;
  baselinePassRate: number | null;
  candidatePassRate: number | null;
  passRateDelta: number | null;
  baselineP95LatencyMs: number | null;
  candidateP95LatencyMs: number | null;
  baselineAvgCostMicros: number | null;
  candidateAvgCostMicros: number | null;
  comparablePairs: number;
  expectedPairs: number;
  regressedPairs: number;
  missingPairs: number;
}

export interface ReleasePairComparison {
  caseId: string;
  evaluatorName: string;
  baselineVersion: number | null;
  candidateVersion: number | null;
  required: boolean;
  isCriticalCase: boolean;
  status: ReleasePairStatus;
  baselineStatus: string | null;
  candidateStatus: string | null;
  baselinePassed: boolean | null;
  candidatePassed: boolean | null;
  baselineScore: number | null;
  candidateScore: number | null;
  baselineTraceId: string | null;
  candidateTraceId: string | null;
  baselineReason: string | null;
  candidateReason: string | null;
  missingReason: string | null;
}

export interface ReleaseCaseSummary {
  caseId: string;
  isCritical: boolean;
  category: ReleaseCaseCategory;
  regressedCount: number;
  improvedCount: number;
  missingCount: number;
  baselineTraceId: string | null;
  candidateTraceId: string | null;
  pairs: ReleasePairComparison[];
}

export interface ReleaseReportMetrics {
  totalCases: number;
  criticalCaseCount: number;
  criticalFailedCaseCount: number;
  expectedPairCount: number;
  comparablePairCount: number;
  effectiveCoverage: number | null;
  regressedCaseCount: number;
  regressedPairCount: number;
  improvedCaseCount: number;
  improvedPairCount: number;
  missingCaseCount: number;
  missingPairCount: number;
  unchangedCaseCount: number;
}

export interface EvaluatedReleaseReport {
  verdict: ReleaseVerdict;
  recommendedAction: string;
  comparable: boolean;
  datasetRevisionMismatch: boolean;
  policy: ReleaseGatePolicySnapshot;
  blockers: ReleaseReportBlocker[];
  gaps: ReleaseReportGap[];
  metrics: ReleaseReportMetrics;
  evaluators: ReleaseEvaluatorSummary[];
  cases: ReleaseCaseSummary[];
  promptDiff: {
    changed: boolean;
    baselineName: string | null;
    candidateName: string | null;
    baselineHash: string | null;
    candidateHash: string | null;
    baselineContent: string | null;
    candidateContent: string | null;
  };
}

export function normalizeReleaseGatePolicy(
  partial: Partial<ReleaseGatePolicySnapshot> = {},
): ReleaseGatePolicySnapshot {
  const maxScoreDrop = partial.maxScoreDrop ?? DEFAULT_RELEASE_GATE_POLICY.maxScoreDrop;
  const maxPassRateDrop =
    partial.maxPassRateDrop ?? DEFAULT_RELEASE_GATE_POLICY.maxPassRateDrop;
  const maxRegressions =
    partial.maxRegressions ?? DEFAULT_RELEASE_GATE_POLICY.maxRegressions;
  const minCoverage =
    partial.minCoverage ?? DEFAULT_RELEASE_GATE_POLICY.minCoverage;
  const enforcementMode =
    partial.enforcementMode ?? DEFAULT_RELEASE_GATE_POLICY.enforcementMode;

  if (!Number.isFinite(maxScoreDrop) || maxScoreDrop < 0 || maxScoreDrop > 1) {
    throw new Error("maxScoreDrop must be between 0 and 1");
  }
  if (!Number.isFinite(maxPassRateDrop) || maxPassRateDrop < 0 || maxPassRateDrop > 1) {
    throw new Error("maxPassRateDrop must be between 0 and 1");
  }
  if (!Number.isInteger(maxRegressions) || maxRegressions < 0) {
    throw new Error("maxRegressions must be a non-negative integer");
  }
  if (!Number.isFinite(minCoverage) || minCoverage < 0 || minCoverage > 1) {
    throw new Error("minCoverage must be between 0 and 1");
  }
  if (enforcementMode !== "observe" && enforcementMode !== "enforce") {
    throw new Error("enforcementMode must be observe or enforce");
  }

  return {
    maxScoreDrop,
    maxPassRateDrop,
    maxRegressions,
    minCoverage,
    criticalCaseIds: [
      ...new Set(
        (partial.criticalCaseIds ?? [])
          .map((item) => item.trim())
          .filter((item) => item !== ""),
      ),
    ].sort(),
    requiredEvaluators: [
      ...new Set(
        (partial.requiredEvaluators ?? [])
          .map((item) => item.trim())
          .filter((item) => item !== ""),
      ),
    ].sort(),
    enforcementMode,
  };
}

export function evaluateReleaseReport(input: {
  baseline: ReleaseExperimentInput | null;
  candidate: ReleaseExperimentInput;
  datasetCaseIds?: string[];
  policy?: Partial<ReleaseGatePolicySnapshot>;
}): EvaluatedReleaseReport {
  const policy = normalizeReleaseGatePolicy(input.policy);
  const criticalSet = new Set(policy.criticalCaseIds);
  const blockers: ReleaseReportBlocker[] = [];
  const gaps: ReleaseReportGap[] = [];

  const baseline = input.baseline;
  const candidate = input.candidate;

  const datasetRevisionMismatch =
    baseline !== null &&
    baseline.datasetRevisionId !== candidate.datasetRevisionId;

  const allCaseIds = [
    ...new Set([
      ...(input.datasetCaseIds ?? []),
      ...candidate.evaluations.flatMap((ev) => ev.cases.map((c) => c.caseId)),
      ...(baseline !== null && !datasetRevisionMismatch
        ? baseline.evaluations.flatMap((ev) => ev.cases.map((c) => c.caseId))
        : []),
      ...policy.criticalCaseIds,
    ]),
  ].sort();

  const observedEvaluators = [
    ...new Set([
      ...candidate.evaluations.map((ev) => ev.evaluatorName),
      ...(baseline?.evaluations.map((ev) => ev.evaluatorName) ?? []),
    ]),
  ].sort();

  const requiredEvaluatorNames =
    policy.requiredEvaluators.length > 0
      ? policy.requiredEvaluators
      : observedEvaluators;
  const requiredSet = new Set(requiredEvaluatorNames);

  const allEvaluatorNames = [
    ...new Set([...observedEvaluators, ...requiredEvaluatorNames]),
  ].sort();

  const baselineEvalByName = new Map(
    (baseline?.evaluations ?? []).map((ev) => [ev.evaluatorName, ev]),
  );
  const candidateEvalByName = new Map(
    candidate.evaluations.map((ev) => [ev.evaluatorName, ev]),
  );

  if (baseline === null) {
    gaps.push({
      code: "missing_baseline",
      message:
        "No baseline experiment was selected. Establish a comparable baseline before treating this run as improved or release-ready.",
    });
  } else if (datasetRevisionMismatch) {
    gaps.push({
      code: "dataset_revision_mismatch",
      message: `Baseline uses dataset revision r${baseline.datasetRevision} while candidate uses r${candidate.datasetRevision}. Cross-revision deltas are suppressed; re-run both experiments on the same revision.`,
    });
  }

  // Always check critical cases on candidate directly (even if baseline/other items have gaps!).
  const criticalFailedCases = new Set<string>();
  for (const criticalCaseId of policy.criticalCaseIds) {
    for (const evName of requiredEvaluatorNames) {
      const candEv = candidateEvalByName.get(evName);
      const candCase = candEv?.cases.find((c) => c.caseId === criticalCaseId);
      if (
        candCase !== undefined &&
        isScoredStatus(candCase.status) &&
        candCase.passed === false
      ) {
        criticalFailedCases.add(criticalCaseId);
        blockers.push({
          code: "critical_case_failed",
          caseId: criticalCaseId,
          evaluatorName: evName,
          traceId: candCase.traceId,
          message: `Critical case "${criticalCaseId}" failed required evaluator "${evName}"${
            candCase.reason ? `: ${candCase.reason}` : ""
          }`,
        });
      }
    }
  }

  const evaluatorSummaries: ReleaseEvaluatorSummary[] = [];
  const pairsByCase = new Map<string, ReleasePairComparison[]>();
  for (const caseId of allCaseIds) {
    pairsByCase.set(caseId, []);
  }

  let expectedPairCount = 0;
  let comparablePairCount = 0;
  let regressedPairCount = 0;
  let improvedPairCount = 0;
  let missingPairCount = 0;

  for (const evaluatorName of allEvaluatorNames) {
    const isRequired = requiredSet.has(evaluatorName);
    const baseEv = baselineEvalByName.get(evaluatorName) ?? null;
    const candEv = candidateEvalByName.get(evaluatorName) ?? null;

    const versionMismatch =
      baseline !== null &&
      !datasetRevisionMismatch &&
      baseEv !== null &&
      candEv !== null &&
      (baseEv.evaluatorVersion !== candEv.evaluatorVersion ||
        (baseEv.evaluatorId != null &&
          candEv.evaluatorId != null &&
          baseEv.evaluatorId !== candEv.evaluatorId));

    if (versionMismatch && isRequired) {
      gaps.push({
        code: "evaluator_version_mismatch",
        evaluatorName,
        baselineVersion: baseEv?.evaluatorVersion ?? null,
        candidateVersion: candEv?.evaluatorVersion ?? null,
        message: `Evaluator "${evaluatorName}" version mismatch (baseline v${baseEv?.evaluatorVersion} vs candidate v${candEv?.evaluatorVersion}). Re-run on matching evaluator versions.`,
      });
    }

    const baseMean = roundMetric(baseEv?.averageScore ?? null);
    const candMean = roundMetric(candEv?.averageScore ?? null);
    const basePassRate =
      baseEv !== null && baseEv.scoredCases > 0
        ? roundMetric(baseEv.passedCases / baseEv.scoredCases)
        : null;
    const candPassRate =
      candEv !== null && candEv.scoredCases > 0
        ? roundMetric(candEv.passedCases / candEv.scoredCases)
        : null;

    const metricsComparable =
      baseline !== null && !datasetRevisionMismatch && !versionMismatch;

    const meanDelta =
      metricsComparable && baseMean !== null && candMean !== null
        ? roundMetric(candMean - baseMean)
        : null;
    const passRateDelta =
      metricsComparable && basePassRate !== null && candPassRate !== null
        ? roundMetric(candPassRate - basePassRate)
        : null;

    if (isRequired && metricsComparable) {
      if (meanDelta !== null && meanDelta < -policy.maxScoreDrop) {
        blockers.push({
          code: "score_drop_exceeded",
          evaluatorName,
          message: `Evaluator "${evaluatorName}" mean score dropped by ${Math.abs(meanDelta).toFixed(3)} (limit ≤ ${policy.maxScoreDrop.toFixed(3)})`,
        });
      }
      if (passRateDelta !== null && passRateDelta < -policy.maxPassRateDrop) {
        blockers.push({
          code: "pass_rate_drop_exceeded",
          evaluatorName,
          message: `Evaluator "${evaluatorName}" pass rate dropped by ${(Math.abs(passRateDelta) * 100).toFixed(1)} pts (limit ≤ ${(policy.maxPassRateDrop * 100).toFixed(1)} pts)`,
        });
      }
    }

    const baseCaseMap = new Map(
      (baseEv?.cases ?? []).map((item) => [item.caseId, item]),
    );
    const candCaseMap = new Map(
      (candEv?.cases ?? []).map((item) => [item.caseId, item]),
    );

    let evComparable = 0;
    let evRegressed = 0;
    let evMissing = 0;

    for (const caseId of allCaseIds) {
      const baseCase =
        baseline !== null && !datasetRevisionMismatch
          ? (baseCaseMap.get(caseId) ?? null)
          : null;
      const candCase = candCaseMap.get(caseId) ?? null;

      let pairStatus: ReleasePairStatus = "missing";
      let missingReason: string | null = null;

      if (baseline === null) {
        pairStatus = "missing";
        missingReason = "No baseline experiment";
      } else if (datasetRevisionMismatch) {
        pairStatus = "missing";
        missingReason = "Dataset revision mismatch";
      } else if (versionMismatch) {
        pairStatus = "missing";
        missingReason = `Evaluator version mismatch (v${baseEv?.evaluatorVersion} vs v${candEv?.evaluatorVersion})`;
      } else if (baseCase === null || !isScoredStatus(baseCase.status) || baseCase.passed === null) {
        pairStatus = "missing";
        missingReason =
          baseCase === null
            ? "Baseline result missing"
            : `Baseline ${baseCase.status}${baseCase.reason ? `: ${baseCase.reason}` : ""}`;
      } else if (candCase === null || !isScoredStatus(candCase.status) || candCase.passed === null) {
        pairStatus = "missing";
        missingReason =
          candCase === null
            ? "Candidate result missing"
            : `Candidate ${candCase.status}${candCase.reason ? `: ${candCase.reason}` : ""}`;
      } else {
        evComparable += 1;
        if (baseCase.passed && !candCase.passed) {
          pairStatus = "regressed";
          evRegressed += 1;
        } else if (!baseCase.passed && candCase.passed) {
          pairStatus = "improved";
        } else if (baseCase.passed && candCase.passed) {
          pairStatus = "unchanged_pass";
        } else {
          pairStatus = "unchanged_fail";
        }
      }

      if (pairStatus === "missing") {
        evMissing += 1;
      }

      if (isRequired) {
        expectedPairCount += 1;
        if (pairStatus !== "missing") {
          comparablePairCount += 1;
        }
        if (pairStatus === "regressed") {
          regressedPairCount += 1;
        } else if (pairStatus === "improved") {
          improvedPairCount += 1;
        } else if (pairStatus === "missing") {
          missingPairCount += 1;
        }
      }

      pairsByCase.get(caseId)!.push({
        caseId,
        evaluatorName,
        baselineVersion: baseEv?.evaluatorVersion ?? null,
        candidateVersion: candEv?.evaluatorVersion ?? null,
        required: isRequired,
        isCriticalCase: criticalSet.has(caseId),
        status: pairStatus,
        baselineStatus: baseCase?.status ?? null,
        candidateStatus: candCase?.status ?? null,
        baselinePassed: baseCase?.passed ?? null,
        candidatePassed: candCase?.passed ?? null,
        baselineScore: baseCase?.score ?? null,
        candidateScore: candCase?.score ?? null,
        baselineTraceId: baseCase?.traceId ?? null,
        candidateTraceId: candCase?.traceId ?? null,
        baselineReason: baseCase?.reason ?? null,
        candidateReason: candCase?.reason ?? null,
        missingReason,
      });
    }

    evaluatorSummaries.push({
      evaluatorName,
      baselineVersionId: baseEv?.evaluatorId ?? null,
      candidateVersionId: candEv?.evaluatorId ?? null,
      baselineVersion: baseEv?.evaluatorVersion ?? null,
      candidateVersion: candEv?.evaluatorVersion ?? null,
      versionMismatch,
      required: isRequired,
      baselineMean: datasetRevisionMismatch ? null : baseMean,
      candidateMean: candMean,
      meanDelta,
      baselinePassRate: datasetRevisionMismatch ? null : basePassRate,
      candidatePassRate: candPassRate,
      passRateDelta,
      baselineP95LatencyMs: datasetRevisionMismatch
        ? null
        : (baseEv?.p95LatencyMs ?? null),
      candidateP95LatencyMs: candEv?.p95LatencyMs ?? null,
      baselineAvgCostMicros: datasetRevisionMismatch
        ? null
        : (baseEv?.averageCostMicros ?? null),
      candidateAvgCostMicros: candEv?.averageCostMicros ?? null,
      comparablePairs: evComparable,
      expectedPairs: allCaseIds.length,
      regressedPairs: evRegressed,
      missingPairs: evMissing,
    });
  }

  if (regressedPairCount > policy.maxRegressions) {
    blockers.push({
      code: "regressions_exceeded",
      message: `${regressedPairCount} required case/evaluator result(s) regressed (limit ≤ ${policy.maxRegressions})`,
    });
  }

  const effectiveCoverage =
    expectedPairCount === 0
      ? null
      : roundMetric(comparablePairCount / expectedPairCount);

  if (expectedPairCount === 0 || comparablePairCount === 0) {
    if (baseline !== null && !datasetRevisionMismatch) {
      gaps.push({
        code: "no_comparable_results",
        message:
          "No comparable scored case/evaluator pairs are available between baseline and candidate.",
      });
    }
  } else if (missingPairCount > 0) {
    gaps.push({
      code: "missing_results",
      message: `${missingPairCount} of ${expectedPairCount} required case/evaluator pair(s) are missing, unscorable, or errored (not counted as quality regressions).`,
    });
  }

  if (
    baseline !== null &&
    !datasetRevisionMismatch &&
    effectiveCoverage !== null &&
    effectiveCoverage < policy.minCoverage
  ) {
    gaps.push({
      code: "insufficient_coverage",
      message: `Effective coverage is ${(effectiveCoverage * 100).toFixed(1)}% (${comparablePairCount}/${expectedPairCount}), below required ${(policy.minCoverage * 100).toFixed(1)}%.`,
    });
  }

  const cases: ReleaseCaseSummary[] = [];
  let regressedCaseCount = 0;
  let improvedCaseCount = 0;
  let missingCaseCount = 0;
  let unchangedCaseCount = 0;

  for (const caseId of allCaseIds) {
    const pairs = pairsByCase.get(caseId) ?? [];
    const requiredPairs = pairs.filter((pair) => pair.required);
    const scopePairs = requiredPairs.length > 0 ? requiredPairs : pairs;
    const regressedCount = scopePairs.filter((p) => p.status === "regressed").length;
    const improvedCount = scopePairs.filter((p) => p.status === "improved").length;
    const missingCount = scopePairs.filter((p) => p.status === "missing").length;

    // Exact rule: when a case has BOTH improvement and regression, summary classifies as regressed;
    // details retain every pair change!
    let category: ReleaseCaseCategory = "unchanged";
    if (regressedCount > 0) {
      category = "regressed";
      regressedCaseCount += 1;
    } else if (missingCount > 0) {
      category = "missing";
      missingCaseCount += 1;
    } else if (improvedCount > 0) {
      category = "improved";
      improvedCaseCount += 1;
    } else {
      unchangedCaseCount += 1;
    }

    const baselineTraceId =
      pairs.find((p) => p.baselineTraceId !== null)?.baselineTraceId ?? null;
    const candidateTraceId =
      pairs.find((p) => p.candidateTraceId !== null)?.candidateTraceId ?? null;

    cases.push({
      caseId,
      isCritical: criticalSet.has(caseId),
      category,
      regressedCount,
      improvedCount,
      missingCount,
      baselineTraceId,
      candidateTraceId,
      pairs,
    });
  }

  // Sort cases: critical regressed first, then regressed, missing, improved, unchanged
  const categoryOrder: Record<ReleaseCaseCategory, number> = {
    regressed: 0,
    missing: 1,
    improved: 2,
    unchanged: 3,
  };
  cases.sort((a, b) => {
    if (a.category !== b.category) {
      return categoryOrder[a.category] - categoryOrder[b.category];
    }
    if (a.isCritical !== b.isCritical) {
      return a.isCritical ? -1 : 1;
    }
    return a.caseId.localeCompare(b.caseId);
  });

  // Strict 3-state verdict priority:
  // 1. Blocked (any blocker triggered — still preserves all gaps!)
  // 2. Needs review (any gap exists)
  // 3. Passed
  const verdict: ReleaseVerdict =
    blockers.length > 0
      ? "blocked"
      : gaps.length > 0
        ? "needs_review"
        : "passed";

  const recommendedAction =
    verdict === "blocked"
      ? "Inspect blocking cases and failed traces, fix the regression, and re-run verification to generate a new report."
      : verdict === "needs_review"
        ? baseline === null
          ? "Establish a baseline experiment on the same dataset revision, then re-run verification."
          : "Resolve the listed coverage, revision, or evaluator version gaps before releasing."
        : "All required cases and evaluators passed within policy thresholds. Safe to proceed with release.";

  const basePrompt = baseline?.promptSnapshot ?? null;
  const candPrompt = candidate.promptSnapshot ?? null;

  return {
    verdict,
    recommendedAction,
    comparable:
      baseline !== null &&
      !datasetRevisionMismatch &&
      !evaluatorSummaries.some((ev) => ev.required && ev.versionMismatch),
    datasetRevisionMismatch,
    policy,
    blockers,
    gaps,
    metrics: {
      totalCases: allCaseIds.length,
      criticalCaseCount: policy.criticalCaseIds.length,
      criticalFailedCaseCount: criticalFailedCases.size,
      expectedPairCount,
      comparablePairCount,
      effectiveCoverage,
      regressedCaseCount,
      regressedPairCount,
      improvedCaseCount,
      improvedPairCount,
      missingCaseCount,
      missingPairCount,
      unchangedCaseCount,
    },
    evaluators: evaluatorSummaries,
    cases,
    promptDiff: {
      changed:
        basePrompt !== null &&
        candPrompt !== null &&
        basePrompt.contentHash !== candPrompt.contentHash,
      baselineName: basePrompt?.name ?? null,
      candidateName: candPrompt?.name ?? null,
      baselineHash: basePrompt?.contentHash ?? null,
      candidateHash: candPrompt?.contentHash ?? null,
      baselineContent: basePrompt?.content ?? null,
      candidateContent: candPrompt?.content ?? null,
    },
  };
}

export function renderReleaseReportMarkdown(input: {
  reportId: string;
  projectId: string;
  title: string;
  baselineName: string | null;
  candidateName: string;
  datasetLabel: string;
  baseUrl: string;
  report: EvaluatedReleaseReport;
}): string {
  const { report } = input;
  const cleanBase = input.baseUrl.replace(/\/+$/, "");
  const reportUrl = `${cleanBase}/console?view=reports&reportId=${encodeURIComponent(input.reportId)}&projectId=${encodeURIComponent(input.projectId)}`;
  const verdictLabel =
    report.verdict === "passed"
      ? "Passed"
      : report.verdict === "blocked"
        ? "Blocked"
        : "Needs review";
  const modeNote =
    report.policy.enforcementMode === "observe"
      ? "Observe mode (non-blocking)"
      : "Enforce mode (blocks unless Passed)";
  const coverageText =
    report.metrics.effectiveCoverage === null
      ? "N/A (0 expected)"
      : `${(report.metrics.effectiveCoverage * 100).toFixed(1)}% (${report.metrics.comparablePairCount}/${report.metrics.expectedPairCount})`;

  const lines: string[] = [
    "<!-- runprism-eval -->",
    `## Runprism Release Report: ${verdictLabel}`,
    "",
    `- **Report**: [${input.title}](${reportUrl}) (\`${input.reportId}\`)`,
    `- **Mode**: ${modeNote}`,
    `- **Dataset**: ${input.datasetLabel}`,
    `- **Baseline**: ${input.baselineName ?? "_None (no baseline)_"}`,
    `- **Candidate**: ${input.candidateName}`,
    `- **Coverage**: ${coverageText}`,
    `- **Regressions**: ${report.metrics.regressedCaseCount} case(s) · ${report.metrics.regressedPairCount} result pair(s) | **Missing**: ${report.metrics.missingPairCount} pair(s)`,
    `- **Next step**: ${report.recommendedAction}`,
    "",
  ];

  if (report.blockers.length > 0) {
    lines.push("### Blocking findings", "");
    for (const blocker of report.blockers) {
      lines.push(`- ${blocker.message}`);
    }
    lines.push("");
  }

  if (report.gaps.length > 0) {
    lines.push("### Coverage & comparability gaps", "");
    for (const gap of report.gaps) {
      lines.push(`- ${gap.message}`);
    }
    lines.push("");
  }

  if (report.evaluators.length > 0) {
    lines.push(
      "| Evaluator | Version (Base → Cand) | Baseline pass | Candidate pass | Δ pass | Baseline mean | Candidate mean | Δ mean |",
      "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    );
    for (const ev of report.evaluators) {
      const ver = `v${ev.baselineVersion ?? "—"} → v${ev.candidateVersion ?? "—"}${ev.versionMismatch ? " ⚠️" : ""}`;
      lines.push(
        `| ${escapeCell(ev.evaluatorName)} | ${ver} | ${fmtPct(ev.baselinePassRate)} | ${fmtPct(ev.candidatePassRate)} | ${fmtPctDelta(ev.passRateDelta)} | ${fmtNum(ev.baselineMean)} | ${fmtNum(ev.candidateMean)} | ${fmtDelta(ev.meanDelta)} |`,
      );
    }
    lines.push("");
  }

  const regressedCases = report.cases.filter((c) => c.category === "regressed");
  if (regressedCases.length > 0) {
    lines.push("### Regressed cases", "");
    lines.push("| Case | Critical | Evaluator(s) | Candidate Trace |");
    lines.push("| --- | --- | --- | --- |");
    for (const item of regressedCases.slice(0, 30)) {
      const failedEvals = item.pairs
        .filter((p) => p.status === "regressed")
        .map((p) => `${p.evaluatorName} (v${p.candidateVersion ?? "?"})`)
        .join(", ");
      const traceLink =
        item.candidateTraceId === null
          ? "—"
          : `[${item.candidateTraceId.slice(0, 12)}](${cleanBase}/console?view=traces&traceId=${encodeURIComponent(item.candidateTraceId)}&projectId=${encodeURIComponent(input.projectId)})`;
      lines.push(
        `| ${escapeCell(item.caseId)} | ${item.isCritical ? "Yes" : "No"} | ${escapeCell(failedEvals)} | ${traceLink} |`,
      );
    }
    lines.push("");
  }

  return `${lines.join("\n")}\n`;
}

function isScoredStatus(status: string): boolean {
  return status === "completed" || status === "scored";
}

function roundMetric(value: number | null): number | null {
  return value === null ? null : Math.round(value * 1_000_000) / 1_000_000;
}

function fmtNum(value: number | null): string {
  return value === null ? "—" : value.toFixed(3);
}

function fmtDelta(value: number | null): string {
  return value === null ? "—" : `${value >= 0 ? "+" : ""}${value.toFixed(3)}`;
}

function fmtPct(value: number | null): string {
  return value === null ? "—" : `${(value * 100).toFixed(1)}%`;
}

function fmtPctDelta(value: number | null): string {
  return value === null
    ? "—"
    : `${value >= 0 ? "+" : ""}${(value * 100).toFixed(1)} pts`;
}

function escapeCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\n", " ");
}
