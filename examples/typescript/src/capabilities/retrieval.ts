import {
  withAgentRun,
  withRetrieval,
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

const RESEARCH_AGENT_SYSTEM_PROMPT =
  "You are a research agent. Return only JSON. Tool: search_pricing_docs {query}. A tool call is {\"type\":\"action\",\"thought\":\"...\",\"action\":{\"tool\":\"search_pricing_docs\",\"query\":\"...\"}}. A final answer is {\"type\":\"final\",\"thought\":\"...\",\"result\":\"...\"}. For this fixture, if the scratchpad is empty, search exactly once. After any successful retrieval observation, return the final answer instead of searching again. Summarize only evidence present in the observation and do not invent numeric prices.";

interface SearchAction {
  tool: "search_pricing_docs";
  query: string;
}

interface SearchObservation {
  documentIds: string[];
  scores: number[];
}

export async function runRetrievalExample(): Promise<void> {
  const userInput =
    "Summarize how the three leading vendors price overage usage.";

  await withAgentRun(
    {
      name: "research-agent",
      userId: "demo-user-researcher-01",
      sessionId: `example-research-${Date.now()}`,
      taskType: "research",
      inputSummary: userInput,
      inputContent: {
        systemPrompt: RESEARCH_AGENT_SYSTEM_PROMPT,
        request: userInput,
      },
      extractOutputContent: (result) => result,
    },
    async (run) => {
      const loop = await runReActLoop<
        SearchAction,
        SearchObservation,
        string
      >({
        maxSteps: 4,
        decide: async ({ step, scratchpad }) =>
          parseResearchDecision(
            await requestJsonDecision({
              name:
                step === 1
                  ? "plan_document_search"
                  : "write_comparison",
              systemPrompt: RESEARCH_AGENT_SYSTEM_PROMPT,
              userInput,
              scratchpad,
              inputSummary:
                "Choose the next research action from the request and retrieved evidence.",
            }),
          ),
        act: async (action) =>
          withRetrieval(
            {
              name: "search_pricing_docs",
              source: "internal-docs",
              query: action.query,
              topK: 5,
              resultCount: 3,
              documentIds: [
                "pricing-a",
                "pricing-b",
                "pricing-c",
              ],
              scores: [0.94, 0.88, 0.81],
              inputSummary: action.query,
              outputSummary: "Three pricing documents matched the query.",
              inputContent: action,
              extractOutputContent: (result) => result,
            },
            async () => {
              await sleep(180);
              return {
                documentIds: [
                  "pricing-a",
                  "pricing-b",
                  "pricing-c",
                ],
                scores: [0.94, 0.88, 0.81],
              };
            },
          ),
      });

      if (loop.result === undefined) {
        const answer =
          "The research agent reached its step limit before writing a comparison.";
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

function parseResearchDecision(
  value: Record<string, unknown>,
): ReActDecision<SearchAction, string> {
  const thought = readString(value, "thought");
  if (readDecisionType(value) === "final") {
    return {
      type: "final",
      thought,
      result: readString(value, "result"),
    };
  }
  const action = readObject(value, "action");
  if (readString(action, "tool") !== "search_pricing_docs") {
    throw new Error("Research model selected an unsupported tool.");
  }
  return {
    type: "action",
    thought,
    action: {
      tool: "search_pricing_docs",
      query: readString(action, "query"),
    },
  };
}
