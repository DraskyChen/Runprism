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

The `0.2.0` release also publishes the old package name as a re-export-only
compatibility package.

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

The `0.2.0` release also publishes the old `agent-ops-otel-sdk` distribution.
It re-exports `runprism` through an `agent_ops` compatibility module and emits
a deprecation warning.

## What did not change

- OTLP endpoint paths such as `/v1/traces`
- the telemetry schema version `0.1`
- `agent.*` and `gen_ai.*` attribute names
- captured content payload formats
- existing server data

## Deprecation window

The compatibility packages will remain through at least one subsequent minor
release. Server environment variables and deployment identifiers migrate in a
separate step so existing installations are not broken by the SDK rename.
