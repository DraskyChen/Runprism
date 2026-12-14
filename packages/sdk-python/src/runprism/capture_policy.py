from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from .health import record_telemetry_health

PROJECT_ID = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-"
    r"[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
    re.IGNORECASE,
)


@dataclass(frozen=True, slots=True)
class CapturePolicy:
    status: str
    capture_mode: str
    sample_rate: float
    version: int
    project_id: str | None = None
    environment: str | None = None


DEFAULT_CAPTURE_POLICY = CapturePolicy(
    status="missing",
    capture_mode="metadata_only",
    sample_rate=1,
    version=1,
)


def resolve_capture_policy(
    environment: Mapping[str, str] | None = None,
    now: datetime | None = None,
) -> CapturePolicy:
    env = environment if environment is not None else os.environ
    compact = env.get("RUNPRISM_CAPTURE_CONFIG", "").strip()
    if not compact:
        return DEFAULT_CAPTURE_POLICY
    signing_key = env.get("RUNPRISM_CAPTURE_CONFIG_KEY", "").strip()
    if len(signing_key) < 32:
        record_telemetry_health("configRejected")
        return CapturePolicy("invalid", "metadata_only", 1, 1)

    parts = compact.split(".")
    if len(parts) != 3 or parts[0] != "v1":
        record_telemetry_health("configRejected")
        return CapturePolicy("invalid", "metadata_only", 1, 1)
    encoded, signature = parts[1], parts[2]
    expected = hmac.new(
        signing_key.encode(),
        encoded.encode(),
        hashlib.sha256,
    ).digest()
    try:
        actual = _b64decode(signature)
        payload = json.loads(_b64decode(encoded))
    except (ValueError, TypeError, json.JSONDecodeError):
        record_telemetry_health("configRejected")
        return CapturePolicy("invalid", "metadata_only", 1, 1)
    if not hmac.compare_digest(expected, actual) or not _valid_payload(
        payload,
        now or datetime.now(UTC),
    ):
        record_telemetry_health("configRejected")
        return CapturePolicy("invalid", "metadata_only", 1, 1)
    return CapturePolicy(
        status="signed",
        capture_mode=payload["captureMode"],
        sample_rate=float(payload["sampleRate"]),
        version=int(payload["version"]),
        project_id=payload["projectId"],
        environment=payload["environment"],
    )


def _valid_payload(payload: Any, now: datetime) -> bool:
    if not isinstance(payload, dict):
        return False
    expected_keys = {
        "schema",
        "projectId",
        "environment",
        "captureMode",
        "sampleRate",
        "version",
        "issuedAt",
        "expiresAt",
    }
    if set(payload) != expected_keys:
        return False
    if payload.get("schema") != "runprism.capture.v1":
        return False
    if not isinstance(payload.get("projectId"), str) or not PROJECT_ID.fullmatch(
        payload["projectId"]
    ):
        return False
    if payload.get("environment") not in {"prod", "staging", "dev", "test"}:
        return False
    if payload.get("captureMode") not in {"full", "metadata_only"}:
        return False
    sample_rate = payload.get("sampleRate")
    if (
        not isinstance(sample_rate, (int, float))
        or isinstance(sample_rate, bool)
        or sample_rate < 0
        or sample_rate > 1
    ):
        return False
    version = payload.get("version")
    if not isinstance(version, int) or isinstance(version, bool) or version <= 0:
        return False
    try:
        expires_at = datetime.fromisoformat(
            str(payload.get("expiresAt")).replace("Z", "+00:00")
        )
    except ValueError:
        return False
    return expires_at > now


def _b64decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
