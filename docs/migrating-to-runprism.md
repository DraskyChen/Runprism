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
- `AGENT_OPS_INGEST_TOKEN` remains accepted as a legacy server fallback

## Deprecation window

The compatibility packages will remain through at least one subsequent minor
release. New server deployments should use `RUNPRISM_INGEST_TOKEN`; the legacy
`AGENT_OPS_INGEST_TOKEN` remains accepted during the migration window.

The server also prefers `RUNPRISM_SERVER_HOST`, `RUNPRISM_SERVER_PORT`,
`RUNPRISM_AUTH_MODE`, `RUNPRISM_DEV_*`, and `RUNPRISM_SESSION_TTL_HOURS`.
Their existing `AGENT_OPS_*` aliases continue to work during this window.

## Browser cookies

Human sessions and OIDC login state now prefer the `runprism_session` and
`runprism_oidc_state` cookies. During the migration window, the server also
reads and writes the legacy `agent_ops_session` and `agent_ops_oidc_state`
cookies so rolling deployments and existing browser sessions continue to work.
Logout clears and revokes both cookie generations.
