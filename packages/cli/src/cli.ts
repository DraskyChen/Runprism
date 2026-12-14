#!/usr/bin/env node

import { appendFile } from "node:fs/promises";

import {
  evaluateExperimentGate,
  renderGateMarkdown,
  type ExperimentComparisonData,
} from "./gate.js";

const VERSION = "0.1.0";

async function main(argv: string[]): Promise<number> {
  if (argv.includes("--help") || argv.includes("-h") || argv.length === 0) {
    process.stdout.write(helpText());
    return 0;
  }
  if (argv.includes("--version") || argv.includes("-v")) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (argv[0] !== "eval" || argv[1] !== "run") {
    process.stderr.write(`Unknown command.\n\n${helpText()}`);
    return 2;
  }
  const options = parseOptions(argv.slice(2));
  const baseUrl =
    options.apiUrl ??
    process.env.RUNPRISM_API_URL ??
    "http://127.0.0.1:4318";
  const token =
    options.token ??
    process.env.RUNPRISM_API_TOKEN ??
    process.env.RUNPRISM_TOKEN;
  if (token === undefined || token.trim() === "") {
    throw new Error(
      "A Project API Token is required via --token or RUNPRISM_API_TOKEN",
    );
  }
  const baselineExperiment = requiredOption(
    options.baselineExperiment ?? process.env.RUNPRISM_BASELINE_EXPERIMENT,
    "--baseline-experiment",
  );
  const candidateExperiment = requiredOption(
    options.experiment ??
      process.env.RUNPRISM_CANDIDATE_EXPERIMENT ??
      process.env.RUNPRISM_EXPERIMENT_ID,
    "--experiment",
  );
  const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/api/v1/ci/experiments/compare`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      experimentIds: [baselineExperiment, candidateExperiment],
    }),
  });
  const comparison = await readJson<ExperimentComparisonData>(
    response,
    "compare experiments",
  );
  const report = evaluateExperimentGate(
    comparison,
    baselineExperiment,
    candidateExperiment,
    {
      maxScoreDrop: numberOption(options.maxScoreDrop, 0.05),
      maxPassRateDrop: numberOption(options.maxPassRateDrop, 0.05),
      maxRegressions: integerOption(options.maxRegressions, 0),
    },
  );
  const baselineName =
    comparison.experiments.find(
      (experiment) => experiment.experimentId === baselineExperiment,
    )?.name ?? baselineExperiment;
  const candidateName =
    comparison.experiments.find(
      (experiment) => experiment.experimentId === candidateExperiment,
    )?.name ?? candidateExperiment;
  const markdown = renderGateMarkdown(report, {
    baselineName,
    candidateName,
    baseUrl,
  });
  const output =
    options.format === "json"
      ? `${JSON.stringify(report, null, 2)}\n`
      : markdown;
  process.stdout.write(output);
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath !== undefined && summaryPath !== "") {
    await appendFile(summaryPath, markdown, "utf8");
  }
  if (options.output !== undefined) {
    await appendFile(options.output, output, "utf8");
  }
  return report.passed ? 0 : 1;
}

function parseOptions(args: string[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === undefined || !argument.startsWith("--")) {
      throw new Error(`Unexpected argument: ${argument ?? ""}`);
    }
    if (argument === "--fail-on-regression") {
      values.failOnRegression = "true";
      continue;
    }
    const key = argument
      .slice(2)
      .replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
    const value = args[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`Missing value for ${argument}`);
    }
    values[key] = value;
    index += 1;
  }
  return values;
}

function requiredOption(value: string | undefined, name: string): string {
  if (value === undefined || value.trim() === "") {
    throw new Error(`${name} is required`);
  }
  return value;
}

function numberOption(value: string | undefined, fallback: number): number {
  if (value === undefined) {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid number: ${value}`);
  }
  return parsed;
}

function integerOption(value: string | undefined, fallback: number): number {
  const parsed = numberOption(value, fallback);
  if (!Number.isInteger(parsed)) {
    throw new Error(`Invalid integer: ${value ?? String(fallback)}`);
  }
  return parsed;
}

async function readJson<T>(response: Response, operation: string): Promise<T> {
  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Unable to ${operation} (${response.status})${body === "" ? "" : `: ${body.slice(0, 500)}`}`,
    );
  }
  return (await response.json()) as T;
}

function helpText(): string {
  return `Runprism CLI ${VERSION}

Usage:
  runprism eval run --baseline-experiment <id> --experiment <id> [options]

Options:
  --api-url <url>            Control-plane URL (default: RUNPRISM_API_URL)
  --token <token>            Project API Token (default: RUNPRISM_API_TOKEN)
  --max-score-drop <number>  Allowed mean-score drop (default: 0.05)
  --max-pass-rate-drop <n>   Allowed pass-rate drop (default: 0.05)
  --max-regressions <count>  Allowed pass-to-fail cases (default: 0)
  --fail-on-regression       Fail when any threshold is exceeded (default behavior)
  --format <markdown|json>   Output format (default: markdown)
  --output <path>            Append output to a file
  -h, --help                 Show help
  -v, --version              Show version

The command exits 0 when the gate passes, 1 when it fails, and 2 on invalid usage.
It never prints dataset inputs, expected outputs, or model outputs.
`;
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 2;
  });
