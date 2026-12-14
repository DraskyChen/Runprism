# Runprism Python SDK

OpenTelemetry tracing helpers for Python agents that send traces to Runprism.

Current release: [`0.2.0`](https://github.com/DraskyChen/Runprism/releases/tag/sdk-v0.2.0)
on [PyPI](https://pypi.org/project/runprism-otel-sdk/0.2.0/).

## Requirements

- Python 3.11 or newer
- A Runprism OTLP endpoint and ingest token

## Install

```bash
pip install runprism-otel-sdk==0.2.0
```

## Quick start

```python
import os

from runprism import (
    Environment,
    TracingConfig,
    agent_run,
    configure_tracing,
    llm_call,
    shutdown_tracing,
    tool_call,
)

configure_tracing(
    TracingConfig(
        service_name="support-agent",
        service_version="1.4.0",
        app_name="customer-support",
        environment=Environment.PROD,
        endpoint="https://runprism.example.com/v1/traces",
        headers={
            "authorization": f"Bearer {os.environ['RUNPRISM_INGEST_TOKEN']}"
        },
    )
)

try:
    with agent_run(
        session_id="session-123",
        task_type="support",
        input_summary="Resolve a duplicate subscription",
    ) as run:
        with llm_call(
            provider="deepseek",
            request_model="deepseek-flash",
            input_tokens=420,
            output_tokens=80,
        ):
            pass

        with tool_call(
            name="cancel_subscription",
            args_summary='{"subscriptionId":"sub-b"}',
        ):
            pass

        run.complete("success", "final_answer")
finally:
    shutdown_tracing()
```

To capture complete input and output content, set `content_capture=True` and
provide `content_token`. Captured content is redacted and uploaded through the
Runprism server before its content ID is attached to the span.

Projects can also provide a signed capture policy through
`RUNPRISM_CAPTURE_CONFIG`. The SDK verifies it locally with
`RUNPRISM_CAPTURE_CONFIG_KEY`, applies root-run sampling, and falls back to
`metadata_only` when the configuration is missing, expired, or invalid.
`get_telemetry_health()` reports rejected configuration and export failures.

The package exposes `__version__`, contract constants such as `Attr`, and
helpers for `agent.run`, `llm.call`, `tool.call`, `retrieval`, and `sub_agent`
spans.

## Regression datasets

Use a Project API Token with `datasets:read`, `datasets:content:read`, and
`experiments:run` scopes:

```python
from pathlib import Path
from runprism import run_dataset

result = run_dataset(
    dataset_id=dataset_id,
    revision_id=revision_id,
    token=os.environ["RUNPRISM_PROJECT_TOKEN"],
    evaluator_ids=[evaluator_id],
    prompt={
        "name": "support-agent",
        "content": Path("prompt.txt").read_text(),
    },
    run=lambda item, context: agent(item.input),
)

print(result.experiment["experimentId"])
```

`run_dataset` reads each snapshot, runs cases with bounded concurrency, creates
an `agent.run` root Span per case, flushes traces, creates an experiment, and
polls until the worker finishes. Configure full content capture for dataset
runs; `metadata_only` traces are not eligible for evaluation.

## OpenAI-compatible clients

`wrap_openai` instruments sync and async OpenAI-compatible clients, including
streaming `chat.completions.create` and `responses.create` calls. Token usage,
DeepSeek cache-hit tokens, and finish reasons are recorded automatically.

```python
from openai import OpenAI
from runprism import wrap_openai

client = wrap_openai(
    OpenAI(base_url="https://api.deepseek.com"),
)
response = client.chat.completions.create(
    model="deepseek-flash",
    messages=[{"role": "user", "content": "Hello"}],
)
```

Use `@trace_tool(name="query_order")` for tool functions that are not already
wrapped with `tool_call`. Set `capture_content=True` only when Runprism content
capture is enabled for the task.

## License

Apache-2.0. See [LICENSE](LICENSE).
