from __future__ import annotations

from threading import Lock

_lock = Lock()
_counters = {
    "configRejected": 0,
    "contentDropped": 0,
    "exportFailures": 0,
    "droppedSpans": 0,
}


def record_telemetry_health(key: str, value: int = 1) -> None:
    with _lock:
        _counters[key] = _counters.get(key, 0) + value


def get_telemetry_health() -> dict[str, int]:
    with _lock:
        return dict(_counters)


def reset_telemetry_health() -> None:
    with _lock:
        for key in _counters:
            _counters[key] = 0
