import { describe, expect, it, vi } from "vitest";

import {
  createOnlineEvaluationWorker,
  type OnlineEvaluationStore,
} from "../src/application/online-evaluation.js";

describe("online evaluation worker", () => {
  it("scores a sealed trace with a code evaluator", async () => {
    const saveResult = vi.fn().mockResolvedValue(undefined);
    const worker = createOnlineEvaluationWorker(
      store({
        claimNext: vi.fn().mockResolvedValue({
          executionId: "execution-1",
          automationId: "automation-1",
          evaluatorVersionId: "version-1",
          scoreConfigId: "score-1",
          passThreshold: 0.5,
          traceId: "trace-1",
          trigger: "online",
          evaluator: {
            name: "valid-json",
            version: 1,
            kind: "json_valid",
            config: {},
          },
        }),
        readText: vi.fn().mockResolvedValue('{"ok":true}'),
        saveResult,
      }),
    );

    await expect(worker.processNextJob()).resolves.toBe(true);

    expect(saveResult).toHaveBeenCalledWith(
      expect.objectContaining({ executionId: "execution-1" }),
      expect.objectContaining({
        status: "completed",
        score: 1,
        passed: true,
      }),
    );
  });

  it("marks a trace without root content as unscorable", async () => {
    const saveResult = vi.fn().mockResolvedValue(undefined);
    const worker = createOnlineEvaluationWorker(
      store({
        claimNext: vi.fn().mockResolvedValue({
          executionId: "execution-1",
          automationId: "automation-1",
          evaluatorVersionId: "version-1",
          scoreConfigId: "score-1",
          passThreshold: 0.5,
          traceId: "trace-1",
          trigger: "backfill",
          evaluator: {
            name: "valid-json",
            version: 1,
            kind: "json_valid",
            config: {},
          },
        }),
        loadTarget: vi.fn().mockResolvedValue(null),
        saveResult,
      }),
    );

    await worker.processNextJob();

    expect(saveResult).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        status: "unscorable",
        score: null,
      }),
    );
  });
});

function store(overrides: Partial<OnlineEvaluationStore> = {}): OnlineEvaluationStore {
  return {
    enqueueRecent: vi.fn().mockResolvedValue(0),
    claimNext: vi.fn().mockResolvedValue(null),
    loadTarget: vi.fn().mockResolvedValue({
      inputContentRef: "input-1",
      candidateOutputContentRef: "output-1",
      latencyMs: 100,
      costMicros: 20,
      toolErrorCount: 0,
      stepCount: 1,
      trajectory: [],
    }),
    readText: vi.fn().mockResolvedValue("candidate"),
    saveResult: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}
