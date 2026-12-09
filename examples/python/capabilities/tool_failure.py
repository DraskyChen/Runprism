from __future__ import annotations

"""Low-level tool-failure capability fixture."""

from dataclasses import dataclass
from time import time_ns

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

SUPPORT_AGENT_SYSTEM_PROMPT = (
    "You are a support agent testing failure recovery. Return only JSON. "
    'Tool: cancel_subscription {subscriptionId,reason}. A tool call is '
    '{"type":"action","thought":"...","action":{"tool":"cancel_subscription",'
    '"input":{"subscriptionId":"sub_b","reason":"duplicate"}}}. A final '
    'answer is {"type":"final","thought":"...","result":"..."}. After a tool '
    "observation, report whether cancellation was confirmed. Never claim "
    "success when the observation says it failed."
)


@dataclass(frozen=True, slots=True)
class CancellationAction:
    tool: str
    input: dict[str, str]


def run_tool_failure_example() -> None:
    user_input = (
        "Cancel duplicate subscription sub_b with reason duplicate, then "
        "confirm whether the cancellation succeeded."
    )
    with agent_run(
        name="support-agent",
        user_id="demo-user-alex-7021",
        session_id=f"python-support-{time_ns()}",
        task_type="support",
        prompt_version="support-v7",
        input_summary=user_input,
    ) as run:
        run.capture_input_content(
            {
                "systemPrompt": SUPPORT_AGENT_SYSTEM_PROMPT,
                "request": user_input,
            }
        )

        def decide(
            step: int,
            scratchpad: list[
                ReActStep[CancellationAction, dict[str, object]]
            ],
        ) -> ActionDecision[CancellationAction] | FinalDecision[str]:
            return parse_support_decision(
                request_json_decision(
                    name=(
                        "plan-cancellation"
                        if step == 1
                        else "explain-failure"
                    ),
                    system_prompt=SUPPORT_AGENT_SYSTEM_PROMPT,
                    user_input=user_input,
                    scratchpad=scratchpad,
                    input_summary=(
                        "Choose the next support action using any prior tool "
                        "observation."
                    ),
                    prompt_version="support-v7",
                )
            )

        def act(
            action: CancellationAction,
            _scratchpad: list[
                ReActStep[CancellationAction, dict[str, object]]
            ],
        ) -> dict[str, object]:
            try:
                with tool_call(
                    name="cancel_subscription",
                    tool_type="http",
                    args_summary=(
                        '{"subscription_id":"sub_b","reason":"duplicate"}'
                    ),
                ) as tool:
                    tool.capture_input_content(action.input)
                    sleep(260)
                    raise RuntimeError(
                        "Billing upstream timed out after 8000ms"
                    )
            except RuntimeError as error:
                return {
                    "succeeded": False,
                    "message": str(error),
                }

        loop = run_react_loop(
            max_steps=3,
            decide=decide,
            act=act,
        )
        answer = (
            loop.result
            if loop.result is not None
            else "The cancellation could not be confirmed. A retry is required."
        )
        run.capture_output_content(answer)
        run.complete(RunStatus.FAILED, "error")


def parse_support_decision(
    value: dict[str, object],
) -> ActionDecision[CancellationAction] | FinalDecision[str]:
    thought = read_string(value, "thought")
    if read_decision_type(value) == "final":
        return FinalDecision(
            thought=thought,
            result=read_string(value, "result"),
        )
    action = read_object(value, "action")
    if read_string(action, "tool") != "cancel_subscription":
        raise ValueError("Support model selected an unsupported tool.")
    tool_input = read_object(action, "input")
    return ActionDecision(
        thought,
        CancellationAction(
            "cancel_subscription",
            {
                "subscription_id": read_string(
                    tool_input, "subscriptionId"
                ),
                "reason": read_string(tool_input, "reason"),
            },
        ),
    )


if __name__ == "__main__":
    from runprism import shutdown_tracing
    from shared import configure_examples

    configure_examples()
    try:
        run_tool_failure_example()
        print("Emitted tool-failure example trace.")
    finally:
        shutdown_tracing()
