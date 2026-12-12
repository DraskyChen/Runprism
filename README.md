<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./.github/assets/brand/readme-header-dark.svg" />
    <img src="./.github/assets/brand/readme-header-light.svg" width="100%" alt="Runprism — See the run. Prove the change." />
  </picture>
</div>

<h1 align="center">Open-source observability and evaluation for AI agents</h1>

<p align="center">
  Trace every run. Review the failure. Turn it into a dataset.<br />
  Prove the fix before the next release.
</p>

<p align="center">
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#documentation">Documentation</a>
</p>

<p align="center">
  <a href="https://github.com/DraskyChen/Runprism/actions/workflows/ci.yml">
    <img src="https://github.com/DraskyChen/Runprism/actions/workflows/ci.yml/badge.svg" alt="CI status" />
  </a>
  <a href="https://www.npmjs.com/package/runprism-otel-sdk">
    <img src="https://img.shields.io/npm/v/runprism-otel-sdk.svg?label=npm" alt="npm version" />
  </a>
  <a href="https://pypi.org/project/runprism-otel-sdk/">
    <img src="https://img.shields.io/pypi/v/runprism-otel-sdk.svg?label=PyPI" alt="PyPI version" />
  </a>
  <img src="https://img.shields.io/badge/status-0.1%20alpha-2D8CFF" alt="Status: 0.1 alpha" />
  <img src="https://img.shields.io/badge/open%20source-FF8A5B" alt="Open source" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="Apache-2.0 license" />
  </a>
</p>

Runprism makes one complete agent run observable as a single trace: model
calls, tool invocations, retrieval steps, planning, and sub-agents. Start from
a failed or low-quality run, inspect the exact step, curate it into a dataset,
evaluate a change, and compare the regression before release.

```text
Observe  →  Review  →  Curate  →  Evaluate  →  Compare  →  Improve
```

## Why Runprism

**See the execution tree, not disconnected logs.** Follow an agent from its
root run through every LLM call, tool call, retrieval step, and child agent,
with timing, tokens, cost, status, and errors in context.

**Keep application and human trust boundaries separate.** SDKs authenticate
with machine credentials. The console uses OIDC, role-based access, explicit
content-viewing permission, access auditing, and retention controls.

**Close the loop from production to regression testing.** Use negative
feedback, unresolved reviews, runtime failures, and failed evaluations as
candidate data. Create immutable dataset revisions, run rules or an LLM Judge,
and compare two runs on the same revision.

**Start with open standards.** Both SDKs are thin wrappers over the official
OpenTelemetry SDKs and send OTLP over HTTP. PostgreSQL is the system of record;
MinIO or any S3-compatible store holds captured content.

<div align="center">
  <img src="./.github/assets/trace-detail.png" width="100%" alt="Runprism trace detail with parent run, LLM spans, failed tool call, cost, tokens, and captured input" />
  <sub>A failed tool call stays connected to its parent run, cost, tokens, and captured input.</sub>
</div>

## Quick start

### Requirements

- Node.js 24+ and pnpm 12+
- Docker with Compose
- Python 3.11+ only if you are changing the Python SDK

```bash
git clone https://github.com/DraskyChen/Runprism.git
cd Runprism
cp .env.example .env

pnpm install
pnpm contracts:build
pnpm infra:up
pnpm db:migrate
pnpm metrics:backfill
pnpm dev
```

Open [http://localhost:3000/console](http://localhost:3000/console). Local
development uses `RUNPRISM_AUTH_MODE=dev`; production requires OIDC.

If Docker uses a non-default context:

```bash
DOCKER_CONTEXT=orbstack pnpm infra:up
```

Set `JUDGE_API_KEY` in `.env`, then run the included examples:

```bash
pnpm examples:ts
# or
pnpm examples:python
```

Example agent decisions use the real DeepSeek model; tool calls use repeatable
local fixtures.

## Send your first trace

Install the TypeScript SDK:

```bash
npm install runprism-otel-sdk@0.2.0
```

```ts
import {
  configureTracing,
  shutdownTracing,
  withAgentRun,
  withLlmCall,
  withToolCall,
} from "runprism-otel-sdk";

await configureTracing({
  serviceName: "support-agent",
  serviceVersion: "1.4.0",
  appName: "customer-support",
  environment: "prod",
  endpoint: "https://runprism.example.com/v1/traces",
  headers: {
    authorization: `Bearer ${process.env.RUNPRISM_INGEST_TOKEN}`,
  },
});

try {
  await withAgentRun(
    {
      sessionId: "session-123",
      taskType: "support",
      inputSummary: "Resolve a duplicate subscription",
    },
    async (run) => {
      await withLlmCall(
        {
          provider: "deepseek",
          requestModel: "deepseek-flash",
          inputTokens: 420,
          outputTokens: 80,
        },
        async () => "Call the subscription tool.",
      );

      await withToolCall(
        {
          name: "cancel_subscription",
          argsSummary: '{"subscriptionId":"sub-b"}',
        },
        async () => ({ cancelled: true }),
      );

      run.complete("success", "final_answer");
    },
  );
} finally {
  await shutdownTracing();
}
```

For full prompt and response capture, set `contentCapture: "full"` and provide
`contentToken`. See the [examples](examples/README.md) for success, tool
failure, retrieval, multi-agent, and DeepSeek runs.

## SDKs

Both SDKs expose the same `0.1` telemetry contract. Version `0.2.0` uses the
new `runprism-otel-sdk` package name. The legacy `agent-ops-otel-sdk@0.2.0`
packages remain frozen on the Registry but are no longer published or
maintained.

| Runtime | Install | Import | Release |
| --- | --- | --- | --- |
| TypeScript / Node.js 20+ | `npm install runprism-otel-sdk@0.2.0` | `runprism-otel-sdk` | [npm](https://www.npmjs.com/package/runprism-otel-sdk) |
| Python 3.11+ | `pip install runprism-otel-sdk==0.2.0` | `runprism` | [PyPI](https://pypi.org/project/runprism-otel-sdk/0.2.0/) |

The npm package is ESM-only. Both runtimes are verified on their minimum
runtime and published under `sdk-v*` GitHub tags.

- [TypeScript SDK guide](packages/sdk-typescript/README.md)
- [Python SDK guide](packages/sdk-python/README.md)
- [SDK release and compatibility runbook](docs/sdk-release.md)
- [Migrate from Agent Ops SDK names](docs/migrating-to-runprism.md)

## What is included

| Observe | Improve | Operate |
| --- | --- | --- |
| Trace search, execution tree, waterfall, Sessions | Candidate pagination, reviews, human scores | Project switching, scoped Project API Tokens, OIDC roles |
| Run and quality dashboards: feedback, eval pass rate, average score | Output/trajectory/Judge evaluation, human calibration | Content permissions, audit, retention, project alerts |
| Complete content and shareable links | Immutable datasets, 2–5 experiment comparison, CI gates | Compose, migrations, 9M-span capacity and restore drills |
| Multi-version Prompt registry with snapshots and diffs | Evaluator/trajectory templates and operational links | Checksummed backups and guarded retention |

## Architecture

```mermaid
flowchart LR
  Agent["Agent application"] --> SDK["TypeScript / Python SDK"]
  SDK -->|"Project Token + OTLP"| Ingest["Ingest API"]
  Ingest --> PG[("PostgreSQL")]
  Ingest --> S3[("S3 / MinIO")]
  Console["Runprism console"] --> API["Project-scoped REST API"]
  API --> PG
  API --> S3
  CI["CLI / GitHub Action"] --> API
  Worker["Trace · metrics · eval · alert workers"] --> PG
  Worker --> S3
  Worker --> Feishu["Feishu alerts"]
```

The deployment is a modular monolith with `web`, `server`, `worker`, and a
one-shot migration process. Every human and machine request carries project
context. PostgreSQL is the system of record; MinIO/S3 stores captured content
and Judge audit objects. CI uses a scoped Project Token to run datasets and
produce experiments without reusing human SSO.

Read [Architecture](docs/architecture.md) and
[Code Architecture](docs/code-architecture.md) for the design decisions and
enforced module boundaries.

### Production Compose

```bash
cp .env.production.example .env.production

pnpm release:config
pnpm release:build
pnpm release:up
```

The `migrate` service runs before Server and Worker. Web listens on
`http://127.0.0.1:8080` by default; the MinIO console is bound to local port
`9001`. See the [release runbook](docs/release-runbook.md) before deploying.

## Project status

Runprism is **0.1 alpha / running in production**. The trace-to-evaluation,
human-calibration, release-gate, and alerting loop is implemented and exercised
against PostgreSQL, MinIO, OIDC, and the production Compose target.

Available today:

- OTLP ingest, trace aggregation, query, content storage, and SDKs
- Dashboards, Trace/Session inspection, reviews, candidate pagination, and quality KPIs
- Dataset revisions, rule/trajectory/Judge evaluation, comparison, calibration, and CI APIs/CLI/GitHub Action
- Name-based multi-version Prompt registry with immutable snapshots, diffs, and operational links
- Project switching, scoped Project API Tokens, capture policies, and isolation tests
- OIDC roles, content audit/retention, project alerts, Feishu cards, operational health, and Compose
- A 9M-span 30-day capacity baseline, production checksummed backups, and a same-scale restore drill

Before production acceptance:

- Real Feishu-group and real GitHub CI pilots
- Concurrent OTLP, all-worker, and full-content-retention load testing
- Scheduled offsite encrypted backup, ownership, committed RPO, and approval drill

## Development

```bash
pnpm check
pnpm test:integration
pnpm --filter @runprism/web build
```

`pnpm test:integration` requires the migrated development stack. It validates
filters, feedback idempotency, reviews, operations health, expired-content
auditing, metric rollups, and dashboard queries against the real database.

Capacity and recovery commands:

```bash
CAPACITY_TEST_DATABASE_URL=... pnpm capacity:test
pnpm backup
CONFIRM_RESTORE=yes pnpm restore /path/to/runprism-snapshot
```

Restore stops the application and fully replaces PostgreSQL and the object
bucket. See [Capacity](docs/capacity.md) and
[Backup & Restore](docs/backup-restore.md) for measured results and operating
requirements.

## Documentation

| Topic | Document |
| --- | --- |
| Product architecture diagram | [Interactive HTML](docs/product-architecture.html) |
| Brand and visual identity | [Brand guide](docs/brand.md) |
| System design | [Architecture](docs/architecture.md) |
| Module boundaries | [Code Architecture](docs/code-architecture.md) |
| Run the SDK examples | [Examples](examples/README.md) |
| Publish compatible SDK versions | [SDK release](docs/sdk-release.md) |
| Migrate infrastructure names | [Infrastructure migration](docs/migrating-infrastructure.md) |
| Deploy a single team | [Release runbook](docs/release-runbook.md) |
| Review capacity evidence | [Capacity baseline](docs/capacity.md) |
| Back up and restore | [Backup & Restore](docs/backup-restore.md) |
| Model pricing | [Pricing](docs/pricing.md) |
| Optimization and delivery plan | [Optimization plan](docs/optimization-plan.zh-CN.md) |

## License

Apache-2.0. See [LICENSE](LICENSE).
