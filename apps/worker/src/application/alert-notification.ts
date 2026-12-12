import {
  buildFeishuAlertCard,
  decryptAlertConfig,
  signFeishuWebhook,
  type AlertComparison,
  type AlertMetric,
} from "@runprism/alerts";

export interface AlertNotificationWork {
  eventId: string;
  ruleName: string;
  projectId: string;
  projectName: string;
  state: "firing" | "resolved";
  metric: AlertMetric;
  comparison: AlertComparison;
  threshold: number;
  observedValue: number;
  windowStart: Date;
  windowEnd: Date;
  environment: string | null;
  sampleTraceIds: string[];
  attemptCount: number;
  encryptedNotificationConfig: string | null;
  notificationEnabled: boolean | null;
}

export interface AlertNotificationStore {
  claimNextNotification(now: Date): Promise<AlertNotificationWork | null>;
  completeNotification(
    eventId: string,
    projectId: string,
    now: Date,
  ): Promise<void>;
  failNotification(
    eventId: string,
    projectId: string,
    now: Date,
    error: Error,
    finalAttempt: boolean,
  ): Promise<void>;
}

export interface FeishuMessageSender {
  send(
    webhookUrl: string,
    signingSecret: string,
    card: Record<string, unknown>,
    now: Date,
  ): Promise<void>;
}

export interface AlertNotificationWorker {
  processNextNotification(now?: Date): Promise<boolean>;
}

export function createAlertNotificationWorker(
  store: AlertNotificationStore,
  sender: FeishuMessageSender,
  options: {
    encryptionKey: string;
    publicBaseUrl: string;
    maxAttempts?: number;
    now?: () => Date;
  },
): AlertNotificationWorker {
  const now = options.now ?? (() => new Date());
  const maxAttempts = options.maxAttempts ?? 5;
  return {
    async processNextNotification(processedAt = now()) {
      const work = await store.claimNextNotification(processedAt);
      if (work === null) {
        return false;
      }
      try {
        if (
          work.encryptedNotificationConfig === null ||
          work.notificationEnabled !== true
        ) {
          throw new Error("Feishu notification is not configured for this project");
        }
        const config = decryptAlertConfig(
          work.encryptedNotificationConfig,
          options.encryptionKey,
        );
        const webhookUrl = requiredConfig(config, "webhookUrl");
        const signingSecret = requiredConfig(config, "signingSecret");
        const baseUrl = options.publicBaseUrl.replace(/\/+$/, "");
        const card = buildFeishuAlertCard({
          status: work.state,
          ruleName: work.ruleName,
          projectName: work.projectName,
          environment: work.environment,
          metric: work.metric,
          observedValue: work.observedValue,
          threshold: work.threshold,
          comparison: work.comparison,
          windowStart: work.windowStart,
          windowEnd: work.windowEnd,
          sampleTraceUrls: work.sampleTraceIds.map(
            (traceId) =>
              `${baseUrl}/console?view=traces&projectId=${encodeURIComponent(work.projectId)}&traceId=${encodeURIComponent(traceId)}`,
          ),
          dashboardUrl: `${baseUrl}/console?view=dashboards&projectId=${encodeURIComponent(work.projectId)}`,
        });
        await sender.send(webhookUrl, signingSecret, card, processedAt);
        await store.completeNotification(work.eventId, work.projectId, processedAt);
      } catch (error) {
        const normalized = normalizeError(error);
        await store.failNotification(
          work.eventId,
          work.projectId,
          processedAt,
          normalized,
          work.attemptCount + 1 >= maxAttempts,
        );
      }
      return true;
    },
  };
}

export function createFeishuSender(
  fetcher: typeof fetch = fetch,
): FeishuMessageSender {
  return {
    async send(webhookUrl, signingSecret, card, now) {
      const timestamp = Math.floor(now.getTime() / 1000);
      const response = await fetcher(webhookUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          timestamp: String(timestamp),
          sign: signFeishuWebhook(signingSecret, timestamp),
          msg_type: "interactive",
          card,
        }),
      });
      const body = await response.text();
      if (!response.ok) {
        throw new Error(
          `Feishu webhook returned ${response.status}: ${body.slice(0, 200)}`,
        );
      }
      let result: { code?: number; msg?: string; StatusCode?: number } = {};
      try {
        result = JSON.parse(body) as typeof result;
      } catch {
        throw new Error("Feishu webhook returned invalid JSON");
      }
      const code = result.code ?? result.StatusCode ?? 0;
      if (code !== 0) {
        throw new Error(
          `Feishu webhook rejected the message (${code}): ${result.msg ?? "unknown error"}`,
        );
      }
    },
  };
}

function requiredConfig(
  config: Record<string, string>,
  name: string,
): string {
  const value = config[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`Encrypted alert configuration is missing ${name}`);
  }
  return value;
}

function normalizeError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
