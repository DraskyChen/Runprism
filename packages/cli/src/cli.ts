#!/usr/bin/env node

import { appendFile } from "node:fs/promises";

const VERSION = "0.2.0";

interface PersistedReleaseReport {
  reportId: string;
  projectId: string;
  title: string;
  verdict: "passed" | "needs_review" | "blocked";
  enforcementMode: "observe" | "enforce";
  sharePath: string;
}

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
  const baseUrl = (
    options.apiUrl ??
    process.env.RUNPRISM_API_URL ??
    "http://127.0.0.1:4318"
  ).replace(/\/+$/, "");
  const token =
    options.token ??
    process.env.RUNPRISM_API_TOKEN ??
    process.env.RUNPRISM_TOKEN;
  if (token === undefined || token.trim() === "") {
    throw new Error(
      "A Project API Token is required via --token or RUNPRISM_API_TOKEN",
    );
  }
  const baselineExperiment =
    options.baselineExperiment ?? process.env.RUNPRISM_BASELINE_EXPERIMENT ?? null;
  const candidateExperiment = requiredOption(
    options.experiment ??
      process.env.RUNPRISM_CANDIDATE_EXPERIMENT ??
      process.env.RUNPRISM_EXPERIMENT_ID,
    "--experiment",
  );
  const enforcementMode: "observe" | "enforce" =
    options.mode === "enforce" || options.failOnRegression === "true"
      ? "enforce"
      : options.mode === "observe"
        ? "observe"
        : "observe";

  const createResponse = await fetch(`${baseUrl}/api/v1/ci/reports`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      ...(options.title !== undefined ? { title: options.title } : {}),
      baselineExperimentId: baselineExperiment,
      candidateExperimentId: candidateExperiment,
      ...(options.commit ?? process.env.GITHUB_SHA
        ? { gitCommit: options.commit ?? process.env.GITHUB_SHA }
        : {}),
      ...(options.prUrl ? { pullRequestUrl: options.prUrl } : {}),
      policy: {
        maxScoreDrop: numberOption(options.maxScoreDrop, 0.05),
        maxPassRateDrop: numberOption(options.maxPassRateDrop, 0.05),
        maxRegressions: integerOption(options.maxRegressions, 0),
        minCoverage: numberOption(options.minCoverage, 1.0),
        criticalCaseIds: csvOption(options.criticalCases),
        requiredEvaluators: csvOption(options.requiredEvaluators),
        enforcementMode,
      },
    }),
  });
  const report = await readJson<PersistedReleaseReport>(
    createResponse,
    "create release report",
  );

  const markdownResponse = await fetch(
    `${baseUrl}/api/v1/ci/reports/${encodeURIComponent(report.reportId)}/markdown?baseUrl=${encodeURIComponent(baseUrl)}`,
    {
      headers: {
        authorization: `Bearer ${token}`,
      },
    },
  );
  const markdown = await readText(markdownResponse, "render release report markdown");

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
  if (enforcementMode === "observe") {
    return 0;
  }
  return report.verdict === "passed" ? 0 : 1;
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

function csvOption(value: string | undefined): string[] {
  if (value === undefined || value.trim() === "") {
    return [];
  }
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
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

async function readText(response: Response, operation: string): Promise<string> {
  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Unable to ${operation} (${response.status})${body === "" ? "" : `: ${body.slice(0, 500)}`}`,
    );
  }
  return response.text();
}

function helpText(): string {
  return `Runprism CLI ${VERSION}

Usage:
  runprism eval run --experiment <id> [--baseline-experiment <id>] [options]

Options:
  --api-url <url>                Control-plane URL (default: RUNPRISM_API_URL)
  --token <token>                Project API Token (default: RUNPRISM_API_TOKEN)
  --baseline-experiment <id>     Baseline experiment UUID (optional for initial run)
  --experiment <id>              Candidate experiment UUID (required)
  --mode <observe|enforce>       Gate enforcement mode (default: observe)
  --fail-on-regression           Shorthand for --mode enforce
  --max-score-drop <number>      Allowed mean-score drop (default: 0.05)
  --max-pass-rate-drop <number>  Allowed pass-rate drop (default: 0.05)
  --max-regressions <count>      Allowed pass-to-fail pairs (default: 0)
  --min-coverage <number>        Minimum comparable coverage ratio 0..1 (default: 1.0)
  --critical-cases <csv>         Comma-separated critical case IDs
  --required-evaluators <csv>    Comma-separated required evaluator names
  --title <text>                 Custom release report title
  --commit <sha>                 Git commit SHA (default: GITHUB_SHA)
  --pr-url <url>                 Pull request URL
  --format <markdown|json>       Output format (default: markdown)
  --output <path>                Append output to a file
  -h, --help                     Show help
  -v, --version                  Show version

In observe mode, exits 0 and prints the immutable Release Report verdict & link.
In enforce mode, exits 0 ONLY when verdict is Passed (1 for Blocked / Needs review).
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
