# Migrating to Runprism SDK names

Runprism `0.2.0` introduces new SDK package names and a new Python import
namespace. The telemetry contract remains `0.1`, and existing OTLP attribute
names such as `agent.span.type` are unchanged.

## TypeScript

Replace the package:

```bash
npm uninstall agent-ops-otel-sdk
npm install runprism-otel-sdk@0.2.0
```

Replace imports:

```diff
- import { configureTracing } from "agent-ops-otel-sdk";
+ import { configureTracing } from "runprism-otel-sdk";
```

The legacy `agent-ops-otel-sdk@0.2.0` package remains installable when pinned
exactly, but it is frozen and no longer receives releases.

## Python

Replace the distribution:

```bash
pip uninstall agent-ops-otel-sdk
pip install runprism-otel-sdk==0.2.0
```

Replace imports:

```diff
- from agent_ops import configure_tracing
+ from runprism import configure_tracing
```

The legacy `agent-ops-otel-sdk==0.2.0` distribution remains installable when
pinned exactly, but it is frozen and no longer receives releases.

## What did not change

- OTLP endpoint paths such as `/v1/traces`
- the telemetry schema version `0.1`
- `agent.*` and `gen_ai.*` attribute names
- captured content payload formats
- existing server data

## Deprecation window

New projects should use `runprism-otel-sdk` and import from `runprism`. The
Runprism server accepts only `RUNPRISM_*` environment variables and Runprism
session cookies.
