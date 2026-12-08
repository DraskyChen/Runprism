from __future__ import annotations

import json
from dataclasses import dataclass
from time import time_ns
from typing import Any

from model_client import (
    read_array,
    read_bool,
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
from runprism import (
    RunStatus,
    agent_run,
    retrieval,
    sub_agent,
    tool_call,
)
from shared import sleep

SOURCE_FILE = "src/pricing.ts"
TEST_FILE = "test/pricing.test.ts"
CODING_AGENT_SYSTEM_PROMPT = (
    "You are a coding agent fixing a failing test in a simulated repository. "
    "Return only JSON. Tools: search_repository {query}; read_file {path}; "
    "apply_patch {path,oldText,newText}; run_tests {suite}; "
    'review_diff {files}. A tool call is {"type":"action","thought":"...",'
    '"action":{"tool":"...","input":{...}}}. A final answer is '
    '{"type":"final","thought":"...","result":"..."}. Inspect the test and '
    "implementation before patching, retry a failed patch, run tests after a "
    "successful patch, request review after tests pass, and base the final "
    "answer on the observations."
)
REVIEWER_SYSTEM_PROMPT = (
    "You are an API-compatibility reviewer. Return only JSON with "
    '{"approved":boolean,"notes":"..."}. Approve only when the supplied diff '
    "evidence shows that the public function signature is unchanged and the "
    "behavior matches the test."
)


@dataclass(frozen=True, slots=True)
class CodingAction:
    tool: str
    input: dict[str, Any]


@dataclass(slots=True)
class MockRepository:
    patch_attempts: int = 0
    fixed: bool = False


def run_coding_agent() -> None:
    request = (
        "Fix the failing formatPrice test without changing its public API."
    )
    repository = MockRepository()

    with agent_run(
        name="coding-agent",
        user_id="demo-user-developer-01",
        session_id=f"python-coding-{time_ns()}",
        task_type="other",
        input_summary=request,
    ) as run:
        run.capture_input_content(
            {
                "systemPrompt": CODING_AGENT_SYSTEM_PROMPT,
                "request": request,
            }
        )

        def decide(
            step: int,
            scratchpad: list[
                ReActStep[CodingAction, dict[str, Any]]
            ],
        ) -> ActionDecision[CodingAction] | FinalDecision[str]:
            return parse_coding_decision(
                request_json_decision(
                    name=f"plan-step-{step}",
                    system_prompt=CODING_AGENT_SYSTEM_PROMPT,
                    user_input=request,
                    scratchpad=scratchpad,
                    input_summary=(
                        "Choose the next coding action from the scratchpad."
                    ),
                )
            )

        def act(
            action: CodingAction,
            _scratchpad: list[
                ReActStep[CodingAction, dict[str, Any]]
            ],
        ) -> dict[str, Any]:
            if action.tool == "search_repository":
                return search_repository(action.input["query"])
            if action.tool == "read_file":
                return read_file(action.input["path"])
            if action.tool == "apply_patch":
                return apply_patch(repository, action.input)
            if action.tool == "run_tests":
                return run_tests(repository, action.input["suite"])
            return review_diff(action.input["files"])

        loop = run_react_loop(
            max_steps=10,
            decide=decide,
            act=act,
        )
        answer = (
            loop.result
            if loop.result is not None
            else "The coding agent reached its step limit."
        )
        run.set_output_summary(answer)
        run.capture_output_content(answer)
        run.complete(
            (
                RunStatus.SUCCESS
                if loop.result is not None
                else RunStatus.PARTIAL
            ),
            "final_answer" if loop.result is not None else "max_steps",
        )


def parse_coding_decision(
    value: dict[str, Any],
) -> ActionDecision[CodingAction] | FinalDecision[str]:
    thought = read_string(value, "thought")
    if read_decision_type(value) == "final":
        return FinalDecision(
            thought=thought,
            result=read_string(value, "result"),
        )
    action = read_object(value, "action")
    tool = read_string(action, "tool")
    tool_input = read_object(action, "input")
    if tool == "search_repository":
        return ActionDecision(
            thought,
            CodingAction(tool, {"query": read_string(tool_input, "query")}),
        )
    if tool == "read_file":
        return ActionDecision(
            thought,
            CodingAction(tool, {"path": read_string(tool_input, "path")}),
        )
    if tool == "apply_patch":
        return ActionDecision(
            thought,
            CodingAction(
                tool,
                {
                    "path": read_string(tool_input, "path"),
                    "old_text": read_string(tool_input, "oldText"),
                    "new_text": read_string(tool_input, "newText"),
                },
            ),
        )
    if tool == "run_tests":
        return ActionDecision(
            thought,
            CodingAction(tool, {"suite": read_string(tool_input, "suite")}),
        )
    if tool == "review_diff":
        files = read_array(tool_input, "files")
        if not all(isinstance(file, str) for file in files):
            raise ValueError("Coding model returned invalid review files.")
        return ActionDecision(
            thought,
            CodingAction(tool, {"files": files}),
        )
    raise ValueError(f'Coding model selected unsupported tool "{tool}".')


def search_repository(query: str) -> dict[str, Any]:
    files = [TEST_FILE, SOURCE_FILE, "package.json"]
    with retrieval(
        name="search_repository",
        source="workspace",
        query=query,
        top_k=5,
        result_count=3,
        document_ids=files,
        scores=[0.96, 0.92, 0.73],
        input_summary=query,
        output_summary="Located the failing test and implementation.",
    ):
        sleep(120)
    return {"tool": "search_repository", "files": files}


def read_file(path: str) -> dict[str, Any]:
    content = (
        "test('formats cents as USD', () => {\n"
        "  expect(formatPrice(1234)).toBe('$12.34');\n"
        "});"
        if path == TEST_FILE
        else (
            "export function formatPrice(cents: number): string {\n"
            "  return `$${cents}`;\n"
            "}"
        )
    )
    with tool_call(
        name="read_file",
        tool_type="function",
        args_summary=f'{{"path":"{path}"}}',
    ) as tool:
        tool.capture_input_content({"path": path})
        sleep(100)
        tool.capture_output_content(content)
    return {
        "tool": "read_file",
        "path": path,
        "content": content,
    }


def apply_patch(
    repository: MockRepository,
    patch: dict[str, Any],
) -> dict[str, Any]:
    try:
        with tool_call(
            name="apply_patch",
            tool_type="function",
            args_summary=f'{{"path":"{patch["path"]}"}}',
        ) as tool:
            tool.capture_input_content(patch)
            sleep(140)
            repository.patch_attempts += 1
            if repository.patch_attempts == 1:
                raise RuntimeError(
                    "Patch context became stale after reading the source file."
                )
            repository.fixed = True
            tool.capture_output_content(
                {"updated": patch["path"]}
            )
    except RuntimeError as error:
        return {
            "tool": "apply_patch",
            "succeeded": False,
            "message": str(error),
        }
    return {
        "tool": "apply_patch",
        "succeeded": True,
        "message": f"Updated {patch['path']}.",
    }


def run_tests(
    repository: MockRepository,
    suite: str,
) -> dict[str, Any]:
    with tool_call(
        name="run_tests",
        tool_type="function",
        args_summary=f'{{"suite":"{suite}"}}',
    ) as tool:
        tool.capture_input_content({"suite": suite})
        sleep(180)
        output = (
            "PASS test/pricing.test.ts (1 test)"
            if repository.fixed
            else (
                "FAIL test/pricing.test.ts: expected '$12.34', "
                "received '$1234'"
            )
        )
        tool.capture_output_content(output)
    return {
        "tool": "run_tests",
        "passed": repository.fixed,
        "output": output,
    }


def review_diff(files: list[str]) -> dict[str, Any]:
    with sub_agent(
        name="review-worker",
        role="api-compatibility-reviewer",
        input_summary=(
            f"Review the formatPrice patch in {', '.join(files)}."
        ),
    ):
        with tool_call(
            name="inspect_diff",
            tool_type="function",
            args_summary=f'{{"files":{files}}}',
        ) as tool:
            tool.capture_input_content({"files": files})
            sleep(100)
            tool.capture_output_content(
                "formatPrice keeps its number -> string signature."
            )

        review = request_json_decision(
            name="review_change",
            system_prompt=REVIEWER_SYSTEM_PROMPT,
            user_input=json.dumps(
                {
                    "files": files,
                    "evidence": (
                        "formatPrice keeps its number -> string signature."
                    ),
                }
            ),
            scratchpad=[],
            input_summary=(
                "Review the patch for correctness and public API compatibility."
            ),
        )
        return {
            "tool": "review_diff",
            "approved": read_bool(review, "approved"),
            "notes": read_string(review, "notes"),
        }
