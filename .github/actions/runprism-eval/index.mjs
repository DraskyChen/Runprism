import { appendFileSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const apiUrl = process.env["INPUT_API-URL"] ?? "http://127.0.0.1:4318";
const projectToken = required("INPUT_PROJECT-TOKEN");
const baselineExperiment = required("INPUT_BASELINE-EXPERIMENT");
const candidateExperiment = required("INPUT_EXPERIMENT");
const maxScoreDrop = process.env.INPUT_MAX_SCORE_DROP ?? "0.05";
const maxPassRateDrop = process.env.INPUT_MAX_PASS_RATE_DROP ?? "0.05";
const maxRegressions = process.env.INPUT_MAX_REGRESSIONS ?? "0";
const workspace = process.env.GITHUB_WORKSPACE ?? process.cwd();
const cli = join(workspace, "packages", "cli", "dist", "cli.js");

const result = spawnSync(
  process.execPath,
  [
    cli,
    "eval",
    "run",
    "--api-url",
    apiUrl,
    "--baseline-experiment",
    baselineExperiment,
    "--experiment",
    candidateExperiment,
    "--max-score-drop",
    maxScoreDrop,
    "--max-pass-rate-drop",
    maxPassRateDrop,
    "--max-regressions",
    maxRegressions,
  ],
  {
    env: {
      ...process.env,
      RUNPRISM_API_TOKEN: projectToken,
    },
    encoding: "utf8",
  },
);

const markdown = result.stdout.trim();
if (markdown !== "") {
  process.stdout.write(`${markdown}\n`);
}
if (result.stderr.trim() !== "") {
  process.stderr.write(`${result.stderr.trim()}\n`);
}
if (result.error !== undefined) {
  throw result.error;
}

const passed = result.status === 0;
setOutput("passed", passed ? "true" : "false");
const event = readEvent();
if (event.pull_request !== undefined && markdown !== "") {
  await upsertPullRequestComment(markdown);
}
process.exitCode = result.status ?? 2;

function required(name) {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`Missing required action input: ${name.slice(6)}`);
  }
  return value;
}

function readEvent() {
  const path = process.env.GITHUB_EVENT_PATH;
  if (path === undefined) {
    return {};
  }
  return JSON.parse(readFileSync(path, "utf8"));
}

async function upsertPullRequestComment(body) {
  const repository = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  const event = readEvent();
  const issueNumber = event.pull_request?.number ?? event.number;
  if (repository === undefined || token === undefined || issueNumber === undefined) {
    process.stderr.write(
      "Runprism: GITHUB_TOKEN, GITHUB_REPOSITORY, or PR number is unavailable; skipping PR comment.\n",
    );
    return;
  }
  if (
    event.pull_request?.head?.repo?.full_name !== undefined &&
    event.pull_request.head.repo.full_name !== repository
  ) {
    process.stderr.write(
      "Runprism: fork PR detected; skipping PR comment and token use.\n",
    );
    return;
  }
  const headers = {
    authorization: `Bearer ${token}`,
    accept: "application/vnd.github+json",
    "content-type": "application/json",
    "user-agent": "runprism-eval-action",
    "x-github-api-version": "2022-11-28",
  };
  const base = `https://api.github.com/repos/${repository}/issues/${issueNumber}/comments`;
  const existingResponse = await fetch(`${base}?per_page=100`, { headers });
  if (!existingResponse.ok) {
    throw new Error(
      `Unable to list PR comments (${existingResponse.status})`,
    );
  }
  const existing = await existingResponse.json();
  const current = Array.isArray(existing)
    ? existing.find(
        (comment) =>
          typeof comment.body === "string" &&
          comment.body.includes("<!-- runprism-eval -->"),
      )
    : undefined;
  const response =
    current === undefined
      ? await fetch(base, {
          method: "POST",
          headers,
          body: JSON.stringify({ body }),
        })
      : await fetch(
          `https://api.github.com/repos/${repository}/issues/comments/${current.id}`,
          {
            method: "PATCH",
            headers,
            body: JSON.stringify({ body }),
          },
        );
  if (!response.ok) {
    throw new Error(`Unable to publish PR comment (${response.status})`);
  }
}

function setOutput(name, value) {
  const path = process.env.GITHUB_OUTPUT;
  if (path !== undefined) {
    appendFileSync(path, `${name}=${value}\n`, "utf8");
  }
}
