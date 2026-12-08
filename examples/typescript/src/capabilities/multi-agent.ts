import {
  withAgentRun,
  withSubAgent,
  withToolCall,
} from "runprism-otel-sdk";

import {
  runReActLoop,
  type ReActDecision,
  type ReActStep,
} from "../react-loop.js";
import {
  readArray,
  readBoolean,
  readDecisionType,
  readObject,
  readString,
  requestJsonDecision,
} from "../model.js";
import { sleep } from "../shared.js";

const LEAD_AGENT_SYSTEM_PROMPT =
  "You are a lead research agent. Delegate source verification to a research worker before producing a concise, evidence-based vendor comparison. Return only JSON. For a tool step return {\"type\":\"action\",\"thought\":\"...\",\"action\":{\"tool\":\"delegate_research\",\"input\":{\"claims\":[\"...\"]}}}. For a final answer return {\"type\":\"final\",\"thought\":\"...\",\"result\":\"...\"}. Use observations from the scratchpad and do not claim that claims are verified before the worker returns support.";
const RESEARCH_WORKER_SYSTEM_PROMPT =
  "You are a source-verification research worker. Check vendor pricing claims against retrieved pricing pages. Return only JSON. For a tool step return {\"type\":\"action\",\"thought\":\"...\",\"action\":{\"tool\":\"fetch_pricing_page\",\"input\":{\"vendors\":[\"A\",\"B\"]}}}. For a final verdict return {\"type\":\"final\",\"thought\":\"...\",\"result\":{\"supported\":true,\"summary\":\"...\"}}. Base the verdict only on the fetched observations.";

interface ResearchAction {
  tool: "fetch_pricing_page";
  input: { vendors: string[] };
}

interface ResearchObservation {
  pages: Array<{
    vendor: string;
    includedUsage: string;
    overageRate: string;
  }>;
}

interface DelegateAction {
  tool: "delegate_research";
  input: { claims: string[] };
}

interface DelegateObservation {
  supported: boolean;
  summary: string;
}

export async function runMultiAgentExample(): Promise<void> {
  const userInput =
    "Compare Vendor A and Vendor B. Delegate verification of these claims: Vendor A is cheaper at high volume, and Vendor B is cheaper to start.";

  await withAgentRun(
    {
      name: "lead-agent",
      userId: "demo-user-lead-01",
      sessionId: `example-multi-${Date.now()}`,
      taskType: "research",
      inputSummary: userInput,
      inputContent: {
        systemPrompt: LEAD_AGENT_SYSTEM_PROMPT,
        request: userInput,
      },
      extractOutputContent: (result) => result,
    },
    async (run) => {
      const loop = await runReActLoop<
        DelegateAction,
        DelegateObservation,
        string
      >({
        maxSteps: 3,
        decide: async ({ step, scratchpad }) =>
          parseLeadDecision(
            await requestJsonDecision({
              name:
                step === 1 ? "delegate" : "final_summary",
              systemPrompt: LEAD_AGENT_SYSTEM_PROMPT,
              userInput,
              scratchpad,
              inputSummary:
                "Choose the next lead-agent action from the request and worker observations.",
            }),
          ),
        act: async (action) => {
          const result = await runResearchWorker(action.input.claims);
          return {
            supported: result.supported,
            summary: result.summary,
          };
        },
      });

      if (loop.result === undefined) {
        const answer =
          "The lead agent reached its step limit before producing a summary.";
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

async function runResearchWorker(
  claims: string[],
): Promise<DelegateObservation> {
  return withSubAgent(
    {
      name: "research-worker",
      role: "source-verifier",
      inputSummary: `Verify pricing claims: ${claims.join(" ")}`,
      inputContent: {
        systemPrompt: RESEARCH_WORKER_SYSTEM_PROMPT,
        claims,
      },
      extractOutputContent: (result) => result,
    },
    async () => {
      const loop = await runReActLoop<
        ResearchAction,
        ResearchObservation,
        DelegateObservation
      >({
        maxSteps: 3,
        decide: async ({ step, scratchpad }) =>
          parseResearchDecision(
            await requestJsonDecision({
              name:
                step === 1 ? "plan_verification" : "verify_claims",
              systemPrompt: RESEARCH_WORKER_SYSTEM_PROMPT,
              userInput: claims.join("\n"),
              scratchpad,
              inputSummary:
                "Choose the next verification action from the claims and fetched pricing pages.",
            }),
          ),
        act: async (action) =>
          withToolCall(
            {
              name: action.tool,
              type: "http",
              argsSummary: JSON.stringify(action.input),
              inputContent: action.input,
              extractOutputContent: (result) => result,
            },
            async () => {
              await sleep(150);
              return {
                pages: [
                  {
                    vendor: "A",
                    includedUsage: "200k requests",
                    overageRate: "$0.20 / 1k",
                  },
                  {
                    vendor: "B",
                    includedUsage: "50k requests",
                    overageRate: "$0.35 / 1k",
                  },
                ],
              };
            },
          ),
      });

      return (
        loop.result ?? {
          supported: false,
          summary:
            "The research worker reached its step limit without a verdict.",
        }
      );
    },
  );
}

function parseLeadDecision(
  value: Record<string, unknown>,
): ReActDecision<DelegateAction, string> {
  const thought = readString(value, "thought");
  if (readDecisionType(value) === "final") {
    return {
      type: "final",
      thought,
      result: readString(value, "result"),
    };
  }
  const action = readObject(value, "action");
  if (readString(action, "tool") !== "delegate_research") {
    throw new Error("Lead model selected an unsupported tool.");
  }
  const input = readObject(action, "input");
  const claims = readArray(input, "claims");
  if (!claims.every((claim) => typeof claim === "string")) {
    throw new Error("Lead model returned invalid claims.");
  }
  return {
    type: "action",
    thought,
    action: {
      tool: "delegate_research",
      input: { claims },
    },
  };
}

function parseResearchDecision(
  value: Record<string, unknown>,
): ReActDecision<ResearchAction, DelegateObservation> {
  const thought = readString(value, "thought");
  if (readDecisionType(value) === "final") {
    const result = readObject(value, "result");
    return {
      type: "final",
      thought,
      result: {
        supported: readBoolean(result, "supported"),
        summary: readString(result, "summary"),
      },
    };
  }
  const action = readObject(value, "action");
  if (readString(action, "tool") !== "fetch_pricing_page") {
    throw new Error("Research model selected an unsupported tool.");
  }
  const input = readObject(action, "input");
  const vendors = readArray(input, "vendors");
  if (!vendors.every((vendor) => typeof vendor === "string")) {
    throw new Error("Research model returned invalid vendors.");
  }
  return {
    type: "action",
    thought,
    action: {
      tool: "fetch_pricing_page",
      input: { vendors },
    },
  };
}
