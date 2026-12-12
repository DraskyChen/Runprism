from __future__ import annotations

import hashlib
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Generic, TypeVar

import requests

from .generated import RunStatus
from .runtime import (
    force_flush_tracing,
    get_configured_base_url,
    get_configured_service_version,
)
from .tracing import agent_run, current_trace_id

TResult = TypeVar("TResult")


@dataclass(frozen=True, slots=True)
class DatasetRunItem:
    case_id: str
    input: str
    expected_output: str | None
    baseline_output: str
    expected_behavior: str | None
    tags: tuple[str, ...]
    source: dict[str, Any]


@dataclass(frozen=True, slots=True)
class DatasetRunContext:
    case_id: str
    eval_case_id: str
    prompt_version: str
    service_version: str
    session_id: str


@dataclass(frozen=True, slots=True)
class DatasetRunCase(Generic[TResult]):
    case_id: str
    trace_id: str
    output: TResult


@dataclass(frozen=True, slots=True)
class DatasetRunResult(Generic[TResult]):
    experiment: dict[str, Any]
    cases: tuple[DatasetRunCase[TResult], ...]


def run_dataset(
    *,
    dataset_id: str,
    revision_id: str,
    token: str,
    evaluator_ids: list[str],
    run: Callable[[DatasetRunItem, DatasetRunContext], TResult],
    name: str | None = None,
    prompt: dict[str, str] | None = None,
    service_version: str | None = None,
    session_id: str | None = None,
    task_type: str = "regression",
    concurrency: int = 4,
    poll_interval_seconds: float = 1.0,
    timeout_seconds: float = 600.0,
    base_url: str | None = None,
    request_timeout_seconds: float = 30.0,
) -> DatasetRunResult[TResult]:
    if not token.strip():
        raise ValueError("token must be non-empty")
    if not evaluator_ids:
        raise ValueError("evaluator_ids must contain at least one evaluator")
    if concurrency < 1:
        raise ValueError("concurrency must be positive")
    resolved_base_url = (base_url or get_configured_base_url() or "").rstrip("/")
    if not resolved_base_url:
        raise RuntimeError(
            "base_url is required; configure tracing or pass base_url"
        )
    resolved_service_version = (
        service_version or get_configured_service_version()
    )
    if not resolved_service_version:
        raise RuntimeError(
            "service_version is required; configure tracing or pass service_version"
        )
    prompt_version = (
        hashlib.sha256(prompt["content"].encode()).hexdigest()
        if prompt is not None
        else "unversioned"
    )
    session = requests.Session()
    session.headers.update(
        {
            "Authorization": f"Bearer {token}",
            "Accept": "application/json",
        }
    )
    revision = _read_json(
        session.get(
            f"{resolved_base_url}/api/v1/ci/datasets/{dataset_id}/revisions/{revision_id}",
            timeout=request_timeout_seconds,
        ),
        "read dataset revision",
    )
    raw_items = revision.get("items")
    if not isinstance(raw_items, list) or not raw_items:
        raise RuntimeError("Dataset revision has no cases")

    def execute(raw_item: dict[str, Any]) -> DatasetRunCase[TResult]:
        item_input = _read_content(
            session,
            resolved_base_url,
            raw_item["inputContentRef"],
            request_timeout_seconds,
        )
        baseline_output = _read_content(
            session,
            resolved_base_url,
            raw_item["baselineOutputContentRef"],
            request_timeout_seconds,
        )
        expected_ref = raw_item.get("expectedOutputContentRef")
        expected_output = (
            None
            if not expected_ref
            else _read_content(
                session,
                resolved_base_url,
                expected_ref,
                request_timeout_seconds,
            )
        )
        case_id = str(raw_item["caseId"])
        item = DatasetRunItem(
            case_id=case_id,
            input=item_input,
            expected_output=expected_output,
            baseline_output=baseline_output,
            expected_behavior=raw_item.get("expectedBehavior"),
            tags=tuple(str(tag) for tag in raw_item.get("tags", [])),
            source={
                "item_id": raw_item["itemId"],
                "app_name": raw_item.get("appName"),
                "prompt_version": raw_item.get("promptVersion"),
                "task_type": raw_item.get("taskType"),
                "model": raw_item.get("model"),
                "source_started_at": raw_item.get("sourceStartedAt"),
            },
        )
        resolved_session_id = (
            f"{session_id or 'dataset-run'}:{case_id}"
        )
        context = DatasetRunContext(
            case_id=case_id,
            eval_case_id=case_id,
            prompt_version=prompt_version,
            service_version=resolved_service_version,
            session_id=resolved_session_id,
        )
        trace_id: str | None = None
        with agent_run(
            session_id=resolved_session_id,
            task_type=task_type,
            run_id=f"{resolved_session_id}:{raw_item['itemId']}",
            prompt_version=prompt_version,
            eval_case_id=case_id,
        ) as handle:
            handle.capture_input_content(item_input)
            output = run(item, context)
            handle.capture_output_content(output)
            trace_id = current_trace_id()
            handle.complete(RunStatus.SUCCESS)
        if trace_id is None:
            raise RuntimeError(f"Case {case_id} did not produce a trace")
        return DatasetRunCase(case_id=case_id, trace_id=trace_id, output=output)

    try:
        with ThreadPoolExecutor(max_workers=concurrency) as executor:
            cases = sorted(
                executor.map(execute, raw_items),
                key=lambda item: item.case_id,
            )
    finally:
        force_flush_tracing()
    experiment = _read_json(
        session.post(
            f"{resolved_base_url}/api/v1/ci/experiments",
            json={
                "name": name
                or f"CI dataset run {datetime.now(UTC).isoformat()}",
                "datasetRevisionId": revision_id,
                "evaluatorIds": evaluator_ids,
                "traceSelector": {
                    "promptVersion": prompt_version,
                    "serviceVersion": resolved_service_version,
                },
                "candidateSelections": [
                    {"caseId": item.case_id, "traceId": item.trace_id}
                    for item in cases
                ],
                **({"prompt": prompt} if prompt is not None else {}),
            },
            timeout=request_timeout_seconds,
        ),
        "create experiment",
    )
    completed = _wait_for_experiment(
        session,
        resolved_base_url,
        str(experiment["experimentId"]),
        poll_interval_seconds=poll_interval_seconds,
        timeout_seconds=timeout_seconds,
        request_timeout_seconds=request_timeout_seconds,
    )
    return DatasetRunResult(experiment=completed, cases=tuple(cases))


def _wait_for_experiment(
    session: requests.Session,
    base_url: str,
    experiment_id: str,
    *,
    poll_interval_seconds: float,
    timeout_seconds: float,
    request_timeout_seconds: float,
) -> dict[str, Any]:
    deadline = time.monotonic() + timeout_seconds
    while True:
        experiment = _read_json(
            session.get(
                f"{base_url}/api/v1/ci/experiments/{experiment_id}",
                timeout=request_timeout_seconds,
            ),
            "read experiment",
        )
        status = experiment.get("status")
        if status == "completed":
            return experiment
        if status in {"failed", "cancelled"}:
            raise RuntimeError(
                f"Experiment {experiment_id} finished as {status}"
            )
        if time.monotonic() >= deadline:
            raise TimeoutError(f"Timed out waiting for experiment {experiment_id}")
        time.sleep(poll_interval_seconds)


def _read_content(
    session: requests.Session,
    base_url: str,
    content_id: str,
    timeout_seconds: float,
) -> str:
    response = session.get(
        f"{base_url}/api/v1/content/{content_id}",
        timeout=timeout_seconds,
    )
    if not response.ok:
        raise RuntimeError(
            f"Unable to read dataset content ({response.status_code})"
        )
    return response.text


def _read_json(response: requests.Response, operation: str) -> dict[str, Any]:
    if not response.ok:
        raise RuntimeError(
            f"Unable to {operation} ({response.status_code}): "
            f"{response.text[:240]}"
        )
    value = response.json()
    if not isinstance(value, dict):
        raise RuntimeError(f"Unexpected response while trying to {operation}")
    return value
