# Agent Ops SDK compatibility package

This package is a deprecated compatibility entry point for
[`runprism-otel-sdk`](https://pypi.org/project/runprism-otel-sdk/0.2.0/).

Existing imports continue to work:

```python
from agent_ops import configure_tracing
```

New integrations should migrate to:

```bash
pip install runprism-otel-sdk==0.2.0
```

```python
from runprism import configure_tracing
```

This redirect package will remain available during the migration window. See
the [migration guide](../../docs/migrating-to-runprism.md).
