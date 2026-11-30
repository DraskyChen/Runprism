# Agent Ops SDK compatibility package

This package is a deprecated compatibility entry point for
[`runprism-otel-sdk`](https://www.npmjs.com/package/runprism-otel-sdk).

Existing imports continue to work:

```ts
import { configureTracing } from "agent-ops-otel-sdk";
```

New integrations should migrate to:

```bash
npm install runprism-otel-sdk@0.2.0
```

```ts
import { configureTracing } from "runprism-otel-sdk";
```

This redirect package will remain available during the migration window. See
the [migration guide](../../docs/migrating-to-runprism.md).
