import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from "node:crypto";

export type AlertMetric =
  | "failure_rate"
  | "p95_latency_ms"
  | "cost_micros_per_hour"
  | "online_eval_pass_rate";

export type AlertComparison = "gt" | "gte" | "lt" | "lte";

export type AlertTransition = "none" | "firing" | "resolved" | "unknown";

export interface ThresholdEvaluation {
  triggered: boolean;
  transition: AlertTransition;
}

export interface FeishuAlertCardInput {
  status: "firing" | "resolved";
  ruleName: string;
  projectName: string;
  environment: string | null;
  metric: AlertMetric;
  observedValue: number;
  threshold: number;
  comparison: AlertComparison;
  windowStart: Date;
  windowEnd: Date;
  sampleTraceUrls: string[];
  dashboardUrl: string;
}

const METRIC_LABELS: Record<AlertMetric, string> = {
  failure_rate: "Failure rate",
  p95_latency_ms: "P95 latency",
  cost_micros_per_hour: "Cost per hour",
  online_eval_pass_rate: "Online evaluation pass rate",
};

export function evaluateAlertThreshold(
  value: number | null,
  threshold: number,
  comparison: AlertComparison,
  currentlyFiring: boolean,
): ThresholdEvaluation {
  if (value === null || !Number.isFinite(value)) {
    return { triggered: false, transition: "unknown" };
  }
  const triggered =
    comparison === "gt"
      ? value > threshold
      : comparison === "gte"
        ? value >= threshold
        : comparison === "lt"
          ? value < threshold
          : value <= threshold;
  const transition =
    triggered && !currentlyFiring
      ? "firing"
      : !triggered && currentlyFiring
        ? "resolved"
        : "none";
  return { triggered, transition };
}

export function encryptAlertConfig(
  value: Record<string, string>,
  key: string,
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(key), iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    "v1",
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(":");
}

export function decryptAlertConfig(
  encrypted: string,
  key: string,
): Record<string, string> {
  const [version, ivValue, tagValue, ciphertextValue] = encrypted.split(":");
  if (
    version !== "v1" ||
    ivValue === undefined ||
    tagValue === undefined ||
    ciphertextValue === undefined
  ) {
    throw new Error("Unsupported encrypted alert configuration");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(key),
    Buffer.from(ivValue, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tagValue, "base64url"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(ciphertextValue, "base64url")),
    decipher.final(),
  ]);
  const parsed = JSON.parse(plaintext.toString("utf8")) as unknown;
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    Array.isArray(parsed) ||
    Object.values(parsed).some((item) => typeof item !== "string")
  ) {
    throw new Error("Invalid alert configuration payload");
  }
  return parsed as Record<string, string>;
}

export function signFeishuWebhook(
  signingSecret: string,
  timestampSeconds: number,
): string {
  const stringToSign = `${timestampSeconds}\n${signingSecret}`;
  return createHmac("sha256", stringToSign)
    .update("")
    .digest("base64");
}

export function buildFeishuAlertCard(
  input: FeishuAlertCardInput,
): Record<string, unknown> {
  const color = input.status === "firing" ? "red" : "green";
  const title =
    input.status === "firing"
      ? `Runprism alert: ${input.ruleName}`
      : `Runprism recovered: ${input.ruleName}`;
  const traceButtons = input.sampleTraceUrls.slice(0, 3).map((url, index) => ({
    tag: "button",
    text: {
      tag: "plain_text",
      content: `Trace ${index + 1}`,
    },
    type: "default",
    url,
  }));
  return {
    config: { wide_screen_mode: true },
    header: {
      template: color,
      title: { tag: "plain_text", content: title },
    },
    elements: [
      {
        tag: "div",
        fields: [
          {
            is_short: true,
            text: {
              tag: "lark_md",
              content: `**Project**\n${escapeFeishu(input.projectName)}`,
            },
          },
          {
            is_short: true,
            text: {
              tag: "lark_md",
              content: `**Environment**\n${escapeFeishu(input.environment ?? "all")}`,
            },
          },
          {
            is_short: true,
            text: {
              tag: "lark_md",
              content: `**Metric**\n${METRIC_LABELS[input.metric]}`,
            },
          },
          {
            is_short: true,
            text: {
              tag: "lark_md",
              content: `**Observed / threshold**\n${formatMetric(input.metric, input.observedValue)} / ${formatMetric(input.metric, input.threshold)}`,
            },
          },
        ],
      },
      {
        tag: "div",
        text: {
          tag: "lark_md",
          content: `**Window**\n${input.windowStart.toISOString()} → ${input.windowEnd.toISOString()}\n**Condition**\n${comparisonLabel(input.comparison)} ${formatMetric(input.metric, input.threshold)}`,
        },
      },
      {
        tag: "action",
        actions: [
          ...traceButtons,
          {
            tag: "button",
            text: { tag: "plain_text", content: "Open Dashboard" },
            type: "primary",
            url: input.dashboardUrl,
          },
        ],
      },
    ],
  };
}

function encryptionKey(key: string): Buffer {
  if (key.trim() === "") {
    throw new Error("Alert encryption key must be non-empty");
  }
  return createHash("sha256").update(key, "utf8").digest();
}

function comparisonLabel(comparison: AlertComparison): string {
  return comparison === "gt"
    ? ">"
    : comparison === "gte"
      ? "≥"
      : comparison === "lt"
        ? "<"
        : "≤";
}

function formatMetric(metric: AlertMetric, value: number): string {
  if (metric === "failure_rate" || metric === "online_eval_pass_rate") {
    return `${(value * 100).toFixed(1)}%`;
  }
  if (metric === "p95_latency_ms") {
    return `${Math.round(value).toLocaleString("en-US")} ms`;
  }
  return `$${(value / 1_000_000).toFixed(4)}/h`;
}

function escapeFeishu(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
}
