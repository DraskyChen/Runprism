from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Iterator
from types import SimpleNamespace

import pytest
from opentelemetry.sdk.trace.export.in_memory_span_exporter import (
    InMemorySpanExporter,
)

from runprism import (
    Attr,
    trace_tool,
    wrap_openai,
)


class FakeCompletions:
    async def create(self, **request: object) -> object:
        if request.get("stream") is True:
            return _stream()
        return FakeCompletion()


class FakeCompletion:
    def __init__(self) -> None:
        self.model = "deepseek-flash"
        self.choices = [{"finish_reason": "stop"}]
        self.usage = {
            "prompt_tokens": 120,
            "completion_tokens": 30,
            "prompt_cache_hit_tokens": 40,
        }

    def __iter__(self) -> Iterator[tuple[str, object]]:
        return iter(self.__dict__.items())


async def _stream() -> AsyncIterator[object]:
    yield {"model": "deepseek-flash", "choices": [{"delta": {"content": "hel"}}]}
    yield {
        "model": "deepseek-flash",
        "choices": [{"delta": {"content": "lo"}, "finish_reason": "stop"}],
        "usage": {
            "prompt_tokens": 10,
            "completion_tokens": 2,
            "prompt_tokens_details": {"cached_tokens": 4},
        },
    }


def _client() -> object:
    return SimpleNamespace(
        base_url="https://api.deepseek.com",
        chat=SimpleNamespace(completions=FakeCompletions()),
    )


def test_wraps_async_non_streaming_openai_call(
    span_exporter: InMemorySpanExporter,
) -> None:
    async def run() -> None:
        span_exporter.clear()
        client = wrap_openai(_client())
        response = await client.chat.completions.create(
            model="deepseek-flash",
            messages=[{"role": "user", "content": "hello"}],
        )

        assert response.model == "deepseek-flash"
        llm = span_exporter.get_finished_spans()[-1]
        assert llm.attributes[Attr.GEN_AI_PROVIDER_NAME] == "deepseek"
        assert llm.attributes[Attr.GEN_AI_USAGE_INPUT_TOKENS] == 120
        assert llm.attributes[Attr.GEN_AI_USAGE_OUTPUT_TOKENS] == 30
        assert llm.attributes[Attr.AGENT_LLM_TOKENS_CACHED] == 40
        assert llm.attributes[Attr.GEN_AI_RESPONSE_FINISH_REASONS] == ("stop",)

    asyncio.run(run())


def test_wraps_async_openai_stream(
    span_exporter: InMemorySpanExporter,
) -> None:
    async def run() -> None:
        span_exporter.clear()
        client = wrap_openai(_client(), provider="deepseek")
        stream = await client.chat.completions.create(
            model="deepseek-flash",
            messages=[{"role": "user", "content": "hello"}],
            stream=True,
        )
        chunks = [chunk async for chunk in stream]

        assert len(chunks) == 2
        llm = span_exporter.get_finished_spans()[-1]
        assert llm.attributes[Attr.GEN_AI_USAGE_INPUT_TOKENS] == 10
        assert llm.attributes[Attr.GEN_AI_USAGE_OUTPUT_TOKENS] == 2
        assert llm.attributes[Attr.AGENT_LLM_TOKENS_CACHED] == 4
        assert llm.attributes[Attr.AGENT_LLM_STREAMING] is True
        assert llm.attributes[Attr.GEN_AI_RESPONSE_FINISH_REASONS] == ("stop",)

    asyncio.run(run())


def test_trace_tool_supports_sync_and_async_functions(
    span_exporter: InMemorySpanExporter,
) -> None:
    span_exporter.clear()

    @trace_tool(name="query_order")
    def query_order(order_id: str) -> str:
        return f"found-{order_id}"

    assert query_order("123") == "found-123"
    tool = span_exporter.get_finished_spans()[-1]
    assert tool.attributes[Attr.AGENT_TOOL_NAME] == "query_order"


def test_wrap_openai_requires_an_object() -> None:
    with pytest.raises(TypeError):
        wrap_openai(None)  # type: ignore[arg-type]
