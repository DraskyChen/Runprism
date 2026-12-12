import { encryptAlertConfig } from "@runprism/alerts";
import { describe, expect, it, vi } from "vitest";

import {
  createAlertEvaluationWorker,
  type AlertEvaluationStore,
  type AlertEvaluationTransaction,
  type WorkerAlertRule,
} from "../src/application/alert-evaluation.js";
import {
  createAlertNotificationWorker,
  createFeishuSender,
  type AlertNotificationStore,
} from "../src/application/alert-notification.js";

const now = new Date("2026-12-10T12:00:00.000Z");
const rule: WorkerAlertRule = {
  ruleId: "00000000-0000-4000-8000-000000000001",
  projectId: "00000000-0000-4000-8000-000000000002",
  projectName: "Support",
  name: "Failure spike",
  metric: "failure_rate",
  comparison: "gt",
  threshold: 0.2,
  windowMinutes: 60,
  appName: "support-agent",
  environment: "prod",
  taskType: "refund",
  encryptedNotificationConfig: "encrypted",
};

describe("alert workers", () => {
  it("creates one firing event and resolves it after recovery", async () => {
    let value = 0.3;
    let firing = false;
    const createFiringEvent = vi.fn(async () => {
      firing = true;
    });
    const resolveEvent = vi.fn(async () => {
      firing = false;
    });
    const completeRule = vi.fn().mockResolvedValue(undefined);
    const transaction: AlertEvaluationTransaction = {
      claimNextRule: vi.fn().mockResolvedValue(rule),
      evaluateRule: vi.fn(async () => ({
        value,
        sampleTraceIds: ["trace-1"],
        windowStart: new Date("2026-12-10T11:00:00.000Z"),
        windowEnd: now,
      })),
      hasFiringEvent: vi.fn(async () => firing),
      createFiringEvent,
      resolveEvent,
      completeRule,
    };
    const store: AlertEvaluationStore = {
      transaction: async (work) => work(transaction),
      markRuleFailed: vi.fn(),
    };
    const worker = createAlertEvaluationWorker(store, {
      intervalMs: 60_000,
      now: () => now,
    });

    await worker.processNextRule();
    await worker.processNextRule();
    value = 0.1;
    await worker.processNextRule();

    expect(createFiringEvent).toHaveBeenCalledTimes(1);
    expect(resolveEvent).toHaveBeenCalledTimes(1);
    expect(completeRule).toHaveBeenCalledTimes(3);
  });

  it("delivers encrypted Feishu configuration and deduplicates by event row", async () => {
    const encryptionKey = "test-alert-encryption-key-with-enough-length";
    const completeNotification = vi.fn().mockResolvedValue(undefined);
    const claimNextNotification = vi.fn().mockResolvedValue({
      eventId: "event-1",
      ruleName: "Failure spike",
      projectId: "project-1",
      projectName: "Support",
      state: "firing",
      metric: "failure_rate",
      comparison: "gt",
      threshold: 0.2,
      observedValue: 0.3,
      windowStart: new Date("2026-12-10T11:00:00.000Z"),
      windowEnd: now,
      environment: "prod",
      sampleTraceIds: ["trace-1"],
      attemptCount: 0,
      encryptedNotificationConfig: encryptAlertConfig(
        {
          webhookUrl: "https://open.feishu.cn/open-apis/bot/v2/hook/test",
          signingSecret: "signing-secret",
        },
        encryptionKey,
      ),
      notificationEnabled: true,
    });
    const failNotification = vi.fn();
    const store: AlertNotificationStore = {
      claimNextNotification,
      completeNotification,
      failNotification,
    };
    const send = vi.fn().mockResolvedValue(undefined);
    const worker = createAlertNotificationWorker(
      store,
      { send },
      {
        encryptionKey,
        publicBaseUrl: "https://runprism.test",
        now: () => now,
      },
    );

    expect(await worker.processNextNotification()).toBe(true);
    expect(send).toHaveBeenCalledWith(
      "https://open.feishu.cn/open-apis/bot/v2/hook/test",
      "signing-secret",
      expect.objectContaining({ header: expect.any(Object) }),
      now,
    );
    expect(completeNotification).toHaveBeenCalledWith(
      "event-1",
      "project-1",
      now,
    );
    expect(failNotification).not.toHaveBeenCalled();
  });

  it("records delivery failures for the operations page", async () => {
    const store: AlertNotificationStore = {
      claimNextNotification: vi.fn().mockResolvedValue({
        eventId: "event-1",
        ruleName: "Failure spike",
        projectId: "project-1",
        projectName: "Support",
        state: "firing",
        metric: "failure_rate",
        comparison: "gt",
        threshold: 0.2,
        observedValue: 0.3,
        windowStart: new Date("2026-12-10T11:00:00.000Z"),
        windowEnd: now,
        environment: "prod",
        sampleTraceIds: [],
        attemptCount: 4,
        encryptedNotificationConfig: null,
        notificationEnabled: false,
      }),
      completeNotification: vi.fn(),
      failNotification: vi.fn().mockResolvedValue(undefined),
    };
    const worker = createAlertNotificationWorker(
      store,
      { send: vi.fn() },
      {
        encryptionKey: "test-alert-encryption-key-with-enough-length",
        publicBaseUrl: "https://runprism.test",
        maxAttempts: 5,
        now: () => now,
      },
    );

    await worker.processNextNotification();

    expect(store.failNotification).toHaveBeenCalledWith(
      "event-1",
      "project-1",
      now,
      expect.objectContaining({
        message: expect.stringContaining("not configured"),
      }),
      true,
    );
  });

  it("treats Feishu non-zero response codes as delivery failures", async () => {
    const fetcher = vi.fn().mockResolvedValue(
      Response.json({ code: 19021, msg: "sign match fail" }),
    );
    const sender = createFeishuSender(fetcher);

    await expect(
      sender.send(
        "https://open.feishu.cn/open-apis/bot/v2/hook/test",
        "wrong-secret",
        { header: {} },
        now,
      ),
    ).rejects.toThrow("sign match fail");
  });
});
