import { describe, expect, it } from "vitest";

import { loadWorkerConfig } from "../src/config.js";

describe("worker Judge configuration", () => {
  it("keeps external Judge disabled by default", () => {
    const config = loadWorkerConfig({});
    expect(config.evaluationJudgeEnabled).toBe(false);
    expect(config.judge.apiKey).toBeNull();
  });

  it("requires an API key when external Judge is enabled", () => {
    expect(() =>
      loadWorkerConfig({ EVALUATION_JUDGE_ENABLED: "true" }),
    ).toThrow(/JUDGE_API_KEY/);

    const config = loadWorkerConfig({
      EVALUATION_JUDGE_ENABLED: "true",
      JUDGE_API_KEY: "test-key",
      JUDGE_MODEL: "deepseek-flash",
    });
    expect(config.evaluationJudgeEnabled).toBe(true);
    expect(config.judge.apiKey).toBe("test-key");
    expect(config.judge.model).toBe("deepseek-flash");
  });

  it("accepts legacy DeepSeek variables as a one-version fallback", () => {
    const config = loadWorkerConfig({
      EVALUATION_JUDGE_ENABLED: "true",
      DEEPSEEK_API_KEY: "legacy-key",
      DEEPSEEK_BASE_URL: "https://legacy.example/v1",
      DEEPSEEK_MODEL: "legacy-model",
    });

    expect(config.judge.apiKey).toBe("legacy-key");
    expect(config.judge.baseUrl).toBe("https://legacy.example/v1");
    expect(config.judge.model).toBe("legacy-model");
  });
});
