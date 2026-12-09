import {
  withAgentRun,
  withRetrieval,
  withSubAgent,
  withToolCall,
} from "runprism-otel-sdk";

import {
  readArray,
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

const SOURCE_FILE = "src/pricing.ts";
const TEST_FILE = "test/pricing.test.ts";
const MAX_STEPS = 10;
const CODING_AGENT_SYSTEM_PROMPT =
  "You are a coding agent fixing a failing test in a simulated repository. Return only JSON. Tools: search_repository {query}; read_file {path}; apply_patch {path,oldText,newText}; run_tests {suite}; review_diff {files}. A tool call is {\"type\":\"action\",\"thought\":\"...\",\"action\":{\"tool\":\"...\",\"input\":{...}}}. A final answer is {\"type\":\"final\",\"thought\":\"...\",\"result\":\"...\"}. Inspect the test and implementation before patching, retry a failed patch, run tests after a successful patch, request review after tests pass, and base the final answer on the observations.";
const REVIEWER_SYSTEM_PROMPT =
  "You are an API-compatibility reviewer. Return only JSON with {\"approved\":boolean,\"notes\":\"...\"}. Approve only when the supplied diff evidence shows that the public function signature is unchanged and the behavior matches the test.";

type CodingAction =
  | {
      tool: "search_repository";
      input: { query: string };
    }
  | {
      tool: "read_file";
      input: { path: string };
    }
  | {
      tool: "apply_patch";
      input: {
        path: string;
        oldText: string;
        newText: string;
      };
    }
  | {
      tool: "run_tests";
      input: { suite: string };
    }
  | {
      tool: "review_diff";
      input: { files: string[] };
    };

interface SearchObservation {
  tool: "search_repository";
  files: string[];
}

interface ReadObservation {
  tool: "read_file";
  path: string;
  content: string;
}

interface PatchObservation {
  tool: "apply_patch";
  succeeded: boolean;
  message: string;
}

interface TestObservation {
  tool: "run_tests";
  passed: boolean;
  output: string;
}

interface ReviewObservation {
  tool: "review_diff";
  approved: boolean;
  notes: string;
}

type CodingObservation =
  | SearchObservation
  | ReadObservation
  | PatchObservation
  | TestObservation
  | ReviewObservation;

interface MockRepository {
  patchAttempts: number;
  fixed: boolean;
}

export async function runCodingAgentExample(): Promise<void> {
  const userInput =
    "Fix the failing formatPrice test without changing its public API.";
  const repository: MockRepository = {
    patchAttempts: 0,
    fixed: false,
  };

  await withAgentRun(
    {
      name: "coding-agent",
      userId: "demo-user-developer-01",
      sessionId: `example-coding-${Date.now()}`,
      taskType: "other",
      inputSummary: userInput,
      inputContent: {
        systemPrompt: CODING_AGENT_SYSTEM_PROMPT,
        request: userInput,
      },
      extractOutputContent: (result) => result,
    },
    async (run) => {
      const loop = await runReActLoop<
        CodingAction,
        CodingObservation,
        string
      >({
        maxSteps: MAX_STEPS,
        decide: async ({ step, scratchpad }) =>
          parseCodingDecision(
            await requestJsonDecision({
              name: `plan-step-${step}`,
              systemPrompt: CODING_AGENT_SYSTEM_PROMPT,
              userInput,
              scratchpad,
              inputSummary:
                "Choose the next coding action from the current scratchpad.",
            }),
          ),
        act: async (action) => {
          switch (action.tool) {
            case "search_repository":
              return searchRepository(action.input.query);
            case "read_file":
              return readFile(action.input.path);
            case "apply_patch":
              return applyPatch(repository, action.input);
            case "run_tests":
              return runTests(repository, action.input.suite);
            case "review_diff":
              return reviewDiff(action.input.files);
          }
        },
      });

      if (loop.result === undefined) {
        const answer =
          "The coding agent reached its step limit without completing the fix.";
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

function parseCodingDecision(
  value: Record<string, unknown>,
): ReActDecision<CodingAction, string> {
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
    case "search_repository":
      return {
        type: "action",
        thought,
        action: {
          tool,
          input: { query: readString(input, "query") },
        },
      };
    case "read_file":
      return {
        type: "action",
        thought,
        action: {
          tool,
          input: { path: readString(input, "path") },
        },
      };
    case "apply_patch":
      return {
        type: "action",
        thought,
        action: {
          tool,
          input: {
            path: readString(input, "path"),
            oldText: readString(input, "oldText"),
            newText: readString(input, "newText"),
          },
        },
      };
    case "run_tests":
      return {
        type: "action",
        thought,
        action: {
          tool,
          input: { suite: readString(input, "suite") },
        },
      };
    case "review_diff": {
      const files = readArray(input, "files");
      if (!files.every((file) => typeof file === "string")) {
        throw new Error("Coding model returned invalid review files.");
      }
      return {
        type: "action",
        thought,
        action: { tool, input: { files } },
      };
    }
    default:
      throw new Error(`Coding model selected unsupported tool "${tool}".`);
  }
}

async function searchRepository(
  query: string,
): Promise<SearchObservation> {
  const files = await withRetrieval(
    {
      name: "search_repository",
      source: "workspace",
      query,
      topK: 5,
      resultCount: 3,
      documentIds: [TEST_FILE, SOURCE_FILE, "package.json"],
      scores: [0.96, 0.92, 0.73],
      inputSummary: query,
      outputSummary: "Located the failing test and implementation.",
      inputContent: { query },
      extractOutputContent: (result) => result,
    },
    async () => {
      await sleep(120);
      return [TEST_FILE, SOURCE_FILE, "package.json"];
    },
  );
  return { tool: "search_repository", files };
}

async function readFile(path: string): Promise<ReadObservation> {
  const content = await withToolCall(
    {
      name: "read_file",
      type: "function",
      argsSummary: JSON.stringify({ path }),
      inputContent: { path },
      extractOutputContent: (result) => result,
    },
    async () => {
      await sleep(100);
      return path === TEST_FILE
        ? [
            "test('formats cents as USD', () => {",
            "  expect(formatPrice(1234)).toBe('$12.34');",
            "});",
          ].join("\n")
        : [
            "export function formatPrice(cents: number): string {",
            "  return `$${cents}`;",
            "}",
          ].join("\n");
    },
  );
  return { tool: "read_file", path, content };
}

async function applyPatch(
  repository: MockRepository,
  input: Extract<CodingAction, { tool: "apply_patch" }>["input"],
): Promise<PatchObservation> {
  try {
    const message = await withToolCall(
      {
        name: "apply_patch",
        type: "function",
        argsSummary: JSON.stringify({
          path: input.path,
          newText: input.newText,
        }),
        inputContent: input,
        extractOutputContent: (result) => result,
      },
      async () => {
        await sleep(140);
        repository.patchAttempts += 1;
        if (repository.patchAttempts === 1) {
          throw new Error(
            "Patch context became stale after reading the source file.",
          );
        }
        repository.fixed = true;
        return `Updated ${input.path}.`;
      },
    );
    return {
      tool: "apply_patch",
      succeeded: true,
      message,
    };
  } catch (error) {
    return {
      tool: "apply_patch",
      succeeded: false,
      message:
        error instanceof Error ? error.message : "Patch failed.",
    };
  }
}

async function runTests(
  repository: MockRepository,
  suite: string,
): Promise<TestObservation> {
  const passed = await withToolCall(
    {
      name: "run_tests",
      type: "function",
      argsSummary: JSON.stringify({ suite }),
      inputContent: { suite },
      extractOutputContent: (result) => result,
    },
    async () => {
      await sleep(180);
      return repository.fixed;
    },
  );
  return {
    tool: "run_tests",
    passed,
    output: passed
      ? "PASS test/pricing.test.ts (1 test)"
      : "FAIL test/pricing.test.ts: expected '$12.34', received '$1234'",
  };
}

async function reviewDiff(
  files: string[],
): Promise<ReviewObservation> {
  return withSubAgent(
    {
      name: "review-worker",
      role: "api-compatibility-reviewer",
      inputSummary: `Review the formatPrice patch in ${files.join(", ")}.`,
      inputContent: {
        systemPrompt: REVIEWER_SYSTEM_PROMPT,
        files,
      },
      extractOutputContent: (result) => result,
    },
    async () => {
      await withToolCall(
        {
          name: "inspect_diff",
          type: "function",
          argsSummary: JSON.stringify({ files }),
          inputContent: { files },
          extractOutputContent: (result) => result,
        },
        async () => {
          await sleep(100);
          return "formatPrice keeps its number -> string signature.";
        },
      );

      const review = await requestJsonDecision({
        name: "review_change",
        systemPrompt: REVIEWER_SYSTEM_PROMPT,
        userInput: JSON.stringify({
          files,
          evidence:
            "formatPrice keeps its number -> string signature.",
        }),
        scratchpad: [],
        inputSummary:
          "Review the patch for correctness and public API compatibility.",
      });
      return {
        tool: "review_diff" as const,
        approved: readBoolean(review, "approved"),
        notes: readString(review, "notes"),
      };
    },
  );
}
