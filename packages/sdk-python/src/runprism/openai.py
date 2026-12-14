from __future__ import annotations

import inspect
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field
from functools import wraps
from typing import Any, TypeVar, cast

from opentelemetry import context as otel_context
from opentelemetry import trace
from opentelemetry.context import Context
from opentelemetry.trace import Span, Status, StatusCode

from .attributes import common_attributes, record_error
from .content import capture_content
from .generated import Attr, ErrorCategory, ToolType
from .runtime import get_tracer
from .tracing import tool_call

_Function = TypeVar("_Function", bound=Callable[..., Any])


@dataclass(frozen=True, slots=True)
class StreamedOutput:
    text: str
    chunks: tuple[object, ...]


@dataclass(slots=True)
class _Telemetry:
    input_tokens: int | None = None
    output_tokens: int | None = None
    cached_tokens: int | None = None
    reasoning_tokens: int | None = None
    response_model: str | None = None
    finish_reasons: tuple[str, ...] | None = None
    streaming: bool | None = None


@dataclass(slots=True)
class _StreamState:
    text: str = ""
    chunks: list[object] = field(default_factory=list)
    telemetry: _Telemetry = field(default_factory=_Telemetry)


class _WrappedOpenAI:
    def __init__(
        self,
        client: object,
        *,
        provider: str,
        name: str | None,
        capture_content: bool,
        input_content: Callable[[Mapping[str, Any]], object] | None,
        output_content: Callable[[object, StreamedOutput], object] | None,
    ) -> None:
        self._client = client
        self._provider = provider
        self._name = name
        self._capture_content = capture_content
        self._input_content = input_content
        self._output_content = output_content

    @property
    def chat(self) -> object:
        chat = cast(Any, self._client).chat
        return _WrappedChat(chat, self)

    @property
    def responses(self) -> object:
        responses = cast(Any, self._client).responses
        return _WrappedResource(responses, "openai.responses", self)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._client, name)


class _WrappedChat:
    def __init__(self, chat: object, parent: _WrappedOpenAI) -> None:
        self._chat = chat
        self._parent = parent

    @property
    def completions(self) -> object:
        return _WrappedResource(
            cast(Any, self._chat).completions,
            "openai.chat.completions",
            self._parent,
        )

    def __getattr__(self, name: str) -> Any:
        return getattr(self._chat, name)


class _WrappedResource:
    def __init__(
        self,
        resource: object,
        default_name: str,
        parent: _WrappedOpenAI,
    ) -> None:
        self._resource = resource
        self._default_name = default_name
        self._parent = parent

    def create(self, *args: object, **kwargs: object) -> object:
        create = cast(Any, self._resource).create
        request = _request_mapping(args, kwargs)
        return _instrument_create(
            create,
            args,
            kwargs,
            request,
            self._parent._name or self._default_name,
            self._parent,
        )

    def __getattr__(self, name: str) -> Any:
        return getattr(self._resource, name)


def wrap_openai(
    client: object,
    *,
    provider: str | None = None,
    name: str | None = None,
    capture_content: bool = False,
    input_content: Callable[[Mapping[str, Any]], object] | None = None,
    output_content: Callable[[object, StreamedOutput], object] | None = None,
) -> object:
    """Wrap an OpenAI-compatible sync, async, or streaming client."""
    if client is None:
        raise TypeError("wrap_openai expects a client object")
    selected_provider = provider or _infer_provider(
        getattr(client, "base_url", None)
    )
    return _WrappedOpenAI(
        client,
        provider=selected_provider,
        name=name,
        capture_content=capture_content,
        input_content=input_content,
        output_content=output_content,
    )


def trace_tool(
    *,
    name: str | None = None,
    tool_type: ToolType | str | None = None,
    **common: Any,
) -> Callable[[_Function], _Function]:
    """Decorate a sync or async tool function with a Runprism tool span."""

    def decorator(function: _Function) -> _Function:
        tool_name = name or function.__name__

        if inspect.iscoroutinefunction(function):

            @wraps(function)
            async def async_wrapper(*args: Any, **kwargs: Any) -> Any:
                with tool_call(
                    name=tool_name,
                    tool_type=tool_type,
                    **common,
                ) as handle:
                    handle.capture_input_content(
                        {"args": list(args), "kwargs": kwargs}
                    )
                    result = await function(*args, **kwargs)
                    handle.capture_output_content(result)
                    return result

            return async_wrapper  # type: ignore[return-value]

        @wraps(function)
        def sync_wrapper(*args: Any, **kwargs: Any) -> Any:
            with tool_call(
                name=tool_name,
                tool_type=tool_type,
                **common,
            ) as handle:
                handle.capture_input_content(
                    {"args": list(args), "kwargs": kwargs}
                )
                result = function(*args, **kwargs)
                handle.capture_output_content(result)
                return result

        return sync_wrapper  # type: ignore[return-value]

    return decorator


def _instrument_create(
    create: Callable[..., object],
    args: tuple[object, ...],
    kwargs: dict[str, object],
    request: Mapping[str, Any],
    name: str,
    parent: _WrappedOpenAI,
) -> object:
    request_model = _string(request.get("model")) or "unknown"
    streaming = request.get("stream") is True
    span = get_tracer().start_span(
        name,
        attributes={
            **common_attributes("llm.call"),
            Attr.GEN_AI_PROVIDER_NAME: parent._provider,
            Attr.GEN_AI_REQUEST_MODEL: request_model,
            **_optional(Attr.GEN_AI_REQUEST_TEMPERATURE, request.get("temperature")),
            **_optional(Attr.GEN_AI_REQUEST_TOP_P, request.get("top_p")),
            **_optional(Attr.GEN_AI_REQUEST_MAX_TOKENS, request.get("max_tokens")),
            **( {Attr.AGENT_LLM_STREAMING: True} if streaming else {}),
        },
    )
    span_context = trace.set_span_in_context(span)
    input_ref = (
        capture_content(
            "llm_input",
            parent._input_content(request)
            if parent._input_content is not None
            else request.get("messages", request.get("input", dict(request))),
        )
        if parent._capture_content
        else None
    )
    token = otel_context.attach(span_context)
    try:
        result = create(*args, **kwargs)
    except BaseException as error:
        _finish_error(span, input_ref, error)
        raise
    finally:
        otel_context.detach(token)

    if inspect.isawaitable(result):
        return _await_result(
            result,
            span,
            span_context,
            input_ref,
            parent,
            streaming,
        )
    return _attach_result(
        result,
        span,
        span_context,
        input_ref,
        parent,
        streaming,
    )


async def _await_result(
    result: Awaitable[object],
    span: Span,
    span_context: Context,
    input_ref: str | None,
    parent: _WrappedOpenAI,
    streaming: bool,
) -> object:
    try:
        resolved = await result
    except BaseException as error:
        _finish_error(span, input_ref, error)
        raise
    return _attach_result(
        resolved,
        span,
        span_context,
        input_ref,
        parent,
        streaming,
    )


def _attach_result(
    result: object,
    span: Span,
    span_context: Context,
    input_ref: str | None,
    parent: _WrappedOpenAI,
    streaming: bool,
) -> object:
    if streaming and hasattr(result, "__aiter__"):
        return _AsyncTracedStream(
            result,
            span,
            span_context,
            input_ref,
            parent,
        )
    if streaming and hasattr(result, "__iter__"):
        return _SyncTracedStream(
            result,
            span,
            span_context,
            input_ref,
            parent,
        )
    _finish_success(span, input_ref, result, parent)
    return result


class _SyncTracedStream:
    def __init__(
        self,
        stream: object,
        span: Span,
        span_context: Context,
        input_ref: str | None,
        parent: _WrappedOpenAI,
    ) -> None:
        self._stream = stream
        self._iterator = iter(stream)  # type: ignore[call-overload]
        self._span = span
        self._span_context = span_context
        self._input_ref = input_ref
        self._parent = parent
        self._state = _StreamState(telemetry=_Telemetry(streaming=True))
        self._finished = False

    def __iter__(self) -> _SyncTracedStream:
        return self

    def __next__(self) -> object:
        token = otel_context.attach(self._span_context)
        try:
            chunk = next(self._iterator)
        except StopIteration:
            self._finish()
            raise
        except BaseException as error:
            self._finish(error)
            raise
        finally:
            otel_context.detach(token)
        self._merge(chunk)
        return chunk

    def close(self) -> None:
        close = getattr(self._stream, "close", None)
        if callable(close):
            close()
        self._finish()

    def __enter__(self) -> _SyncTracedStream:
        return self

    def __exit__(self, *args: object) -> None:
        self.close()

    def __getattr__(self, name: str) -> Any:
        return getattr(self._stream, name)

    def _merge(self, chunk: object) -> None:
        self._state.chunks.append(chunk)
        _merge_telemetry(self._state.telemetry, _read_telemetry(chunk))
        self._state.text += _read_output_text(chunk)

    def _finish(self, error: BaseException | None = None) -> None:
        if self._finished:
            return
        self._finished = True
        if error is not None:
            _finish_error(self._span, self._input_ref, error)
            return
        _finish_success(
            self._span,
            self._input_ref,
            StreamedOutput(self._state.text, tuple(self._state.chunks)),
            self._parent,
            self._state.telemetry,
        )


class _AsyncTracedStream:
    def __init__(
        self,
        stream: object,
        span: Span,
        span_context: Context,
        input_ref: str | None,
        parent: _WrappedOpenAI,
    ) -> None:
        self._stream = stream
        self._iterator = stream.__aiter__()  # type: ignore[attr-defined]
        self._span = span
        self._span_context = span_context
        self._input_ref = input_ref
        self._parent = parent
        self._state = _StreamState(telemetry=_Telemetry(streaming=True))
        self._finished = False

    def __aiter__(self) -> _AsyncTracedStream:
        return self

    async def __anext__(self) -> object:
        token = otel_context.attach(self._span_context)
        try:
            chunk = await self._iterator.__anext__()
        except StopAsyncIteration:
            self._finish()
            raise
        except BaseException as error:
            self._finish(error)
            raise
        finally:
            otel_context.detach(token)
        self._merge(chunk)
        return chunk

    async def aclose(self) -> None:
        close = getattr(self._stream, "aclose", None)
        if callable(close):
            await close()
        self._finish()

    async def __aenter__(self) -> _AsyncTracedStream:
        return self

    async def __aexit__(self, *args: object) -> None:
        await self.aclose()

    def __getattr__(self, name: str) -> Any:
        return getattr(self._stream, name)

    def _merge(self, chunk: object) -> None:
        self._state.chunks.append(chunk)
        _merge_telemetry(self._state.telemetry, _read_telemetry(chunk))
        self._state.text += _read_output_text(chunk)

    def _finish(self, error: BaseException | None = None) -> None:
        if self._finished:
            return
        self._finished = True
        if error is not None:
            _finish_error(self._span, self._input_ref, error)
            return
        _finish_success(
            self._span,
            self._input_ref,
            StreamedOutput(self._state.text, tuple(self._state.chunks)),
            self._parent,
            self._state.telemetry,
        )


def _finish_success(
    span: Span,
    input_ref: str | None,
    response: object,
    parent: _WrappedOpenAI,
    telemetry: _Telemetry | None = None,
) -> None:
    actual = telemetry or _read_telemetry(response)
    span.set_attributes(_telemetry_attributes(actual))
    output_ref = (
        capture_content(
            "llm_output",
            parent._output_content(response, _streamed_output(response))
            if parent._output_content is not None
            else response,
        )
        if parent._capture_content
        else None
    )
    if input_ref is not None or output_ref is not None:
        span.set_attribute(Attr.AGENT_CONTENT_RECORDED, "full")
        if input_ref is not None:
            span.set_attribute(Attr.AGENT_INPUT_REF, input_ref)
        if output_ref is not None:
            span.set_attribute(Attr.AGENT_OUTPUT_REF, output_ref)
    span.set_status(Status(StatusCode.OK))
    span.end()


def _finish_error(
    span: Span,
    input_ref: str | None,
    error: BaseException,
) -> None:
    if input_ref is not None:
        span.set_attribute(Attr.AGENT_CONTENT_RECORDED, "full")
        span.set_attribute(Attr.AGENT_INPUT_REF, input_ref)
    span.set_status(Status(StatusCode.ERROR, str(error)))
    record_error(span, error, ErrorCategory.MODEL)
    span.end()


def _telemetry_attributes(telemetry: _Telemetry) -> dict[str, Any]:
    return {
        **_optional(Attr.GEN_AI_USAGE_INPUT_TOKENS, telemetry.input_tokens),
        **_optional(Attr.GEN_AI_USAGE_OUTPUT_TOKENS, telemetry.output_tokens),
        **_optional(Attr.AGENT_LLM_TOKENS_CACHED, telemetry.cached_tokens),
        **_optional(
            Attr.AGENT_LLM_TOKENS_REASONING,
            telemetry.reasoning_tokens,
        ),
        **_optional(Attr.GEN_AI_RESPONSE_MODEL, telemetry.response_model),
        **_optional(
            Attr.GEN_AI_RESPONSE_FINISH_REASONS,
            list(telemetry.finish_reasons)
            if telemetry.finish_reasons is not None
            else None,
        ),
        **_optional(Attr.AGENT_LLM_STREAMING, telemetry.streaming),
    }


def _read_telemetry(value: object) -> _Telemetry:
    response = _mapping(value)
    usage = _mapping(response.get("usage"))
    prompt_details = _mapping(usage.get("prompt_tokens_details"))
    completion_details = _mapping(usage.get("completion_tokens_details"))
    input_details = _mapping(usage.get("input_tokens_details"))
    output_details = _mapping(usage.get("output_tokens_details"))
    choices = response.get("choices", [])
    finish_reasons = (
        tuple(
            reason
            for choice in choices
            if isinstance(choice, Mapping)
            for reason in [_string(choice.get("finish_reason"))]
            if reason is not None
        )
        if isinstance(choices, list)
        else ()
    )
    return _Telemetry(
        input_tokens=_number(usage.get("prompt_tokens"))
        or _number(usage.get("input_tokens")),
        output_tokens=_number(usage.get("completion_tokens"))
        or _number(usage.get("output_tokens")),
        cached_tokens=_number(prompt_details.get("cached_tokens"))
        or _number(input_details.get("cached_tokens"))
        or _number(usage.get("prompt_cache_hit_tokens")),
        reasoning_tokens=_number(completion_details.get("reasoning_tokens"))
        or _number(output_details.get("reasoning_tokens")),
        response_model=_string(response.get("model")),
        finish_reasons=finish_reasons or None,
    )


def _merge_telemetry(target: _Telemetry, incoming: _Telemetry) -> None:
    for field_name in (
        "input_tokens",
        "output_tokens",
        "cached_tokens",
        "reasoning_tokens",
        "response_model",
        "finish_reasons",
    ):
        value = getattr(incoming, field_name)
        if value is not None:
            setattr(target, field_name, value)


def _read_output_text(value: object) -> str:
    response = _mapping(value)
    output_text = response.get("output_text")
    if isinstance(output_text, str):
        return output_text
    choices = response.get("choices")
    if isinstance(choices, list):
        parts: list[str] = []
        for choice in choices:
            item = _mapping(choice)
            text = item.get("text")
            if isinstance(text, str):
                parts.append(text)
                continue
            message = _mapping(item.get("message"))
            if isinstance(message.get("content"), str):
                parts.append(message["content"])
                continue
            delta = _mapping(item.get("delta"))
            if isinstance(delta.get("content"), str):
                parts.append(delta["content"])
        return "".join(parts)
    delta = _mapping(response.get("delta"))
    text = delta.get("text")
    return text if isinstance(text, str) else ""


def _streamed_output(value: object) -> StreamedOutput:
    if isinstance(value, StreamedOutput):
        return value
    return StreamedOutput(_read_output_text(value), ())


def _mapping(value: object) -> Mapping[str, Any]:
    if isinstance(value, Mapping):
        return value
    model_dump = getattr(value, "model_dump", None)
    if callable(model_dump):
        dumped = model_dump()
        return dumped if isinstance(dumped, Mapping) else {}
    attributes = getattr(value, "__dict__", None)
    if isinstance(attributes, Mapping):
        return attributes
    return {}


def _request_mapping(
    args: tuple[object, ...],
    kwargs: dict[str, object],
) -> Mapping[str, Any]:
    if args and isinstance(args[0], Mapping):
        return {**args[0], **kwargs}
    if "messages" in kwargs or "input" in kwargs:
        return kwargs
    return kwargs


def _infer_provider(base_url: object) -> str:
    return (
        "deepseek"
        if isinstance(base_url, str) and "deepseek" in base_url.lower()
        else "openai"
    )


def _optional(key: str, value: object | None) -> dict[str, Any]:
    return {key: value} if value is not None else {}


def _string(value: object | None) -> str | None:
    return value if isinstance(value, str) and value else None


def _number(value: object | None) -> int | None:
    return value if isinstance(value, int) and value >= 0 else None
