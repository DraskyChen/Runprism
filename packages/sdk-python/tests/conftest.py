from __future__ import annotations

from collections.abc import Iterator

import pytest
from opentelemetry.sdk.trace.export.in_memory_span_exporter import (
    InMemorySpanExporter,
)

from runprism import Environment, TracingConfig, configure_tracing, shutdown_tracing


@pytest.fixture(scope="session")
def span_exporter() -> Iterator[InMemorySpanExporter]:
    exporter = InMemorySpanExporter()
    configure_tracing(
        TracingConfig(
            service_name="runprism-sdk-tests",
            service_version="1.2.3",
            app_name="runprism-tests",
            environment=Environment.TEST,
            endpoint="http://127.0.0.1:4318/v1/traces",
            span_exporter=exporter,
            simple_exporter=True,
        )
    )
    yield exporter
    shutdown_tracing()
