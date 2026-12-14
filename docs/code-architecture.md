# Runprism Code Architecture

[简体中文](code-architecture.zh-CN.md)

Status: implementation constraints  
Scope: `apps/*`, `packages/contracts`, and `packages/sdk-*`

The system goals and logical data model are documented in [Architecture](architecture.md). This document defines how the code preserves those boundaries.

## Principles

1. Start with a modular monolith. Web, Server, and Worker are separate processes, but internal modules remain explicit and independently testable.
2. Dependencies point inward. HTTP and PostgreSQL adapters may depend on application ports; the application layer must not depend on Fastify, `pg`, or protobuf libraries.
3. Keep one composition root per process. Entry points load configuration and construct adapters. Business code does not read environment variables.
4. Define cross-process DTOs once in `packages/contracts`.
5. Spans are facts; Trace records are projections. Aggregation decisions are pure functions, and persistence remains in adapters.

## Dependency Direction

```text
entry / composition
        |
        v
HTTP delivery --> application use cases --> ports
                                            ^
                                            |
                         PostgreSQL / OTLP adapters

contracts <---- server and web consumers
web shell ----> feature ----> shared HTTP client
```

Architecture checks prevent HTTP routes from importing database or OTLP adapters, application code from importing infrastructure libraries, adapters from depending back on HTTP, and Web features from depending on app-shell files.

## Server

`app.ts` owns Fastify delivery concerns. `application/*` defines ingest, query,
project/token, feedback, review/calibration, candidate, metrics, evaluation,
Prompt, alert, operations, and human-auth use cases plus ports.
`infrastructure/otlp/*` handles protobuf, `infrastructure/auth/*` owns identity
providers, and `infrastructure/postgres/*` owns SQL. `composition.ts` is the
only production wiring point.

The OTLP path is:

```text
authenticate -> ingest use case -> decode -> persist canonical spans -> encode partial success
```

The query path is:

```text
HTTP query -> TraceQueryService -> normalized filters -> TraceReadRepository -> PostgreSQL
```

Human requests use opaque server-side sessions created through OIDC
Authorization Code + PKCE. Application SDK requests continue to use separate
hashed Project API Tokens with scopes. Every project resource read, mutation,
content access, and direct ID is validated against the active project.

## Web

Web features are split by product domain: projects/settings, metrics,
candidates, traces, evaluations, prompts, datasets, and operations. API adapters
convert shared contracts into UI-specific models. Production model names do not
carry a mock prefix.

## Worker

`domain/trace-aggregation.ts` computes an `AggregatedTrace` from stored spans
without I/O. `domain/trajectory.ts` normalizes ordered tool steps and
`domain/llm-judge.ts` owns prompt/response validation. Application workers
cover aggregation, metric rollup, experiments, online evaluation, and alerts;
PostgreSQL adapters own row locking and SQL.

## Contracts

`packages/contracts` contains both generated telemetry identifiers and the stable HTTP API DTOs. New cross-process fields are added to contracts first, then mapped by server adapters and web feature adapters. Duplicate DTO definitions outside contracts fail the architecture check.

`packages/metrics` contains the shared pure metric definitions consumed by both
the Server query service and the Worker rollup builder. It owns status
denominators, software latency histograms, percentile estimation, and time
bucketing so those rules cannot diverge between processes.

The current suite includes project-scoped runtime/quality metrics, feedback and
online-evaluation denominators, 50ms–30min latency buckets, Prompt version
comparison, trajectory-aware evaluators, human/Judge calibration, and
project-level alerts.

## Enforcement

```bash
pnpm architecture:check
```

The check is part of `pnpm check`. The current rules and remaining implementation debt are documented in the [Chinese code architecture guide](code-architecture.zh-CN.md).
