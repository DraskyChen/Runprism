from __future__ import annotations

import base64
import hashlib
import hmac
import json
from datetime import UTC, datetime

from opentelemetry.sdk.trace.export import SpanExportResult

from runprism import (
    get_telemetry_health,
    reset_telemetry_health,
    resolve_capture_policy,
)
from runprism.runtime import _CountingSpanExporter

KEY = "x" * 40


def test_accepts_a_valid_signed_policy() -> None:
    signed = sign(
        {
            "schema": "runprism.capture.v1",
            "projectId": "00000000-0000-4000-8000-000000000010",
            "environment": "staging",
            "captureMode": "full",
            "sampleRate": 0.25,
            "version": 2,
            "issuedAt": "2026-12-10T00:00:00.000Z",
            "expiresAt": "2027-12-10T00:00:00.000Z",
        }
    )

    policy = resolve_capture_policy(
        {
            "RUNPRISM_CAPTURE_CONFIG": signed,
            "RUNPRISM_CAPTURE_CONFIG_KEY": KEY,
        },
        datetime(2026, 12, 10, 1, tzinfo=UTC),
    )

    assert policy.status == "signed"
    assert policy.capture_mode == "full"
    assert policy.sample_rate == 0.25
    assert policy.version == 2


def test_invalid_signature_falls_back_and_counts_rejection() -> None:
    reset_telemetry_health()
    policy = resolve_capture_policy(
        {
            "RUNPRISM_CAPTURE_CONFIG": "v1.invalid.signature",
            "RUNPRISM_CAPTURE_CONFIG_KEY": KEY,
        },
        datetime(2026, 12, 10, 1, tzinfo=UTC),
    )

    assert policy.capture_mode == "metadata_only"
    assert policy.status == "invalid"
    assert get_telemetry_health()["configRejected"] == 1


def test_failed_exports_are_counted_without_raising() -> None:
    reset_telemetry_health()

    class FailingExporter:
        def export(self, spans: object) -> SpanExportResult:
            return SpanExportResult.FAILURE

        def shutdown(self) -> None:
            return None

        def force_flush(self, timeout_millis: int = 30_000) -> bool:
            return True

    exporter = _CountingSpanExporter(FailingExporter())  # type: ignore[arg-type]
    exporter.export([])

    assert get_telemetry_health()["exportFailures"] == 1


def sign(payload: dict[str, object]) -> str:
    encoded = _b64encode(json.dumps(payload).encode())
    signature = _b64encode(
        hmac.new(KEY.encode(), encoded.encode(), hashlib.sha256).digest()
    )
    return f"v1.{encoded}.{signature}"


def _b64encode(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).decode().rstrip("=")
