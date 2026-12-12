import { describe, expect, it } from "vitest";

import {
  buildFeishuAlertCard,
  decryptAlertConfig,
  encryptAlertConfig,
  evaluateAlertThreshold,
  signFeishuWebhook,
} from "../src/index.js";

describe("alert domain", () => {
  it("keeps hysteresis stable and emits firing and recovery transitions", () => {
    expect(evaluateAlertThreshold(0.3, 0.2, "gt", false)).toEqual({
      triggered: true,
      transition: "firing",
    });
    expect(evaluateAlertThreshold(0.3, 0.2, "gt", true)).toEqual({
      triggered: true,
      transition: "none",
    });
    expect(evaluateAlertThreshold(0.1, 0.2, "gt", true)).toEqual({
      triggered: false,
      transition: "resolved",
    });
    expect(evaluateAlertThreshold(null, 0.2, "gt", true)).toEqual({
      triggered: false,
      transition: "unknown",
    });
  });

  it("encrypts webhook configuration with authenticated encryption", () => {
    const encrypted = encryptAlertConfig(
      {
        webhookUrl: "https://open.feishu.cn/open-apis/bot/v2/hook/example",
        signingSecret: "secret-value",
      },
      "local-alert-encryption-key",
    );

    expect(decryptAlertConfig(encrypted, "local-alert-encryption-key")).toEqual({
      webhookUrl: "https://open.feishu.cn/open-apis/bot/v2/hook/example",
      signingSecret: "secret-value",
    });
    expect(() =>
      decryptAlertConfig(encrypted, "different-encryption-key"),
    ).toThrow();
  });

  it("builds a signed Feishu card with trace and dashboard actions", () => {
    const card = buildFeishuAlertCard({
      status: "firing",
      ruleName: "Failure spike",
      projectName: "Support",
      environment: "prod",
      metric: "failure_rate",
      observedValue: 0.3,
      threshold: 0.2,
      comparison: "gt",
      windowStart: new Date("2026-12-10T00:00:00.000Z"),
      windowEnd: new Date("2026-12-10T01:00:00.000Z"),
      sampleTraceUrls: ["https://runprism.test/console?traceId=trace-1"],
      dashboardUrl: "https://runprism.test/console",
    });

    expect(card).toMatchObject({
      header: {
        template: "red",
        title: { content: "Runprism alert: Failure spike" },
      },
    });
    expect(JSON.stringify(card)).toContain("Trace 1");
    expect(JSON.stringify(card)).toContain("Open Dashboard");
    expect(signFeishuWebhook("signing-secret", 1_700_000_000)).toBe(
      "HsyfQO1P0UCajraMQX1oZdxcKNMCR4IrjjzIVqAXhEw=",
    );
  });
});
