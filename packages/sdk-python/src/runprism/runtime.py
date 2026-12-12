from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from threading import Lock
from urllib.parse import urlparse, urlunparse

from opentelemetry import trace
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import ReadableSpan, TracerProvider
from opentelemetry.sdk.trace.export import (
    BatchSpanProcessor,
    SimpleSpanProcessor,
    SpanExporter,
    SpanExportResult,
)

from ._version import __version__ as _SDK_VERSION
from .capture_policy import resolve_capture_policy
from .content import (
    ContentCaptureConfig,
    clear_content_capture,
    configure_content_capture,
)
from .generated import SCHEMA_VERSION, SDK_NAME, Environment
from .health import record_telemetry_health

_lock = Lock()
_provider: TracerProvider | None = None
_service_version: str | None = None
_trace_endpoint: str | None = None


@dataclass(frozen=True, slots=True)
class TracingConfig:
    service_name: str
    service_version: str
    app_name: str
    environment: Environment
    endpoint: str
    headers: Mapping[str, str] | None = None
    team: str | None = None
    span_exporter: SpanExporter | None = None
    simple_exporter: bool = False
    content_capture: bool | None = None
    capture_environment: Mapping[str, str] | None = None
    content_endpoint: str | None = None
    content_token: str | None = None
    content_timeout_seconds: float = 1.0
    content_max_bytes: int = 2 * 1024 * 1024


def configure_tracing(config: TracingConfig) -> None:
    global _provider, _service_version, _trace_endpoint

    with _lock:
        if _provider is not None:
            raise RuntimeError("Runprism tracing has already been configured")

        attributes = {
            "service.name": config.service_name,
            "service.version": config.service_version,
            "deployment.environment.name": config.environment.value,
            "agent.app.name": config.app_name,
            "agent.sdk.name": SDK_NAME,
            "agent.sdk.version": _SDK_VERSION,
            "agent.schema.version": SCHEMA_VERSION,
        }
        if config.team is not None:
            attributes["agent.team"] = config.team

        exporter = _CountingSpanExporter(
            config.span_exporter
            or OTLPSpanExporter(
                endpoint=config.endpoint,
                headers=dict(config.headers or {}),
            )
        )
        provider = TracerProvider(resource=Resource.create(attributes))
        processor = (
            SimpleSpanProcessor(exporter)
            if config.simple_exporter
            else BatchSpanProcessor(exporter)
        )
        provider.add_span_processor(processor)
        trace.set_tracer_provider(provider)
        _provider = provider
        _service_version = config.service_version
        _trace_endpoint = config.endpoint
        capture_policy = resolve_capture_policy(config.capture_environment)
        capture_mode = (
            "full"
            if config.content_capture is True
            else "metadata_only"
            if config.content_capture is False
            else capture_policy.capture_mode
        )
        configure_content_capture(
            ContentCaptureConfig(
                enabled=capture_mode == "full",
                mode=capture_mode,
                sample_rate=(
                    capture_policy.sample_rate
                    if config.content_capture is None
                    else 1.0
                ),
                endpoint=config.content_endpoint
                or _content_endpoint(config.endpoint),
                owner_app=config.app_name,
                token=config.content_token,
                timeout_seconds=config.content_timeout_seconds,
                max_bytes=config.content_max_bytes,
            )
        )


def get_tracer() -> trace.Tracer:
    return trace.get_tracer(SDK_NAME, _SDK_VERSION)


def shutdown_tracing() -> None:
    global _provider, _service_version, _trace_endpoint

    with _lock:
        if _provider is None:
            return
        _provider.shutdown()
        _provider = None
        _service_version = None
        _trace_endpoint = None
        clear_content_capture()


def force_flush_tracing(timeout_millis: int = 30_000) -> bool:
    provider = _provider
    return True if provider is None else provider.force_flush(timeout_millis)


def get_configured_service_version() -> str | None:
    return _service_version


def get_configured_base_url() -> str | None:
    endpoint = _trace_endpoint
    if endpoint is None:
        return None
    parsed = urlparse(endpoint)
    return urlunparse((parsed.scheme, parsed.netloc, "", "", "", ""))


def _content_endpoint(trace_endpoint: str) -> str:
    parsed = urlparse(trace_endpoint)
    return urlunparse(
        (
            parsed.scheme,
            parsed.netloc,
            "/api/v1/content",
            "",
            "",
            "",
        )
    )


class _CountingSpanExporter(SpanExporter):
    def __init__(self, delegate: SpanExporter) -> None:
        self._delegate = delegate

    def export(self, spans: Sequence[ReadableSpan]) -> SpanExportResult:
        result = self._delegate.export(spans)
        if result is not SpanExportResult.SUCCESS:
            record_telemetry_health("exportFailures")
            record_telemetry_health("droppedSpans", len(spans))
        return result

    def shutdown(self) -> None:
        self._delegate.shutdown()

    def force_flush(self, timeout_millis: int = 30_000) -> bool:
        return self._delegate.force_flush(timeout_millis)

