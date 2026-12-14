import { describe, expect, it } from "vitest";

import {
  buildJudgePrompt,
  parseJudgeDecision,
} from "../src/domain/llm-judge.js";

describe("LLM judge domain", () => {
  it("builds a data-delimited prompt and parses the fixed response schema", () => {
    const prompt = buildJudgePrompt(
      {
        name: "judge",
        version: 1,
        kind: "llm_judge",
        config: {
          model: "deepseek-flash",
          rubric: "Require a complete, grounded response.",
          allowExternalContent: true,
          includeTrajectory: true,
        },
      },
      {
        input: "Refund order 123",
        expectedOutput: "Refund completed",
        expectedBehavior: "Use the order tool before claiming success",
        candidateOutput: "Refund completed",
        trajectory: [
          {
            toolName: "get_order",
            toolType: "function",
            argumentsSummary: '{"orderId":"123"}',
            resultSummary: "found",
            status: "OK",
            errorType: null,
            durationMs: 42,
          },
        ],
      },
    );

    expect(prompt.system).toContain("Return exactly one JSON object");
    expect(prompt.system).toContain("execution trajectory");
    expect(prompt.user).toContain("## Rubric");
    expect(prompt.user).toContain("Refund order 123");
    expect(prompt.user).toContain("## Agent Tool Trajectory");
    expect(prompt.user).toContain("get_order");
    expect(parseJudgeDecision(
      '{"score":1,"pass":true,"reason":"Matches the reference","category":"correct"}',
    )).toEqual({
      score: 1,
      pass: true,
      reason: "Matches the reference",
      category: "correct",
    });
  });

  it("rejects inconsistent or unsafe judge payloads", () => {
    expect(() =>
      parseJudgeDecision(
        '{"score":0.2,"pass":true,"reason":"wrong","category":"incorrect"}',
      ),
    ).toThrow(/threshold/);
    expect(() =>
      parseJudgeDecision(
        '{"score":0.2,"pass":false,"reason":"wrong","category":"unknown"}',
      ),
    ).toThrow(/category/);
    expect(
      parseJudgeDecision(
        '{"score":0.8,"pass":true,"reason":"strong","category":"correct"}',
        0.8,
      ),
    ).toMatchObject({ score: 0.8, pass: true });
    expect(() =>
      parseJudgeDecision(
        '{"score":0.8,"pass":false,"reason":"wrong","category":"correct"}',
        0.8,
      ),
    ).toThrow(/0.8/);
  });
});
