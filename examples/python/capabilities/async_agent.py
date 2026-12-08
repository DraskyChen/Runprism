from __future__ import annotations

"""Low-level asynchronous tracing capability fixture."""

import asyncio
from dataclasses import dataclass
from time import time_ns
from typing import Any

from model_client import (
    async_request_json_decision,
    read_decision_type,
    read_object,
    read_string,
)
from react_loop import (
    ActionDecision,
    FinalDecision,
    ReActStep,
    run_async_react_loop,
)
from runprism import (
    RunStatus,
    async_agent_run,
    async_tool_call,
)

ASYNC_SUPPORT_SYSTEM_PROMPT = (
    "You are an asynchronous support agent. Return only JSON. Tool: "
    'get_subscription {customerId}. A tool call is {"type":"action",'
    '"thought":"...","action":{"tool":"get_subscription","input":'
    '{"customerId":"cus_7021"}}}. A final answer is {"type":"final",'
    '"thought":"...","result":"..."}. Inspect the subscription before '
    "answering and use only the returned state."
)


@dataclass(frozen=True, slots=True)
class SubscriptionAction:
    tool: str
    input: dict[str, str]


async def run_async_example() -> None:
    user_input = "Look up the subscription and explain its current state."
    async with async_agent_run(
        name="async-support-agent",
        user_id="demo-user-alex-7021",
        session_id=f"python-async-{time_ns()}",
        task_type="support",
        input_summary=user_input,
    ) as run:
        run.capture_input_content(
            {
                "systemPrompt": ASYNC_SUPPORT_SYSTEM_PROMPT,
                "request": user_input,
            }
        )

        async def decide(
            step: int,
            scratchpad: list[
                ReActStep[SubscriptionAction, dict[str, Any]]
            ],
        ) -> ActionDecision[SubscriptionAction] | FinalDecision[str]:
            return parse_subscription_decision(
                await async_request_json_decision(
                    name=f"react-decide-{step}",
                    system_prompt=ASYNC_SUPPORT_SYSTEM_PROMPT,
                    user_input=user_input,
                    scratchpad=scratchpad,
                    input_summary=(
                        "Choose the next support action and use prior "
                        "observations."
                    ),
                )
            )

        async def act(
            action: SubscriptionAction,
            _scratchpad: list[
                ReActStep[SubscriptionAction, dict[str, Any]]
            ],
        ) -> dict[str, Any]:
            async with async_tool_call(
                name="get_subscription",
                tool_type="function",
                args_summary='{"customer_id":"cus_7021"}',
            ) as tool:
                tool.capture_input_content(action.input)
                await asyncio.sleep(0.12)
                output = {
                    "status": "canceled",
                    "active_until": "2026-11-30",
                }
                tool.capture_output_content(output)
                return {"tool": action.tool, "output": output}

        loop = await run_async_react_loop(
            max_steps=3,
            decide=decide,
            act=act,
        )
        answer = (
            loop.result
            if loop.result is not None
            else "The subscription state could not be determined."
        )
        run.capture_output_content(answer)
        run.complete(
            (
                RunStatus.SUCCESS
                if loop.result is not None
                else RunStatus.PARTIAL
            ),
            "final_answer" if loop.result is not None else "max_steps",
        )


def parse_subscription_decision(
    value: dict[str, Any],
) -> ActionDecision[SubscriptionAction] | FinalDecision[str]:
    thought = read_string(value, "thought")
    if read_decision_type(value) == "final":
        return FinalDecision(
            thought=thought,
            result=read_string(value, "result"),
        )
    action = read_object(value, "action")
    if read_string(action, "tool") != "get_subscription":
        raise ValueError("Support model selected an unsupported tool.")
    tool_input = read_object(action, "input")
    return ActionDecision(
        thought,
        SubscriptionAction(
            "get_subscription",
            {"customer_id": read_string(tool_input, "customerId")},
        ),
    )


if __name__ == "__main__":
    from runprism import shutdown_tracing
    from shared import configure_examples

    configure_examples()
    try:
        asyncio.run(run_async_example())
        print("Emitted async example trace.")
    finally:
        shutdown_tracing()
