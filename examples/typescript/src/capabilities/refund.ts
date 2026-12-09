import {
  withAgentRun,
  withToolCall,
} from "runprism-otel-sdk";

import {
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

const MAX_STEPS = 4;
const REFUND_AGENT_SYSTEM_PROMPT =
  "You are a refund agent. Return only JSON. Tools: lookup_order {orderId}; lookup_refund_policy {orderId,deliveredAt}. A tool call is {\"type\":\"action\",\"thought\":\"...\",\"action\":{\"tool\":\"...\",\"input\":{...}}}. A final answer is {\"type\":\"final\",\"thought\":\"...\",\"result\":\"...\"}. Fetch the order and its delivery date before checking policy, then answer from the returned eligibility fields without inventing data.";

interface OrderRecord {
  orderId: string;
  status: "delivered";
  purchasedAt: string;
  deliveredAt: string;
  amount: number;
  currency: "USD";
}

interface RefundPolicy {
  policyId: string;
  windowDays: number;
  elapsedDays: number;
  eligibleForFullRefund: boolean;
}

type RefundAction =
  | {
      tool: "lookup_order";
      input: { orderId: string };
    }
  | {
      tool: "lookup_refund_policy";
      input: { orderId: string; deliveredAt: string };
    };

type RefundObservation =
  | { tool: "lookup_order"; output: OrderRecord }
  | { tool: "lookup_refund_policy"; output: RefundPolicy };

type OrderObservation = Extract<
  RefundObservation,
  { tool: "lookup_order" }
>;
type PolicyObservation = Extract<
  RefundObservation,
  { tool: "lookup_refund_policy" }
>;

export async function runRefundExample(): Promise<void> {
  const userInput =
    "Review refund request for order A-18421 and decide whether an automatic refund is allowed.";

  await withAgentRun(
    {
      name: "refund-agent",
      userId: "demo-user-customer-18421",
      sessionId: `example-refund-${Date.now()}`,
      taskType: "refund",
      promptVersion: "refund-v12",
      evalCaseId: "refund-case-001",
      inputSummary: userInput,
      inputContent: {
        systemPrompt: REFUND_AGENT_SYSTEM_PROMPT,
        request: userInput,
      },
      extractOutputContent: (result) => result,
    },
    async (run) => {
      const loop = await runReActLoop<
        RefundAction,
        RefundObservation,
        string
      >({
        maxSteps: MAX_STEPS,
        decide: async ({ step, scratchpad }) =>
          parseRefundDecision(
            await requestJsonDecision({
              name: `react-decide-${step}`,
              systemPrompt: REFUND_AGENT_SYSTEM_PROMPT,
              userInput,
              scratchpad,
              inputSummary:
                "Choose the next refund action from the request and prior observations.",
              promptId: "refund-policy",
              promptVersion: "refund-v12",
            }),
          ),
        act: async (action) => {
          if (action.tool === "lookup_order") {
            const output = await withToolCall(
              {
                name: "query_order",
                type: "function",
                argsSummary: JSON.stringify(action.input),
                inputContent: action.input,
                extractOutputContent: (result) => result,
              },
              async () => {
                await sleep(120);
                return lookupOrder(action.input.orderId);
              },
            );
            return { tool: "lookup_order", output };
          }

          const output = await withToolCall(
            {
              name: "lookup_refund_policy",
              type: "function",
              argsSummary: JSON.stringify(action.input),
              inputContent: action.input,
              extractOutputContent: (result) => result,
            },
            async () => {
              await sleep(110);
              return lookupRefundPolicy(action.input.deliveredAt);
            },
          );
          return { tool: "lookup_refund_policy", output };
        },
      });

      if (loop.result === undefined) {
        const answer =
          "The refund agent reached its step limit without a final answer.";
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

function parseRefundDecision(
  value: Record<string, unknown>,
): ReActDecision<RefundAction, string> {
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
  if (tool === "lookup_order") {
    return {
      type: "action",
      thought,
      action: {
        tool,
        input: { orderId: readString(input, "orderId") },
      },
    };
  }
  if (tool === "lookup_refund_policy") {
    return {
      type: "action",
      thought,
      action: {
        tool,
        input: {
          orderId: readString(input, "orderId"),
          deliveredAt: readString(input, "deliveredAt"),
        },
      },
    };
  }
  throw new Error(`Refund model selected unsupported tool "${tool}".`);
}

async function lookupOrder(orderId: string): Promise<OrderRecord> {
  return {
    orderId,
    status: "delivered",
    purchasedAt: "2026-11-25",
    deliveredAt: "2026-11-28",
    amount: 129,
    currency: "USD",
  };
}

async function lookupRefundPolicy(
  deliveredAt: string,
): Promise<RefundPolicy> {
  const elapsedDays = daysBetween(deliveredAt, "2026-12-05");
  const windowDays = 14;
  return {
    policyId: "refund-policy-v12",
    windowDays,
    elapsedDays,
    eligibleForFullRefund: elapsedDays <= windowDays,
  };
}

function daysBetween(startDate: string, endDate: string): number {
  const millisecondsPerDay = 24 * 60 * 60 * 1000;
  return Math.round(
    (Date.parse(endDate) - Date.parse(startDate)) / millisecondsPerDay,
  );
}
