import {
  withAgentRun,
  withRetrieval,
  withSubAgent,
  withToolCall,
} from "runprism-otel-sdk";

import {
  readBoolean,
  readDecisionType,
  readObject,
  readString,
  requestJsonDecision,
} from "../model.js";
import {
  runReActLoop,
  type ReActDecision,
} from "../react-loop.js";
import { sleep } from "../shared.js";

const CUSTOMER_EMAIL = "alex@example.com";
const MAX_STEPS = 9;
const SUPPORT_AGENT_SYSTEM_PROMPT =
  "You are a customer-support agent handling a simulated duplicate subscription charge. Return only JSON. Tools: lookup_customer {email}; list_subscriptions {customerId}; lookup_refund_policy {query}; cancel_subscription {subscriptionId,reason}; issue_refund {invoiceId,amount,currency}; review_case {customerId,actions}. A tool call is {\"type\":\"action\",\"thought\":\"...\",\"action\":{\"tool\":\"...\",\"input\":{...}}}. A final answer is {\"type\":\"final\",\"thought\":\"...\",\"result\":\"...\"}. Verify the customer and duplicate charge, retrieve policy, cancel before refunding, retry an unconfirmed cancellation, request compliance review after billing actions, and base the answer on tool observations.";
const COMPLIANCE_REVIEWER_SYSTEM_PROMPT =
  "You are a billing-compliance reviewer. Return only JSON with {\"approved\":boolean,\"notes\":\"...\"}. Approve only when the audit actions show the duplicate subscription was cancelled before the refund was submitted and no policy issue is visible.";

type SupportAction =
  | {
      tool: "lookup_customer";
      input: { email: string };
    }
  | {
      tool: "list_subscriptions";
      input: { customerId: string };
    }
  | {
      tool: "lookup_refund_policy";
      input: { query: string };
    }
  | {
      tool: "cancel_subscription";
      input: { subscriptionId: string; reason: string };
    }
  | {
      tool: "issue_refund";
      input: { invoiceId: string; amount: number; currency: string };
    }
  | {
      tool: "review_case";
      input: { customerId: string; actions: string[] };
    };

interface CustomerObservation {
  tool: "lookup_customer";
  customerId: string;
  displayName: string;
}

interface SubscriptionObservation {
  tool: "list_subscriptions";
  duplicateSubscriptionId: string;
  duplicateInvoiceId: string;
  duplicateAmount: number;
  currency: string;
}

interface PolicyObservation {
  tool: "lookup_refund_policy";
  policyId: string;
  refundEligible: boolean;
}

interface CancellationObservation {
  tool: "cancel_subscription";
  succeeded: boolean;
  message: string;
}

interface RefundObservation {
  tool: "issue_refund";
  refundId: string;
  status: "submitted";
}

interface ReviewObservation {
  tool: "review_case";
  approved: boolean;
  notes: string;
}

type SupportObservation =
  | CustomerObservation
  | SubscriptionObservation
  | PolicyObservation
  | CancellationObservation
  | RefundObservation
  | ReviewObservation;

interface SupportState {
  cancellationAttempts: number;
  duplicateActive: boolean;
}

export async function runSupportAgentExample(): Promise<void> {
  const sessionId = `example-support-conversation-${Date.now()}`;
  const userInputs = [
    "Alex (alex@example.com) reports a duplicate annual subscription charge. Find the duplicate subscription and summarize refund eligibility without changing billing yet.",
    "Continue in the same support session for Alex (alex@example.com): cancel duplicate subscription sub_b and issue the policy-approved refund.",
  ] as const;
  const state: SupportState = {
    cancellationAttempts: 0,
    duplicateActive: true,
  };

  for (const userInput of userInputs) {
    await withAgentRun(
      {
        name: "customer-support-agent",
        userId: "demo-user-alex-7021",
        sessionId,
        taskType: "support",
        promptVersion: "support-v7",
        inputSummary: userInput,
        inputContent: {
          systemPrompt: SUPPORT_AGENT_SYSTEM_PROMPT,
          request: userInput,
          customerEmail: CUSTOMER_EMAIL,
        },
        extractOutputContent: (result) => result,
      },
      async (run) => {
      const loop = await runReActLoop<
        SupportAction,
        SupportObservation,
        string
      >({
        maxSteps: MAX_STEPS,
        decide: async ({ step, scratchpad }) =>
          parseSupportDecision(
            await requestJsonDecision({
              name: `react-support-step-${step}`,
              systemPrompt: SUPPORT_AGENT_SYSTEM_PROMPT,
              userInput,
              scratchpad,
              inputSummary:
                "Choose the next customer-support action from the request and scratchpad.",
              promptVersion: "support-v7",
            }),
          ),
        act: async (action) => {
          switch (action.tool) {
            case "lookup_customer":
              return lookupCustomer(action.input.email);
            case "list_subscriptions":
              return listSubscriptions(action.input.customerId);
            case "lookup_refund_policy":
              return lookupRefundPolicy(action.input.query);
            case "cancel_subscription":
              return cancelSubscription(state, action.input);
            case "issue_refund":
              return issueRefund(state, action.input);
            case "review_case":
              return reviewCase(action.input.customerId, action.input.actions);
          }
        },
      });

      if (loop.result === undefined) {
        const answer =
          "The support agent reached its step limit before resolving the case.";
        run.setOutputSummary(answer);
        run.complete("partial", "max_steps");
        return answer;
      }

      run.setOutputSummary(loop.result);
      run.complete("success", "final_answer");
        return loop.result;
      },
    );
  }
}

function parseSupportDecision(
  value: Record<string, unknown>,
): ReActDecision<SupportAction, string> {
  const thought = readString(value, "thought");
  if (readDecisionType(value) === "final") {
    return {
      type: "final",
      thought,
      result: readString(value, "result"),
    };
  }
  const action = readObject(value, "action");
  const tool = readString(action, "tool");
  const input = readObject(action, "input");

  switch (tool) {
    case "lookup_customer":
      return {
        type: "action",
        thought,
        action: {
          tool,
          input: { email: readString(input, "email") },
        },
      };
    case "list_subscriptions":
      return {
        type: "action",
        thought,
        action: {
          tool,
          input: { customerId: readString(input, "customerId") },
        },
      };
    case "lookup_refund_policy":
      return {
        type: "action",
        thought,
        action: {
          tool,
          input: { query: readString(input, "query") },
        },
      };
    case "cancel_subscription":
      return {
        type: "action",
        thought,
        action: {
          tool,
          input: {
            subscriptionId: readString(input, "subscriptionId"),
            reason: readString(input, "reason"),
          },
        },
      };
    case "issue_refund": {
      const amount = input.amount;
      if (typeof amount !== "number") {
        throw new Error("Support model returned an invalid refund amount.");
      }
      return {
        type: "action",
        thought,
        action: {
          tool,
          input: {
            invoiceId: readString(input, "invoiceId"),
            amount,
            currency: readString(input, "currency"),
          },
        },
      };
    }
    case "review_case": {
      const actionValue = input.actions;
      const actions = (
        Array.isArray(actionValue)
          ? actionValue
          : typeof actionValue === "string"
            ? [actionValue]
            : null
      )?.map((entry) =>
        typeof entry === "string" ? entry : JSON.stringify(entry),
      );
      if (actions === null || actions === undefined) {
        throw new Error("Support model returned invalid review actions.");
      }
      return {
        type: "action",
        thought,
        action: {
          tool,
          input: {
            customerId: readString(input, "customerId"),
            actions,
          },
        },
      };
    }
    default:
      throw new Error(`Support model selected unsupported tool "${tool}".`);
  }
}

async function lookupCustomer(
  email: string,
): Promise<CustomerObservation> {
  const customer = await withToolCall(
    {
      name: "lookup_customer",
      type: "function",
      argsSummary: JSON.stringify({ email }),
      inputContent: { email },
      extractOutputContent: (result) => result,
    },
    async () => {
      await sleep(100);
      return {
        customerId: "cus_7021",
        displayName: "Alex",
      };
    },
  );
  return { tool: "lookup_customer", ...customer };
}

async function listSubscriptions(
  customerId: string,
): Promise<SubscriptionObservation> {
  const subscriptions = await withToolCall(
    {
      name: "list_subscriptions",
      type: "function",
      argsSummary: JSON.stringify({ customerId }),
      inputContent: { customerId },
      extractOutputContent: (result) => result,
    },
    async () => {
      await sleep(120);
      return {
        duplicateSubscriptionId: "sub_b",
        duplicateInvoiceId: "inv_duplicate_20261201",
        duplicateAmount: 129,
        currency: "USD",
      };
    },
  );
  return { tool: "list_subscriptions", ...subscriptions };
}

async function lookupRefundPolicy(
  query: string,
): Promise<PolicyObservation> {
  const result = await withRetrieval(
    {
      name: "lookup_refund_policy",
      source: "support-policy",
      query,
      topK: 3,
      resultCount: 1,
      documentIds: ["duplicate-charge-policy"],
      scores: [0.95],
      inputSummary: query,
      outputSummary:
        "Duplicate charges may be refunded after cancelling the duplicate subscription.",
      inputContent: { query },
      extractOutputContent: (result) => result,
    },
    async () => {
      await sleep(130);
      return {
        policyId: "duplicate_charge_v3",
        refundEligible: true,
      };
    },
  );
  return { tool: "lookup_refund_policy", ...result };
}

async function cancelSubscription(
  state: SupportState,
  input: Extract<SupportAction, { tool: "cancel_subscription" }>["input"],
): Promise<CancellationObservation> {
  try {
    const message = await withToolCall(
      {
        name: "cancel_subscription",
        type: "http",
        argsSummary: JSON.stringify(input),
        inputContent: input,
        extractOutputContent: (result) => result,
      },
      async () => {
        await sleep(180);
        state.cancellationAttempts += 1;
        if (state.cancellationAttempts === 1) {
          throw new Error(
            "Billing upstream timed out after 8000ms; cancellation status is unknown.",
          );
        }
        state.duplicateActive = false;
        return "Subscription sub_b is cancelled.";
      },
    );
    return {
      tool: "cancel_subscription",
      succeeded: true,
      message,
    };
  } catch (error) {
    return {
      tool: "cancel_subscription",
      succeeded: false,
      message:
        error instanceof Error ? error.message : "Cancellation failed.",
    };
  }
}

async function issueRefund(
  state: SupportState,
  input: Extract<SupportAction, { tool: "issue_refund" }>["input"],
): Promise<RefundObservation> {
  if (state.duplicateActive) {
    throw new Error(
      "Cannot refund an active duplicate subscription.",
    );
  }

  const result = await withToolCall(
    {
      name: "issue_refund",
      type: "http",
      argsSummary: JSON.stringify(input),
      inputContent: input,
      extractOutputContent: (result) => result,
    },
    async () => {
      await sleep(150);
      return {
        refundId: "rf_20261205_001",
        status: "submitted" as const,
      };
    },
  );
  return { tool: "issue_refund", ...result };
}

async function reviewCase(
  customerId: string,
  actions: string[],
): Promise<ReviewObservation> {
  return withSubAgent(
    {
      name: "compliance-reviewer",
      role: "billing-compliance",
      inputSummary: `Review customer ${customerId}'s billing case.`,
      inputContent: {
        systemPrompt: COMPLIANCE_REVIEWER_SYSTEM_PROMPT,
        customerId,
        actions,
      },
      extractOutputContent: (result) => result,
    },
    async () => {
      await withToolCall(
        {
          name: "inspect_audit_log",
          type: "function",
          argsSummary: JSON.stringify({ customerId }),
          inputContent: { customerId },
          extractOutputContent: (result) => result,
        },
        async () => {
          await sleep(100);
          return actions;
        },
      );

      const review = await requestJsonDecision({
        name: "review_billing_actions",
        systemPrompt: COMPLIANCE_REVIEWER_SYSTEM_PROMPT,
        userInput: JSON.stringify({ customerId, actions }),
        scratchpad: [],
        inputSummary:
          "Confirm the cancellation and refund comply with the duplicate-charge policy.",
        promptVersion: "support-v7",
      });
      return {
        tool: "review_case" as const,
        approved: readBoolean(review, "approved"),
        notes: readString(review, "notes"),
      };
    },
  );
}
