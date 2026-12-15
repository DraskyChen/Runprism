export interface ExperimentComparisonResult {
  experimentId: string;
  evaluatorName: string;
  traceId: string | null;
  status: string;
  score: number | null;
  passed: boolean | null;
  reason: string | null;
}

export interface ExperimentComparisonData {
  experiments: Array<{
    experimentId: string;
    name: string;
    datasetRevisionId: string;
  }>;
  scores: Array<{
    name: string;
    experimentMeans: Array<number | null>;
    experimentPassRates: Array<number | null>;
    deltas: Array<number | null>;
  }>;
  cases: Array<{
    caseId: string;
    results: ExperimentComparisonResult[];
  }>;
}

export interface GateThresholds {
  maxScoreDrop: number;
  maxPassRateDrop: number;
  maxRegressions: number;
}

export interface GateRegression {
  caseId: string;
  evaluatorName: string;
  traceId: string | null;
  score: number | null;
}

export interface GateScore {
  name: string;
  baselineMean: number | null;
  candidateMean: number | null;
  meanDelta: number | null;
  baselinePassRate: number | null;
  candidatePassRate: number | null;
  passRateDelta: number | null;
}

export interface GateReport {
  passed: boolean;
  reasons: string[];
  gates: GateScore[];
  regressions: GateRegression[];
  threshold: GateThresholds;
}

export function evaluateExperimentGate(
  comparison: ExperimentComparisonData,
  baselineExperimentId: string,
  candidateExperimentId: string,
  threshold: GateThresholds,
): GateReport {
  validateThresholds(threshold);
  const baselineIndex = comparison.experiments.findIndex(
    (experiment) => experiment.experimentId === baselineExperimentId,
  );
  const candidateIndex = comparison.experiments.findIndex(
    (experiment) => experiment.experimentId === candidateExperimentId,
  );
  if (baselineIndex < 0 || candidateIndex < 0) {
    throw new Error(
      "The baseline and candidate experiments must both be present in the comparison",
    );
  }
  if (comparison.experiments[baselineIndex]?.datasetRevisionId !==
      comparison.experiments[candidateIndex]?.datasetRevisionId) {
    throw new Error("Experiments must use the same dataset revision");
  }
  const reasons: string[] = [];
  const gates = comparison.scores.map((score) => {
    const baselineMean = score.experimentMeans[baselineIndex] ?? null;
    const candidateMean = score.experimentMeans[candidateIndex] ?? null;
    const baselinePassRate =
      score.experimentPassRates[baselineIndex] ?? null;
    const candidatePassRate =
      score.experimentPassRates[candidateIndex] ?? null;
    const meanDelta =
      baselineMean === null || candidateMean === null
        ? null
        : roundMetric(candidateMean - baselineMean);
    const passRateDelta =
      baselinePassRate === null || candidatePassRate === null
        ? null
        : roundMetric(candidatePassRate - baselinePassRate);
    if (meanDelta !== null && meanDelta < -threshold.maxScoreDrop) {
      reasons.push(
        `${score.name} mean dropped by ${Math.abs(meanDelta).toFixed(3)}`,
      );
    }
    if (passRateDelta !== null && passRateDelta < -threshold.maxPassRateDrop) {
      reasons.push(
        `${score.name} pass rate dropped by ${Math.abs(passRateDelta).toFixed(3)}`,
      );
    }
    return {
      name: score.name,
      baselineMean,
      candidateMean,
      meanDelta,
      baselinePassRate,
      candidatePassRate,
      passRateDelta,
    };
  });
  if (gates.every((gate) => gate.candidateMean === null)) {
    reasons.push("The candidate experiment has no scored evaluator results");
  }
  const regressions = collectRegressions(
    comparison,
    baselineExperimentId,
    candidateExperimentId,
  );
  if (regressions.length > threshold.maxRegressions) {
    reasons.push(
      `${regressions.length} case/evaluator results regressed (maximum ${threshold.maxRegressions})`,
    );
  }
  return {
    passed: reasons.length === 0,
    reasons,
    gates,
    regressions,
    threshold,
  };
}

export function renderGateMarkdown(
  report: GateReport,
  options: {
    baselineName: string;
    candidateName: string;
    baseUrl: string;
  },
): string {
  const lines = [
    "<!-- runprism-eval -->",
    `## Runprism regression gate: ${report.passed ? "Passed" : "Failed"}`,
    "",
    `- Baseline: ${options.baselineName}`,
    `- Candidate: ${options.candidateName}`,
    `- Threshold: mean drop ≤ ${report.threshold.maxScoreDrop.toFixed(3)}, pass-rate drop ≤ ${report.threshold.maxPassRateDrop.toFixed(3)}, regressed cases ≤ ${report.threshold.maxRegressions}`,
    "",
    "| Score | Baseline mean | Candidate mean | Δ mean | Baseline pass | Candidate pass | Δ pass |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...report.gates.map(
      (gate) =>
        `| ${escapeTable(gate.name)} | ${formatNumber(gate.baselineMean)} | ${formatNumber(gate.candidateMean)} | ${formatDelta(gate.meanDelta)} | ${formatPercent(gate.baselinePassRate)} | ${formatPercent(gate.candidatePassRate)} | ${formatPercentDelta(gate.passRateDelta)} |`,
    ),
  ];
  if (report.reasons.length > 0) {
    lines.push("", "### Gate failures", "");
    lines.push(...report.reasons.map((reason) => `- ${reason}`));
  }
  if (report.regressions.length > 0) {
    lines.push("", "### Regressed cases", "");
    lines.push("| Case | Evaluator | Score | Trace |");
    lines.push("| --- | --- | ---: | --- |");
    lines.push(
      ...report.regressions.slice(0, 50).map((regression) => {
        const trace =
          regression.traceId === null
            ? "—"
            : `[${regression.traceId}](${options.baseUrl.replace(/\/+$/, "")}/console?view=traces&traceId=${encodeURIComponent(regression.traceId)})`;
        return `| ${escapeTable(regression.caseId)} | ${escapeTable(regression.evaluatorName)} | ${formatNumber(regression.score)} | ${trace} |`;
      }),
    );
    if (report.regressions.length > 50) {
      lines.push(
        "",
        `_${report.regressions.length - 50} additional regressions omitted._`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
}

function collectRegressions(
  comparison: ExperimentComparisonData,
  baselineExperimentId: string,
  candidateExperimentId: string,
): GateRegression[] {
  const regressions: GateRegression[] = [];
  for (const comparisonCase of comparison.cases) {
    const baselineResults = comparisonCase.results.filter(
      (result) => result.experimentId === baselineExperimentId,
    );
    const candidateResults = comparisonCase.results.filter(
      (result) => result.experimentId === candidateExperimentId,
    );
    for (const candidate of candidateResults) {
      const baseline = baselineResults.find(
        (result) => result.evaluatorName === candidate.evaluatorName,
      );
      if (
        baseline === undefined ||
        baseline.passed !== true ||
        candidate.passed !== false
      ) {
        continue;
      }
      regressions.push({
        caseId: comparisonCase.caseId,
        evaluatorName: candidate.evaluatorName,
        traceId: candidate.traceId,
        score: candidate.score,
      });
    }
  }
  return regressions;
}

function validateThresholds(threshold: GateThresholds): void {
  for (const [name, value] of [
    ["maxScoreDrop", threshold.maxScoreDrop],
    ["maxPassRateDrop", threshold.maxPassRateDrop],
  ] as const) {
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw new Error(`${name} must be between 0 and 1`);
    }
  }
  if (
    !Number.isInteger(threshold.maxRegressions) ||
    threshold.maxRegressions < 0
  ) {
    throw new Error("maxRegressions must be a non-negative integer");
  }
}

function roundMetric(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function formatNumber(value: number | null): string {
  return value === null ? "—" : value.toFixed(3);
}

function formatDelta(value: number | null): string {
  return value === null
    ? "—"
    : `${value >= 0 ? "+" : ""}${value.toFixed(3)}`;
}

function formatPercent(value: number | null): string {
  return value === null ? "—" : `${(value * 100).toFixed(1)}%`;
}

function formatPercentDelta(value: number | null): string {
  return value === null
    ? "—"
    : `${value >= 0 ? "+" : ""}${(value * 100).toFixed(1)} pts`;
}

function escapeTable(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\n", " ");
}
