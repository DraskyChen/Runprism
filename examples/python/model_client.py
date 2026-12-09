from __future__ import annotations

import json
import os
import re
from dataclasses import asdict, is_dataclass
from typing import Any

from openai import AsyncOpenAI, OpenAI
from runprism import async_llm_call, llm_call

JsonObject = dict[str, Any]


def request_json_decision(
    *,
    name: str,
    system_prompt: str,
    user_input: str,
    scratchpad: list[Any],
    input_summary: str,
    prompt_id: str | None = None,
    prompt_version: str | None = None,
) -> JsonObject:
    model, _base_url, client = _client()
    messages = _messages(system_prompt, user_input, scratchpad)
    with llm_call(
        name=name,
        provider="deepseek",
        request_model=model,
        input_summary=input_summary,
        temperature=0,
        max_tokens=2500,
        streaming=False,
        prompt_id=prompt_id,
        prompt_version=prompt_version,
    ) as call:
        call.capture_input_content(messages)
        completion = client.chat.completions.create(
            model=model,
            messages=messages,
            temperature=0,
            max_tokens=2500,
            response_format={"type": "json_object"},
            stream=False,
        )
        content = _record_completion(call, completion, name)
        call.capture_output_content(content)
    return parse_json_object(content, name)


async def async_request_json_decision(
    *,
    name: str,
    system_prompt: str,
    user_input: str,
    scratchpad: list[Any],
    input_summary: str,
) -> JsonObject:
    model, base_url, _ = _client()
    client = AsyncOpenAI(api_key=_api_key(), base_url=base_url)
    messages = _messages(system_prompt, user_input, scratchpad)
    async with async_llm_call(
        name=name,
        provider="deepseek",
        request_model=model,
        input_summary=input_summary,
        temperature=0,
        max_tokens=2500,
        streaming=False,
    ) as call:
        call.capture_input_content(messages)
        completion = await client.chat.completions.create(
            model=model,
            messages=messages,
            temperature=0,
            max_tokens=2500,
            response_format={"type": "json_object"},
            stream=False,
        )
        content = _record_completion(call, completion, name)
        call.capture_output_content(content)
    return parse_json_object(content, name)


def read_string(value: JsonObject, key: str) -> str:
    field = _read_field(value, key)
    if not isinstance(field, str) or not field.strip():
        raise ValueError(f'Model response field "{key}" must be a string.')
    return field


def read_object(value: JsonObject, key: str) -> JsonObject:
    field = _read_field(value, key)
    if not isinstance(field, dict):
        raise TypeError(f'Model response field "{key}" must be an object.')
    return field


def read_array(value: JsonObject, key: str) -> list[Any]:
    field = _read_field(value, key)
    if not isinstance(field, list):
        raise TypeError(f'Model response field "{key}" must be an array.')
    return field


def read_bool(value: JsonObject, key: str) -> bool:
    field = _read_field(value, key)
    if not isinstance(field, bool):
        raise TypeError(f'Model response field "{key}" must be a boolean.')
    return field


def read_decision_type(value: JsonObject) -> str:
    decision_type = value.get("type")
    if decision_type in {"action", "final"}:
        return str(decision_type)
    if isinstance(value.get("result"), str):
        return "final"
    if isinstance(value.get("action"), dict):
        return "action"
    raise ValueError('Model response must contain "action" or "result".')


def parse_json_object(content: str, name: str) -> JsonObject:
    start = content.find("{")
    if start < 0:
        raise ValueError(f"{name} returned invalid JSON.")
    try:
        parsed, _ = json.JSONDecoder().raw_decode(content[start:])
    except json.JSONDecodeError as error:
        raise ValueError(f"{name} returned invalid JSON.") from error
    if not isinstance(parsed, dict):
        raise TypeError(f"{name} returned a non-object JSON value.")
    return parsed


def _read_field(value: JsonObject, key: str) -> object:
    snake_case = re.sub(r"(?<!^)(?=[A-Z])", "_", key).lower()
    camel_case = re.sub(
        r"_([a-z])",
        lambda match: match.group(1).upper(),
        key,
    )
    for candidate in (key, snake_case, camel_case):
        if candidate in value:
            return value[candidate]
    return None


def _api_key() -> str:
    api_key = os.getenv("DEEPSEEK_API_KEY")
    if not api_key:
        raise RuntimeError(
            "DEEPSEEK_API_KEY is required. Put it in the repository .env "
            "file or export it in your shell."
        )
    return api_key


def _client() -> tuple[str, str, OpenAI]:
    model = os.getenv("DEEPSEEK_MODEL", "deepseek-flash")
    base_url = os.getenv("DEEPSEEK_BASE_URL", "https://api.deepseek.com")
    return model, base_url, OpenAI(api_key=_api_key(), base_url=base_url)


def _messages(
    system_prompt: str,
    user_input: str,
    scratchpad: list[Any],
) -> list[dict[str, str]]:
    return [
        {"role": "system", "content": system_prompt},
        {
            "role": "user",
            "content": json.dumps(
                {
                    "request": user_input,
                    "scratchpad": scratchpad,
                },
                default=_json_default,
            ),
        },
    ]


def _json_default(value: object) -> object:
    if is_dataclass(value):
        return asdict(value)
    raise TypeError(f"Object of type {type(value).__name__} is not serializable")


def _record_completion(call: Any, completion: Any, name: str) -> str:
    usage = completion.usage
    details = usage.completion_tokens_details if usage else None
    content = (
        completion.choices[0].message.content if completion.choices else None
    )
    if not content:
        raise RuntimeError(f"{name} returned no JSON content.")
    call.record_usage(
        input_tokens=usage.prompt_tokens if usage else None,
        output_tokens=usage.completion_tokens if usage else None,
        cached_tokens=(
            getattr(usage, "prompt_cache_hit_tokens", None)
            if usage
            else None
        ),
        response_model=completion.model,
        finish_reasons=[
            choice.finish_reason or "unknown"
            for choice in completion.choices
        ],
        reasoning_tokens=details.reasoning_tokens if details else None,
        streaming=False,
        output_summary=content,
    )
    return content
