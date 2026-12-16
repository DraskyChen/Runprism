import { redact } from "./attributes.js";
import { recordTelemetryHealth } from "./telemetry-health.js";
interface FeedbackConfig {
  endpoint: string;
  headers: Record<string, string>;
  flush: () => Promise<unknown>;
}
let active: FeedbackConfig | undefined;
const controllers = new Set<AbortController>();
export function configureFeedback(config?: FeedbackConfig): void {
  for (const controller of controllers) controller.abort();
  active = config;
}
export interface FeedbackOptions {
  traceId: string;
  eventId: string;
  spanId?: string;
  type: "thumbs_up" | "thumbs_down" | "retry" | "abandon" | "comment";
  actorRef?: string;
  comment?: string;
}
export async function reportFeedback(
  input: FeedbackOptions,
): Promise<{ sent: boolean; status?: number }> {
  const config = active;
  if (config === undefined) return { sent: false };
  const controller = new AbortController();
  controllers.add(controller);
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    await config.flush();
    const body = JSON.stringify({
      ...input,
      comment:
        input.comment === undefined
          ? undefined
          : redact(input.comment).slice(0, 2000),
    });
    for (
      let attempt = 0;
      attempt < 4 && active === config && !controller.signal.aborted;
      attempt++
    ) {
      let status: number | undefined;
      try {
        const response = await fetch(config.endpoint, {
          method: "POST",
          credentials: "omit",
          headers: { "content-type": "application/json", ...config.headers },
          body,
          signal: controller.signal,
        });
        status = response.status;
        if (response.ok) return { sent: true, status };
        if (![404, 408, 429].includes(status) && status < 500)
          return { sent: false, status };
      } catch {
        if (controller.signal.aborted) return { sent: false };
      }
      if (attempt === 3) return { sent: false, status };
      await new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(retryTimer);
          controller.signal.removeEventListener("abort", finish);
          resolve();
        };
        const retryTimer = setTimeout(finish, 250 * 2 ** attempt);
        controller.signal.addEventListener("abort", finish, { once: true });
      });
    }
  } catch {
    recordTelemetryHealth("telemetryErrors");
  } finally {
    clearTimeout(timer);
    controllers.delete(controller);
  }
  return { sent: false };
}
