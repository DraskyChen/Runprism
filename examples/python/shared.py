from __future__ import annotations

import os
import time
from pathlib import Path

from dotenv import load_dotenv
from runprism import Environment, TracingConfig, configure_tracing

load_dotenv(Path(__file__).resolve().parents[2] / ".env")


def configure_examples() -> None:
    ingest_token = os.getenv("RUNPRISM_INGEST_TOKEN") or os.getenv(
        "AGENT_OPS_INGEST_TOKEN"
    )
    configure_tracing(
        TracingConfig(
            service_name="runprism-python-examples",
            service_version="0.1.0",
            app_name="runprism-python-examples",
            environment=Environment.STAGING,
            endpoint=os.getenv(
                "OTEL_EXPORTER_OTLP_ENDPOINT",
                "http://127.0.0.1:4318/v1/traces",
            ),
            headers=(
                {"authorization": f"Bearer {ingest_token}"}
                if ingest_token
                else None
            ),
            content_capture=True,
            content_token=ingest_token,
        )
    )


def sleep(milliseconds: int) -> None:
    time.sleep(milliseconds / 1000)

