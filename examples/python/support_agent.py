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

CUSTOMER_EMAIL = "alex@example.com"
SUPPORT_AGENT_SYSTEM_PROMPT = (
    "You are a customer-support agent handling a simulated duplicate "
    "subscription charge. Return only JSON. Tools: lookup_customer {email}; "
    "list_subscriptions {customerId}; lookup_refund_policy {query}; "
    "cancel_subscription {subscriptionId,reason}; issue_refund "
    "{invoiceId,amount,currency}; review_case {customerId,actions}. A tool "
    'call is {"type":"action","thought":"...","action":{"tool":"...",'
    '"input":{...}}}. A final answer is {"type":"final","thought":"...",'
    '"result":"..."}. Verify the customer and duplicate charge, retrieve '
    "policy, cancel before refunding, retry an unconfirmed cancellation, "
    "request compliance review after billing actions, and base the answer "
    "on tool observations."
)
COMPLIANCE_REVIEWER_SYSTEM_PROMPT = (
    "You are a billing-compliance reviewer. Return only JSON with "
    '{"approved":boolean,"notes":"..."}. Approve only when the audit actions '
    "show the duplicate subscription was cancelled before the refund was "
    "submitted and no policy issue is visible."
)


@dataclass(frozen=True, slots=True)
class SupportAction:
    tool: str
    input: dict[str, Any]


@dataclass(slots=True)
class SupportState:
    cancellation_attempts: int = 0
    duplicate_active: bool = True


def run_support_agent() -> None:
    request = (
        "Alex (alex@example.com) reports a duplicate annual subscription "
        "charge. Find the duplicate subscription, cancel it, and issue a "
        "refund if policy allows."
    )
    state = SupportState()

    with agent_run(
        name="customer-support-agent",
        user_id="demo-user-alex-7021",
        session_id=f"python-support-case-{time_ns()}",
        task_type="support",
        prompt_version="support-v7",
        input_summary=request,
    ) as run:
        run.capture_input_content(
            {
                "systemPrompt": SUPPORT_AGENT_SYSTEM_PROMPT,
                "request": request,
                "customer_email": CUSTOMER_EMAIL,
            }
        )

        def decide(
            step: int,
            scratchpad: list[
                ReActStep[SupportAction, dict[str, Any]]
            ],
        ) -> ActionDecision[SupportAction] | FinalDecision[str]:
            return parse_support_decision(
                request_json_decision(
                    name=f"react-support-step-{step}",
                    system_prompt=SUPPORT_AGENT_SYSTEM_PROMPT,
                    user_input=request,
                    scratchpad=scratchpad,
                    input_summary=(
                        "Choose the next support action from the scratchpad."
                    ),
                    prompt_version="support-v7",
                )
            )

        def act(
            action: SupportAction,
            _scratchpad: list[
                ReActStep[SupportAction, dict[str, Any]]
            ],
        ) -> dict[str, Any]:
            if action.tool == "lookup_customer":
                return lookup_customer(action.input["email"])
            if action.tool == "list_subscriptions":
                return list_subscriptions(action.input["customer_id"])
            if action.tool == "lookup_refund_policy":
                return lookup_refund_policy(action.input["query"])
            if action.tool == "cancel_subscription":
                return cancel_subscription(state, action.input)
            if action.tool == "issue_refund":
                return issue_refund(state, action.input)
            return review_case(
                action.input["customer_id"],
                action.input["actions"],
            )

        loop = run_react_loop(
            max_steps=9,
            decide=decide,
            act=act,
        )
        answer = (
            loop.result
            if loop.result is not None
            else "The support agent reached its step limit."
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


def parse_support_decision(
    value: dict[str, Any],
) -> ActionDecision[SupportAction] | FinalDecision[str]:
    thought = read_string(value, "thought")
    if read_decision_type(value) == "final":
        return FinalDecision(
            thought=thought,
            result=read_string(value, "result"),
        )
    action = read_object(value, "action")
    tool = read_string(action, "tool")
    tool_input = read_object(action, "input")
    if tool == "lookup_customer":
        normalized = {"email": read_string(tool_input, "email")}
    elif tool == "list_subscriptions":
        normalized = {
            "customer_id": read_string(tool_input, "customerId")
        }
    elif tool == "lookup_refund_policy":
        normalized = {"query": read_string(tool_input, "query")}
    elif tool == "cancel_subscription":
        normalized = {
            "subscription_id": read_string(tool_input, "subscriptionId"),
            "reason": read_string(tool_input, "reason"),
        }
    elif tool == "issue_refund":
        amount = tool_input.get("amount")
        if not isinstance(amount, int | float):
            raise ValueError("Support model returned an invalid refund amount.")
        normalized = {
            "invoice_id": read_string(tool_input, "invoiceId"),
            "amount": amount,
            "currency": read_string(tool_input, "currency"),
        }
    elif tool == "review_case":
        actions = read_array(tool_input, "actions")
        if not all(isinstance(entry, str) for entry in actions):
            raise ValueError("Support model returned invalid review actions.")
        normalized = {
            "customer_id": read_string(tool_input, "customerId"),
            "actions": actions,
        }
    else:
        raise ValueError(f'Support model selected unsupported tool "{tool}".')
    return ActionDecision(thought, SupportAction(tool, normalized))


def lookup_customer(email: str) -> dict[str, Any]:
    with tool_call(
        name="lookup_customer",
        tool_type="function",
        args_summary=f'{{"email":"{email}"}}',
    ) as tool:
        tool.capture_input_content({"email": email})
        sleep(100)
        customer = {
            "tool": "lookup_customer",
            "customer_id": "cus_7021",
            "display_name": "Alex",
        }
        tool.capture_output_content(customer)
        return customer


def list_subscriptions(customer_id: str) -> dict[str, Any]:
    with tool_call(
        name="list_subscriptions",
        tool_type="function",
        args_summary=f'{{"customer_id":"{customer_id}"}}',
    ) as tool:
        tool.capture_input_content({"customer_id": customer_id})
        sleep(120)
        subscriptions = {
            "tool": "list_subscriptions",
            "duplicate_subscription_id": "sub_b",
            "duplicate_invoice_id": "inv_duplicate_20261201",
            "duplicate_amount": 129,
            "currency": "USD",
        }
        tool.capture_output_content(subscriptions)
        return subscriptions


def lookup_refund_policy(query: str) -> dict[str, Any]:
    with retrieval(
        name="lookup_refund_policy",
        source="support-policy",
        query=query,
        top_k=3,
        result_count=1,
        document_ids=["duplicate-charge-policy"],
        scores=[0.95],
        input_summary=query,
        output_summary=(
            "Duplicate charges may be refunded after cancellation."
        ),
    ):
        sleep(130)
    return {
        "tool": "lookup_refund_policy",
        "policy_id": "duplicate_charge_v3",
        "refund_eligible": True,
    }


def cancel_subscription(
    state: SupportState,
    cancellation: dict[str, Any],
) -> dict[str, Any]:
    try:
        with tool_call(
            name="cancel_subscription",
            tool_type="http",
            args_summary=(
                f'{{"subscription_id":"'
                f'{cancellation["subscription_id"]}"}}'
            ),
        ) as tool:
            tool.capture_input_content(cancellation)
            sleep(180)
            state.cancellation_attempts += 1
            if state.cancellation_attempts == 1:
                raise RuntimeError(
                    "Billing upstream timed out after 8000ms; "
                    "cancellation status is unknown."
                )
            state.duplicate_active = False
            message = "Subscription sub_b is cancelled."
            tool.capture_output_content(message)
    except RuntimeError as error:
        return {
            "tool": "cancel_subscription",
            "succeeded": False,
            "message": str(error),
        }
    return {
        "tool": "cancel_subscription",
        "succeeded": True,
        "message": message,
    }


def issue_refund(
    state: SupportState,
    refund: dict[str, Any],
) -> dict[str, Any]:
    if state.duplicate_active:
        raise RuntimeError("Cannot refund an active duplicate subscription.")

    with tool_call(
        name="issue_refund",
        tool_type="http",
        args_summary=f'{{"amount":{refund["amount"]}}}',
    ) as tool:
        tool.capture_input_content(refund)
        sleep(150)
        result = {
            "tool": "issue_refund",
            "refund_id": "rf_20261205_001",
            "status": "submitted",
        }
        tool.capture_output_content(result)
        return result


def review_case(
    customer_id: str,
    actions: list[str],
) -> dict[str, Any]:
    with sub_agent(
        name="compliance-reviewer",
        role="billing-compliance",
        input_summary=f"Review customer {customer_id}'s billing case.",
    ):
        with tool_call(
            name="inspect_audit_log",
            tool_type="function",
            args_summary=f'{{"customer_id":"{customer_id}"}}',
        ) as tool:
            tool.capture_input_content({"customer_id": customer_id})
            sleep(100)
            tool.capture_output_content(actions)

        review = request_json_decision(
            name="review_billing_actions",
            system_prompt=COMPLIANCE_REVIEWER_SYSTEM_PROMPT,
            user_input=json.dumps(
                {"customer_id": customer_id, "actions": actions}
            ),
            scratchpad=[],
            input_summary=(
                "Confirm the billing actions comply with policy."
            ),
            prompt_version="support-v7",
        )
        return {
            "tool": "review_case",
            "approved": read_bool(review, "approved"),
            "notes": read_string(review, "notes"),
        }
