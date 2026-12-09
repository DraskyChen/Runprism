from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Generic, TypeVar

ActionT = TypeVar("ActionT")
ObservationT = TypeVar("ObservationT")
ResultT = TypeVar("ResultT")


@dataclass(frozen=True, slots=True)
class ReActStep(Generic[ActionT, ObservationT]):
    thought: str
    action: ActionT
    observation: ObservationT


@dataclass(frozen=True, slots=True)
class ActionDecision(Generic[ActionT]):
    thought: str
    action: ActionT


@dataclass(frozen=True, slots=True)
class FinalDecision(Generic[ResultT]):
    thought: str
    result: ResultT


@dataclass(frozen=True, slots=True)
class ReActLoopResult(Generic[ActionT, ObservationT, ResultT]):
    result: ResultT | None
    scratchpad: list[ReActStep[ActionT, ObservationT]]
    stop_reason: str


def run_react_loop(
    *,
    max_steps: int,
    decide: Callable[
        [int, list[ReActStep[ActionT, ObservationT]]],
        ActionDecision[ActionT] | FinalDecision[ResultT],
    ],
    act: Callable[
        [ActionT, list[ReActStep[ActionT, ObservationT]]],
        ObservationT,
    ],
) -> ReActLoopResult[ActionT, ObservationT, ResultT]:
    if max_steps < 1:
        raise ValueError("ReAct loop max_steps must be positive.")

    scratchpad: list[ReActStep[ActionT, ObservationT]] = []
    for step in range(1, max_steps + 1):
        decision = decide(step, scratchpad)
        if isinstance(decision, FinalDecision):
            return ReActLoopResult(
                result=decision.result,
                scratchpad=scratchpad,
                stop_reason="final",
            )

        observation = act(decision.action, scratchpad)
        scratchpad.append(
            ReActStep(
                thought=decision.thought,
                action=decision.action,
                observation=observation,
            )
        )

    return ReActLoopResult(
        result=None,
        scratchpad=scratchpad,
        stop_reason="max_steps",
    )


async def run_async_react_loop(
    *,
    max_steps: int,
    decide: Callable[
        [int, list[ReActStep[ActionT, ObservationT]]],
        Awaitable[
            ActionDecision[ActionT] | FinalDecision[ResultT]
        ],
    ],
    act: Callable[
        [ActionT, list[ReActStep[ActionT, ObservationT]]],
        Awaitable[ObservationT],
    ],
) -> ReActLoopResult[ActionT, ObservationT, ResultT]:
    if max_steps < 1:
        raise ValueError("ReAct loop max_steps must be positive.")

    scratchpad: list[ReActStep[ActionT, ObservationT]] = []
    for step in range(1, max_steps + 1):
        decision = await decide(step, scratchpad)
        if isinstance(decision, FinalDecision):
            return ReActLoopResult(
                result=decision.result,
                scratchpad=scratchpad,
                stop_reason="final",
            )

        observation = await act(decision.action, scratchpad)
        scratchpad.append(
            ReActStep(
                thought=decision.thought,
                action=decision.action,
                observation=observation,
            )
        )

    return ReActLoopResult(
        result=None,
        scratchpad=scratchpad,
        stop_reason="max_steps",
    )
