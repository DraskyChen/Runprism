import { describe, expect, it, vi } from "vitest";
import { parseHistoricalLlmInput } from "@runprism/contracts";

import {
  createReplayService,
  ReplayBudgetExceededError,
  ReplayExecutionError,
  ReplayPermissionError,
  ReplayTargetDisabledError,
  ReplayValidationError,
  type ReplayModelExecutor,
  type ReplayRepository,
  type StoredReplayTarget,
} from "../src/application/replay.js";
import type { HumanPrincipal } from "../src/application/auth.js";

const TEST_ENCRYPTION_KEY = "runprism-replay-test-encryption-key-32bytes";

const ADMIN: HumanPrincipal = {
  subject: "admin-1",
  displayName: "Admin User",
  email: "admin@example.com",
  role: "admin",
};

const REVIEWER: HumanPrincipal = {
  subject: "reviewer-1",
  displayName: "Reviewer User",
  email: "reviewer@example.com",
  role: "reviewer",
};

const VIEWER: HumanPrincipal = {
  subject: "viewer-1",
  displayName: "Viewer User",
  email: "viewer@example.com",
  role: "viewer",
};

function createMemoryReplayRepo() {
  const targets = new Map<string, StoredReplayTarget>();
  const runs: Array<{
    id: string;
    projectId: string;
    targetId: string;
    status: "completed" | "failed";
    costMicros: number | null;
    trafficTag: string;
  }> = [];
  const validTraces = new Set<string>(["default:trace-1"]);
  let seq = 1;

  const repo: ReplayRepository = {
    async listTargets(projectId) {
      return [...targets.values()]
        .filter((t) => t.projectId === projectId)
        .map(({ encryptedApiKey: _secret, ...summary }) => summary);
    },
    async getTarget(projectId, targetId) {
      const target = targets.get(targetId);
      if (target === undefined || target.projectId !== projectId) {
        return null;
      }
      const todayRuns = runs.filter(
        (r) => r.projectId === projectId && r.targetId === targetId,
      );
      return {
        ...target,
        todayRequestCount: todayRuns.length,
        todayCostMicros: todayRuns.reduce(
          (sum, r) => sum + (r.costMicros ?? 0),
          0,
        ),
      };
    },
    async createTarget(projectId, principal, input) {
      const id = `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`;
      const now = new Date().toISOString();
      const stored: StoredReplayTarget = {
        id,
        projectId,
        name: input.name,
        provider: input.provider,
        baseUrl: input.baseUrl,
        encryptedApiKey: input.encryptedApiKey,
        hasApiKey: input.encryptedApiKey !== null,
        apiKeyPreview: input.apiKeyPreview,
        allowedModels: input.allowedModels,
        defaultModel: input.defaultModel,
        dailyRequestLimit: input.dailyRequestLimit,
        dailyBudgetMicros: input.dailyBudgetMicros,
        todayRequestCount: 0,
        todayCostMicros: 0,
        trafficTag: input.trafficTag,
        enabled: input.enabled,
        createdByName: principal.displayName,
        createdAt: now,
        updatedAt: now,
      };
      targets.set(id, stored);
      const { encryptedApiKey: _secret, ...summary } = stored;
      return summary;
    },
    async updateTarget(projectId, targetId, input) {
      const existing = targets.get(targetId);
      if (existing === undefined || existing.projectId !== projectId) {
        return null;
      }
      const next: StoredReplayTarget = {
        ...existing,
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.dailyRequestLimit !== undefined
          ? { dailyRequestLimit: input.dailyRequestLimit }
          : {}),
        ...(input.dailyBudgetMicros !== undefined
          ? { dailyBudgetMicros: input.dailyBudgetMicros }
          : {}),
        updatedAt: new Date().toISOString(),
      };
      targets.set(targetId, next);
      const { encryptedApiKey: _secret, ...summary } = next;
      return summary;
    },
    async deleteTarget(projectId, targetId) {
      const existing = targets.get(targetId);
      if (existing === undefined || existing.projectId !== projectId) {
        return false;
      }
      return targets.delete(targetId);
    },
    async recordRun(projectId, input) {
      const id = `10000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`;
      runs.push({
        id,
        projectId,
        targetId: input.targetId,
        status: input.status,
        costMicros: input.costMicros,
        trafficTag: input.trafficTag,
      });
      return {
        id,
        projectId,
        targetId: input.targetId,
        targetName: input.targetName,
        sourceTraceId: input.sourceTraceId,
        sourceSpanId: input.sourceSpanId,
        actorSubject: input.actorSubject,
        actorName: input.actorName,
        trafficTag: input.trafficTag,
        provider: input.provider,
        baseUrl: input.baseUrl,
        model: input.model,
        requestSummary: input.requestSummary,
        status: input.status,
        errorMessage: input.errorMessage,
        latencyMs: input.latencyMs,
        inputTokens: input.inputTokens,
        outputTokens: input.outputTokens,
        cachedInputTokens: input.cachedInputTokens,
        costMicros: input.costMicros,
        currency: input.currency,
        finishReason: input.finishReason,
        createdAt: new Date().toISOString(),
      };
    },
    async listRecentRuns() {
      return [];
    },
    async traceExistsInProject(projectId, traceId) {
      return validTraces.has(`${projectId}:${traceId}`);
    },
    async findModelPrice(provider, model) {
      if (provider === "deepseek" && model.startsWith("deepseek")) {
        return {
          currency: "USD",
          inputMicrosPerMillionTokens: 280_000n,
          outputMicrosPerMillionTokens: 420_000n,
          cachedInputMicrosPerMillionTokens: 28_000n,
        };
      }
      return null;
    },
  };

  return { repo, targets, runs };
}

describe("parseHistoricalLlmInput", () => {
  it("parses structured OpenAI payload and strips tool definitions & tool messages", () => {
    const parsed = parseHistoricalLlmInput(
      JSON.stringify({
        temperature: 0.3,
        max_tokens: 512,
        tools: [{ type: "function", function: { name: "delete_order" } }],
        messages: [
          { role: "system", content: "You are a support assistant." },
          { role: "user", content: "Check order #123" },
          {
            role: "assistant",
            content: "Let me check.",
            tool_calls: [{ id: "tc-1", type: "function" }],
          },
          { role: "tool", content: '{"status":"shipped"}' },
        ],
      }),
    );

    expect(parsed.parsedFromStructured).toBe(true);
    expect(parsed.missingInput).toBe(false);
    expect(parsed.strippedTools).toBe(true);
    expect(parsed.systemPrompt).toBe("You are a support assistant.");
    expect(parsed.messages).toEqual([
      { role: "user", content: "Check order #123" },
      { role: "assistant", content: "Let me check." },
    ]);
    expect(parsed.temperature).toBe(0.3);
    expect(parsed.maxTokens).toBe(512);
  });

  it("marks expired or permission-restricted content as missingInput", () => {
    const parsed = parseHistoricalLlmInput(
      "Content expired under the configured retention policy.",
    );
    expect(parsed.missingInput).toBe(true);
    expect(parsed.messages).toEqual([{ role: "user", content: "" }]);
  });
});

describe("ReplayService controlled single-turn execution", () => {
  it("enforces viewer permission, disabled targets, allowed models, tool stripping, and budget limits", async () => {
    const { repo, runs } = createMemoryReplayRepo();
    const completeMock = vi.fn<ReplayModelExecutor["complete"]>().mockResolvedValue({
      outputText: "Refund policy applies within 14 days.",
      modelUsed: "deepseek-chat",
      finishReason: "stop",
      inputTokens: 1000,
      outputTokens: 500,
      cachedInputTokens: 200,
    });
    const service = createReplayService(repo, { complete: completeMock }, {
      encryptionKey: TEST_ENCRYPTION_KEY,
    });

    const target = await service.createTarget(
      ADMIN,
      {
        name: "DeepSeek Debug",
        provider: "deepseek",
        baseUrl: "https://api.deepseek.com/",
        apiKey: "sk-secret-1234567890",
        allowedModels: ["deepseek-chat", "deepseek-reasoner"],
        defaultModel: "deepseek-chat",
        dailyRequestLimit: 1,
        dailyBudgetMicros: 5000,
        trafficTag: "runprism_replay_pilot",
      },
      "default",
    );

    expect(target.hasApiKey).toBe(true);
    expect(target.apiKeyPreview).toBe("sk-…7890");
    expect(target.baseUrl).toBe("https://api.deepseek.com");

    // 1. Viewer cannot execute replay
    await expect(
      service.execute(
        VIEWER,
        {
          targetId: target.id,
          model: "deepseek-chat",
          messages: [{ role: "user", content: "Hello" }],
        },
        "default",
      ),
    ).rejects.toBeInstanceOf(ReplayPermissionError);
    expect(completeMock).not.toHaveBeenCalled();

    // 2. Disallowed model is blocked
    await expect(
      service.execute(
        REVIEWER,
        {
          targetId: target.id,
          model: "gpt-4o",
          messages: [{ role: "user", content: "Hello" }],
        },
        "default",
      ),
    ).rejects.toBeInstanceOf(ReplayValidationError);

    // 3. Tool role message is blocked (single-turn, no real tools)
    await expect(
      service.execute(
        REVIEWER,
        {
          targetId: target.id,
          model: "deepseek-chat",
          messages: [
            { role: "tool" as unknown as "user", content: "tool output" },
          ],
        },
        "default",
      ),
    ).rejects.toBeInstanceOf(ReplayValidationError);

    // 4. Reviewer executes valid single-turn replay
    const result = await service.execute(
      REVIEWER,
      {
        targetId: target.id,
        model: "deepseek-chat",
        messages: [
          { role: "system", content: "Be concise." },
          { role: "user", content: "What is the refund window?" },
        ],
        temperature: 0.2,
        maxTokens: 256,
        sourceTraceId: "trace-1",
        sourceSpanId: "span-llm-1",
      },
      "default",
    );

    expect(completeMock).toHaveBeenCalledTimes(1);
    expect(completeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKey: "sk-secret-1234567890",
        trafficTag: "runprism_replay_pilot",
        model: "deepseek-chat",
      }),
    );
    expect(result.outputText).toBe("Refund policy applies within 14 days.");
    expect(result.toolExecutionDisabled).toBe(true);
    expect(result.trafficTag).toBe("runprism_replay_pilot");
    // 800 * 280_000 / 1e6 = 224, 200 * 28_000 / 1e6 = 6, 500 * 420_000 / 1e6 = 210 => 440 micros
    expect(result.costMicros).toBe(440);
    expect(runs).toHaveLength(1);

    // 5. Daily request limit (1) blocks second call without hitting upstream
    await expect(
      service.execute(
        REVIEWER,
        {
          targetId: target.id,
          model: "deepseek-chat",
          messages: [{ role: "user", content: "Second try" }],
        },
        "default",
      ),
    ).rejects.toBeInstanceOf(ReplayBudgetExceededError);
    expect(completeMock).toHaveBeenCalledTimes(1);

    // 6. Disabled target rejects
    await service.updateTarget(
      target.id,
      { enabled: false, dailyRequestLimit: 10 },
      "default",
    );
    await expect(
      service.execute(
        REVIEWER,
        {
          targetId: target.id,
          model: "deepseek-chat",
          messages: [{ role: "user", content: "While disabled" }],
        },
        "default",
      ),
    ).rejects.toBeInstanceOf(ReplayTargetDisabledError);
  });

  it("records a failed audit run when upstream returns an error", async () => {
    const { repo, runs } = createMemoryReplayRepo();
    const service = createReplayService(
      repo,
      {
        complete: async () => {
          throw new Error("Model target returned HTTP 503");
        },
      },
      { encryptionKey: TEST_ENCRYPTION_KEY },
    );

    const target = await service.createTarget(
      ADMIN,
      {
        name: "Failing Target",
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
        defaultModel: "gpt-4o-mini",
      },
      "default",
    );

    await expect(
      service.execute(
        REVIEWER,
        {
          targetId: target.id,
          model: "gpt-4o-mini",
          messages: [{ role: "user", content: "Ping" }],
        },
        "default",
      ),
    ).rejects.toBeInstanceOf(ReplayExecutionError);

    expect(runs).toHaveLength(1);
    expect(runs[0]?.status).toBe("failed");
  });
});
