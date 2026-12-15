import {
  configureTracing,
  shutdownTracing,
  withAgentRun,
  withToolCall,
} from "runprism-otel-sdk";

// Synthetic data for the default local development server.
const token = process.env.RUNPRISM_INGEST_TOKEN;
if (!token) {
  throw new Error("Set RUNPRISM_INGEST_TOKEN in .env and restart pnpm dev.");
}

await configureTracing({
  headers: { authorization: `Bearer ${token}` },
  contentToken: token,
  serviceName: "support-agent",
  serviceVersion: "0.1.0",
  appName: "support-agent",
  environment: "staging",
  endpoint: "http://127.0.0.1:4318/v1/traces",
  contentCapture: "full",
});

try {
  const request = "Cancel my duplicate subscription sub_b.";
  await withAgentRun(
    {
      name: "support-agent",
      sessionId: `first-trace-${Date.now()}`,
      taskType: "support",
      inputSummary: request,
      inputContent: { request },
      extractOutputContent: (answer) => answer,
    },
    async (run) => {
      const timeout = new Error("Billing service timed out");
      try {
        await withToolCall(
          {
            name: "cancel_subscription",
            inputContent: { subscriptionId: "sub_b" },
          },
          async () => {
            throw timeout;
          },
        );
      } catch (error) {
        if (error !== timeout) throw error;
        const answer =
          "I couldn't confirm the cancellation. Please check before retrying.";
        run.setOutputSummary(answer);
        run.complete("failed", "error");
        return answer;
      }
    },
  );
} finally {
  await shutdownTracing();
}
