import type {
  AgentTrajectoryStep,
  RuleEvaluatorDefinition,
} from "@runprism/contracts";

export interface RuleEvaluationCase {
  expectedOutput: string | null;
  candidateOutput: string | null;
  latencyMs: number | null;
  costMicros: number | null;
  toolErrorCount: number | null;
  stepCount?: number | null;
  trajectory?: AgentTrajectoryStep[];
}

export interface RuleEvaluationResult {
  score: number;
  pass: boolean;
  reason: string;
}

export class RuleEvaluationUnscorableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RuleEvaluationUnscorableError";
  }
}

export function evaluateRule(
  evaluator: RuleEvaluatorDefinition,
  input: RuleEvaluationCase,
): RuleEvaluationResult {
  switch (evaluator.kind) {
    case "exact": {
      const expected = requiredExpected(input.expectedOutput);
      const candidate = requiredCandidate(input.candidateOutput);
      const equal = evaluator.config.ignoreCase
        ? expected.toLocaleLowerCase() === candidate.toLocaleLowerCase()
        : expected === candidate;
      return binary(equal, "Candidate output matches expected output");
    }
    case "contains": {
      const candidate = requiredCandidate(input.candidateOutput);
      const haystack = evaluator.config.ignoreCase
        ? candidate.toLocaleLowerCase()
        : candidate;
      const needle = evaluator.config.ignoreCase
        ? evaluator.config.value.toLocaleLowerCase()
        : evaluator.config.value;
      return binary(
        haystack.includes(needle),
        `Candidate output ${haystack.includes(needle) ? "contains" : "does not contain"} required text`,
      );
    }
    case "regex": {
      const candidate = requiredCandidate(input.candidateOutput);
      const expression = new RegExp(
        evaluator.config.pattern,
        evaluator.config.ignoreCase ? "i" : "",
      );
      const matched = expression.test(candidate);
      return binary(matched, "Candidate output matches regular expression");
    }
    case "json_valid": {
      const candidate = requiredCandidate(input.candidateOutput);
      try {
        JSON.parse(candidate);
        return binary(true, "Candidate output is valid JSON");
      } catch {
        return binary(false, "Candidate output is not valid JSON");
      }
    }
    case "max_latency_ms":
    case "max_cost_micros":
    case "max_tool_errors": {
      const observed = observedMetric(evaluator.kind, input);
      const passed = observed <= evaluator.config.value;
      return binary(
        passed,
        `${evaluator.kind} observed ${observed}, threshold ${evaluator.config.value}`,
      );
    }
    case "max_steps": {
      const observed = input.stepCount;
      if (observed === null || observed === undefined) {
        throw new RuleEvaluationUnscorableError(
          "Trace step count is unavailable",
        );
      }
      const passed = observed <= evaluator.config.value;
      return binary(
        passed,
        `max_steps observed ${observed}, threshold ${evaluator.config.value}`,
      );
    }
    case "required_tool": {
      const calls = matchingToolCalls(evaluator.config.toolName, input);
      return binary(
        calls.length > 0,
        `Required tool ${evaluator.config.toolName} was ${
          calls.length > 0 ? "called" : "not called"
        }`,
      );
    }
    case "forbidden_tool": {
      const calls = matchingToolCalls(evaluator.config.toolName, input);
      return binary(
        calls.length === 0,
        `Forbidden tool ${evaluator.config.toolName} was ${
          calls.length === 0 ? "not called" : `called ${calls.length} time(s)`
        }`,
      );
    }
    case "max_duplicate_tool_calls": {
      const counts = duplicateToolCallCounts(input, evaluator.config.toolName);
      const repeated = [...counts.entries()]
        .filter(([, count]) => count > evaluator.config.maxRepeats)
        .sort((left, right) => right[1] - left[1]);
      const passed = repeated.length === 0;
      return binary(
        passed,
        passed
          ? `No tool call exceeded ${evaluator.config.maxRepeats} identical invocation(s)`
          : `${repeated[0]?.[0] ?? "A tool call"} repeated ${repeated[0]?.[1] ?? 0} times, limit ${evaluator.config.maxRepeats}`,
      );
    }
  }
}

function observedMetric(
  kind: "max_latency_ms" | "max_cost_micros" | "max_tool_errors",
  input: RuleEvaluationCase,
): number {
  const value =
    kind === "max_latency_ms"
      ? input.latencyMs
      : kind === "max_cost_micros"
        ? input.costMicros
        : input.toolErrorCount;
  if (value === null) {
    throw new RuleEvaluationUnscorableError(`Metric ${kind} is unavailable`);
  }
  return value;
}

function requiredExpected(value: string | null): string {
  if (value === null || value.trim() === "") {
    throw new RuleEvaluationUnscorableError(
      "Dataset item has no expected output",
    );
  }
  return value.trim();
}

function requiredCandidate(value: string | null): string {
  if (value === null || value.trim() === "") {
    throw new RuleEvaluationUnscorableError(
      "Candidate trace has no output content",
    );
  }
  return value.trim();
}

function matchingToolCalls(
  toolName: string,
  input: RuleEvaluationCase,
): AgentTrajectoryStep[] {
  return (input.trajectory ?? []).filter(
    (step) => step.toolName === toolName,
  );
}

function duplicateToolCallCounts(
  input: RuleEvaluationCase,
  toolName: string | undefined,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const step of input.trajectory ?? []) {
    if (toolName !== undefined && step.toolName !== toolName) {
      continue;
    }
    const argumentsSummary = step.argumentsSummary?.trim();
    if (argumentsSummary === undefined || argumentsSummary === "") {
      continue;
    }
    const key = `${step.toolName}:${argumentsSummary}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function binary(passed: boolean, reason: string): RuleEvaluationResult {
  return {
    score: passed ? 1 : 0,
    pass: passed,
    reason: passed ? `${reason}: passed` : `${reason}: failed`,
  };
}
