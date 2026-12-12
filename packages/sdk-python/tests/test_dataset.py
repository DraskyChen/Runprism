from __future__ import annotations

import hashlib
from typing import Any

import pytest
from opentelemetry.sdk.trace.export.in_memory_span_exporter import (
    InMemorySpanExporter,
)

from runprism import Attr, run_dataset
from runprism import dataset as dataset_module


class _Response:
    def __init__(
        self,
        payload: dict[str, Any] | str,
        status_code: int = 200,
    ) -> None:
        self._payload = payload
        self.status_code = status_code
        self.ok = 200 <= status_code < 300
        self.text = payload if isinstance(payload, str) else ""

    def json(self) -> dict[str, Any]:
        if not isinstance(self._payload, dict):
            raise ValueError("Response is not JSON")
        return self._payload


class _Session:
    requests: list[tuple[str, str, dict[str, Any]]] = []

    def __init__(self) -> None:
        self.headers: dict[str, str] = {}

    def get(
        self,
        url: str,
        *,
        timeout: float,
    ) -> _Response:
        self.requests.append(("GET", url, {"timeout": timeout}))
        if "/api/v1/ci/datasets/" in url:
            return _Response(
                {
                    "items": [
                        {
                            "itemId": "item-1",
                            "caseId": "case-1",
                            "appName": "refund-agent",
                            "promptVersion": "old",
                            "taskType": "refund",
                            "model": "deepseek-flash",
                            "sourceStartedAt": None,
                            "inputContentRef": "input-1",
                            "baselineOutputContentRef": "baseline-1",
                            "expectedOutputContentRef": None,
                            "expectedBehavior": "Use evidence.",
                            "tags": ["refund"],
                        },
                        {
                            "itemId": "item-2",
                            "caseId": "case-2",
                            "appName": "refund-agent",
                            "promptVersion": "old",
                            "taskType": "refund",
                            "model": "deepseek-flash",
                            "sourceStartedAt": None,
                            "inputContentRef": "input-2",
                            "baselineOutputContentRef": "baseline-2",
                            "expectedOutputContentRef": None,
                            "expectedBehavior": "Use evidence.",
                            "tags": ["refund"],
                        },
                    ]
                }
            )
        if url.endswith("/input-1"):
            return _Response("order one")
        if url.endswith("/input-2"):
            return _Response("order two")
        if "/api/v1/content/" in url:
            return _Response("baseline answer")
        if "/api/v1/ci/experiments/" in url:
            return _Response(
                {
                    "experimentId": "experiment-1",
                    "status": "completed",
                    "scoredCases": 2,
                }
            )
        raise AssertionError(f"Unexpected GET {url}")

    def post(
        self,
        url: str,
        *,
        json: dict[str, Any],
        timeout: float,
    ) -> _Response:
        self.requests.append(("POST", url, {"json": json, "timeout": timeout}))
        assert url.endswith("/api/v1/ci/experiments")
        return _Response(
            {
                "experimentId": "experiment-1",
                "status": "queued",
            },
            status_code=201,
        )


def test_run_dataset_injects_case_context_and_creates_experiment(
    span_exporter: InMemorySpanExporter,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    span_exporter.clear()
    _Session.requests = []
    monkeypatch.setattr(dataset_module.requests, "Session", _Session)
    contexts: list[tuple[str, str, str, str]] = []
    prompt_content = "Use only the supplied evidence."

    result = run_dataset(
        base_url="http://runprism.test",
        token="rp_test",
        dataset_id="dataset-1",
        revision_id="revision-1",
        evaluator_ids=["evaluator-1"],
        prompt={"name": "refund-agent", "content": prompt_content},
        concurrency=1,
        run=lambda item, context: (
            contexts.append(
                (
                    item.case_id,
                    context.eval_case_id,
                    context.prompt_version,
                    context.service_version,
                )
            )
            or f"answer: {item.input}"
        ),
    )

    expected_hash = hashlib.sha256(prompt_content.encode()).hexdigest()
    assert result.experiment["status"] == "completed"
    assert [item.case_id for item in result.cases] == ["case-1", "case-2"]
    assert contexts == [
        ("case-1", "case-1", expected_hash, "1.2.3"),
        ("case-2", "case-2", expected_hash, "1.2.3"),
    ]
    create_body = next(
        request[2]["json"]
        for request in _Session.requests
        if request[0] == "POST"
    )
    assert create_body["prompt"]["content"] == prompt_content
    assert create_body["traceSelector"]["promptVersion"] == expected_hash
    assert create_body["traceSelector"]["serviceVersion"] == "1.2.3"
    assert len(create_body["candidateSelections"]) == 2

    spans = span_exporter.get_finished_spans()
    assert sorted(
        span.attributes[Attr.AGENT_EVAL_CASE_ID]
        for span in spans
        if span.attributes.get(Attr.AGENT_RUN_ID) is not None
    ) == ["case-1", "case-2"]
