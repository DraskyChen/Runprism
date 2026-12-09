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

const SUPPORT_AGENT_SYSTEM_PROMPT =
  "You are a support agent testing failure recovery. Return only JSON. Tool: cancel_subscription {subscriptionId,reason}. A tool call is {\"type\":\"action\",\"thought\":\"...\",\"action\":{\"tool\":\"cancel_subscription\",\"input\":{\"subscriptionId\":\"sub_b\",\"reason\":\"duplicate\"}}}. A final answer is {\"type\":\"final\",\"thought\":\"...\",\"result\":\"...\"}. After a tool observation, report whether cancellation was confirmed. Never claim success when the observation says it failed.";

interface CancellationAction {
  tool: "cancel_subscription";
  input: {
    subscriptionId: string;
    reason: string;
  };
}

interface CancellationObservation {
  succeeded: boolean;
  message: string;
}

export async function runToolFailureExample(): Promise<void> {
  const userInput =
    "Cancel duplicate subscription sub_b with reason duplicate, then confirm whether the cancellation succeeded.";

  await withAgentRun(
    {
      name: "support-agent",
      userId: "demo-user-alex-7021",
      sessionId: `example-support-${Date.now()}`,
      taskType: "support",
      promptVersion: "support-v7",
      inputSummary: userInput,
      inputContent: {
        systemPrompt: SUPPORT_AGENT_SYSTEM_PROMPT,
        request: userInput,
      },
      extractOutputContent: (result) => result,
    },
    async (run) => {
      const loop = await runReActLoop<
        CancellationAction,
        CancellationObservation,
        string
      >({
        maxSteps: 3,
        decide: async ({ step, scratchpad }) =>
          parseSupportDecision(
            await requestJsonDecision({
              name: step === 1 ? "plan-cancellation" : "explain-failure",
              systemPrompt: SUPPORT_AGENT_SYSTEM_PROMPT,
              userInput,
              scratchpad,
              inputSummary:
                "Choose the next support action, using any tool observation from the prior step.",
              promptVersion: "support-v7",
            }),
          ),
        act: async (action) => {
          try {
            await withToolCall(
              {
                name: "cancel_subscription",
                type: "http",
                argsSummary: JSON.stringify(action.input),
                inputContent: action.input,
                extractOutputContent: (result) => result,
              },
              async () => {
                await sleep(260);
                throw new Error(
                  "Billing upstream timed out after 8000ms",
                );
              },
            );
          } catch (error) {
            return {
              succeeded: false,
              message:
                error instanceof Error
                  ? error.message
                  : "Billing tool failed.",
            };
          }

          return {
            succeeded: true,
            message: "The duplicate subscription was cancelled.",
          };
        },
      });

      if (loop.result === undefined) {
        const answer =
          "The cancellation could not be confirmed. A retry is required.";
        run.setOutputSummary(answer);
        run.complete("failed", "error");
        return answer;
      }

      run.setOutputSummary(loop.result);
      run.complete("failed", "error");
      return loop.result;
    },
  );
}

function parseSupportDecision(
  value: Record<string, unknown>,
): ReActDecision<CancellationAction, string> {
  const thought = readString(value, "thought");
  if (readDecisionType(value) === "final") {
    return {
      type: "final",
      thought,
      result: readString(value, "result"),
    };
  }
  const action = readObject(value, "action");
  if (readString(action, "tool") !== "cancel_subscription") {
    throw new Error("Support model selected an unsupported tool.");
  }
  const input = readObject(action, "input");
  return {
    type: "action",
    thought,
    action: {
      tool: "cancel_subscription",
      input: {
        subscriptionId: readString(input, "subscriptionId"),
        reason: readString(input, "reason"),
      },
    },
  };
}
