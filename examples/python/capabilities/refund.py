from __future__ import annotations

"""Low-level refund capability fixture."""

from dataclasses import dataclass
from time import time_ns
from typing import Any

from model_client import (
    read_decision_type,
    read_object,
    read_string,
    request_json_decision,
)
from react_loop import (
    ActionDecision,
    FinalDecision,
    ReActStep,
    run_react_loop,
)
from runprism import RunStatus, agent_run, tool_call
from shared import sleep

REFUND_AGENT_SYSTEM_PROMPT = (
    "You are a refund agent. Return only JSON. Tools: lookup_order {orderId}; "
    'lookup_refund_policy {orderId,deliveredAt}. A tool call is '
    '{"type":"action","thought":"...","action":{"tool":"...","input":{...}}}. '
    'A final answer is {"type":"final","thought":"...","result":"..."}. Fetch '
    "the order and its delivery date before checking policy, then answer from "
    "the returned eligibility fields without inventing data."
)


@dataclass(frozen=True, slots=True)
class RefundAction:
    tool: str
    input: dict[str, str]


def run_refund_example() -> None:
    user_input = (
        "Review refund request for order A-18421 and decide whether an "
        "automatic refund is allowed."
    )
    with agent_run(
        name="refund-agent",
        user_id="demo-user-customer-18421",
        session_id=f"python-refund-{time_ns()}",
        task_type="refund",
        prompt_version="refund-v12",
        input_summary=user_input,
    ) as run:
        run.capture_input_content(
            {
                "systemPrompt": REFUND_AGENT_SYSTEM_PROMPT,
                "request": user_input,
            }
        )

        def decide(
            step: int,
            scratchpad: list[ReActStep[RefundAction, dict[str, Any]]],
        ) -> ActionDecision[RefundAction] | FinalDecision[str]:
            return parse_refund_decision(
                request_json_decision(
                    name=f"react-decide-{step}",
                    system_prompt=REFUND_AGENT_SYSTEM_PROMPT,
                    user_input=user_input,
                    scratchpad=scratchpad,
                    input_summary=(
                        "Choose the next refund action from the request and "
                        "prior observations."
                    ),
                    prompt_id="refund-policy",
                    prompt_version="refund-v12",
                )
            )

        def act(
            action: RefundAction,
            _scratchpad: list[
                ReActStep[RefundAction, dict[str, Any]]
            ],
        ) -> dict[str, Any]:
            if action.tool == "lookup_order":
                with tool_call(
                    name="query_order",
                    tool_type="function",
                    args_summary='{"order_id":"A-18421"}',
                ) as tool:
                    tool.capture_input_content(action.input)
                    sleep(120)
                    output = lookup_order(action.input["order_id"])
                    tool.capture_output_content(output)
                    return {"tool": action.tool, "output": output}

            with tool_call(
                name="lookup_refund_policy",
                tool_type="function",
                args_summary='{"delivered_at":"2026-11-28"}',
            ) as tool:
                tool.capture_input_content(action.input)
                sleep(110)
                output = lookup_refund_policy(
                    action.input["delivered_at"]
                )
                tool.capture_output_content(output)
                return {"tool": action.tool, "output": output}

        loop = run_react_loop(
            max_steps=4,
            decide=decide,
            act=act,
        )
        if loop.result is None:
            answer = "The refund agent reached its step limit."
            run.capture_output_content(answer)
            run.complete(RunStatus.PARTIAL, "max_steps")
            return

        run.capture_output_content(loop.result)
        run.complete(RunStatus.SUCCESS, "final_answer")


def parse_refund_decision(
    value: dict[str, Any],
) -> ActionDecision[RefundAction] | FinalDecision[str]:
    thought = read_string(value, "thought")
    if read_decision_type(value) == "final":
        return FinalDecision(
            thought=thought,
            result=read_string(value, "result"),
        )
    action = read_object(value, "action")
    tool = read_string(action, "tool")
    tool_input = read_object(action, "input")
    if tool == "lookup_order":
        return ActionDecision(
            thought,
            RefundAction(
                tool,
                {"order_id": read_string(tool_input, "orderId")},
            ),
        )
    if tool == "lookup_refund_policy":
        return ActionDecision(
            thought,
            RefundAction(
                tool,
                {
                    "order_id": read_string(tool_input, "orderId"),
                    "delivered_at": read_string(
                        tool_input, "deliveredAt"
                    ),
                },
            ),
        )
    raise ValueError(f'Refund model selected unsupported tool "{tool}".')


def lookup_order(order_id: str) -> dict[str, Any]:
    return {
        "order_id": order_id,
        "status": "delivered",
        "purchased_at": "2026-11-25",
        "delivered_at": "2026-11-28",
        "amount": 129,
        "currency": "USD",
    }


def lookup_refund_policy(delivered_at: str) -> dict[str, Any]:
    elapsed_days = days_between(delivered_at, "2026-12-05")
    window_days = 14
    return {
        "policy_id": "refund-policy-v12",
        "window_days": window_days,
        "elapsed_days": elapsed_days,
        "eligible_for_full_refund": elapsed_days <= window_days,
    }


def days_between(start_date: str, end_date: str) -> int:
    from datetime import date

    return (
        date.fromisoformat(end_date) - date.fromisoformat(start_date)
    ).days


if __name__ == "__main__":
    from runprism import shutdown_tracing
    from shared import configure_examples

    configure_examples()
    try:
        run_refund_example()
        print("Emitted refund example trace.")
    finally:
        shutdown_tracing()
