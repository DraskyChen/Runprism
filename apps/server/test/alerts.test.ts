import type { AlertRule } from "@runprism/contracts";
import { decryptAlertConfig } from "@runprism/alerts";
import { describe, expect, it, vi } from "vitest";

import type { HumanPrincipal } from "../src/application/auth.js";
import {
  AlertPermissionError,
  AlertValidationError,
  createAlertService,
  type AlertRepository,
} from "../src/application/alerts.js";

const admin: HumanPrincipal = {
  subject: "admin-1",
  displayName: "Admin",
  email: null,
  role: "admin",
};
const reviewer: HumanPrincipal = { ...admin, subject: "reviewer-1", role: "reviewer" };
const projectId = "00000000-0000-4000-8000-000000000001";

describe("alert service", () => {
  it("creates a project-scoped failure-rate rule", async () => {
    const createRule = vi.fn(
      async (
        _projectId: string,
        _principal: HumanPrincipal,
        input,
      ): Promise<AlertRule> => ({
        ruleId: "00000000-0000-4000-8000-000000000002",
        projectId,
        ...input,
        createdBy: "Admin",
        createdAt: "2026-12-10T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:00.000Z",
        lastEvaluatedAt: null,
        lastEvaluationError: null,
      }),
    );
    const service = createAlertService(
      repository({ createRule }),
      { encryptionKey: "test-alert-encryption-key-with-enough-length" },
    );

    const rule = await service.createRule(admin, projectId, {
      name: " Failure spike ",
      metric: "failure_rate",
      comparison: "gt",
      threshold: 0.2,
      windowMinutes: 60,
      appName: " support-agent ",
      environment: "prod",
      taskType: " refund ",
    });

    expect(rule).toMatchObject({
      name: "Failure spike",
      appName: "support-agent",
      taskType: "refund",
      enabled: true,
    });
    expect(createRule).toHaveBeenCalledWith(
      projectId,
      admin,
      expect.objectContaining({ threshold: 0.2, windowMinutes: 60 }),
      expect.any(Date),
    );
  });

  it("encrypts the webhook URL and signing secret at rest", async () => {
    const encryptionKey = "test-alert-encryption-key-with-enough-length";
    const setNotificationConfig = vi.fn(
      async (
        _projectId: string,
        _principal: HumanPrincipal,
        encryptedConfig: string,
        webhookDomain: string,
        enabled: boolean,
      ) => ({
        configured: true,
        enabled,
        webhookDomain,
        lastDeliveryAt: null,
        lastError: null,
        lastErrorAt: null,
        encryptedConfig,
      }),
    );
    const service = createAlertService(
      repository({ setNotificationConfig }),
      { encryptionKey },
    );

    const result = await service.updateNotificationConfig(admin, projectId, {
      webhookUrl: "https://open.feishu.cn/open-apis/bot/v2/hook/secret",
      signingSecret: "signing-secret",
    });

    expect(result).toMatchObject({
      configured: true,
      enabled: true,
      webhookDomain: "open.feishu.cn",
    });
    const encrypted = setNotificationConfig.mock.calls[0]?.[2];
    expect(encrypted).not.toContain("signing-secret");
    expect(decryptAlertConfig(encrypted ?? "", encryptionKey)).toEqual({
      webhookUrl: "https://open.feishu.cn/open-apis/bot/v2/hook/secret",
      signingSecret: "signing-secret",
    });
  });

  it("requires an administrator and validates alert windows", async () => {
    const service = createAlertService(repository(), {
      encryptionKey: "test-alert-encryption-key-with-enough-length",
    });

    await expect(
      service.createRule(reviewer, projectId, {
        name: "Failure spike",
        metric: "failure_rate",
        comparison: "gt",
        threshold: 0.2,
        windowMinutes: 60,
      }),
    ).rejects.toBeInstanceOf(AlertPermissionError);
    await expect(
      service.createRule(admin, projectId, {
        name: "Failure spike",
        metric: "failure_rate",
        comparison: "gt",
        threshold: 0.2,
        windowMinutes: 1,
      }),
    ).rejects.toBeInstanceOf(AlertValidationError);
    await expect(
      service.updateNotificationConfig(admin, projectId, {
        webhookUrl: "http://insecure.example.com/hook",
        signingSecret: "secret",
      }),
    ).rejects.toBeInstanceOf(AlertValidationError);
  });
});

function repository(
  overrides: Partial<AlertRepository> = {},
): AlertRepository {
  return {
    projectExists: async () => true,
    listRules: async () => [],
    getRule: async () => null,
    createRule: async () => null,
    updateRule: async () => null,
    deleteRule: async () => false,
    getNotificationConfig: async () => ({
      configured: false,
      enabled: false,
      webhookDomain: null,
      lastDeliveryAt: null,
      lastError: null,
      lastErrorAt: null,
    }),
    setNotificationConfig: async () => {
      throw new Error("not configured");
    },
    listRecentEvents: async () => [],
    ...overrides,
  };
}
