import { shutdownTracing } from "runprism-otel-sdk";

import { runDeepSeekExample } from "./capabilities/deepseek.js";
import { runMultiAgentExample } from "./capabilities/multi-agent.js";
import { runRefundExample } from "./capabilities/refund.js";
import { runRetrievalExample } from "./capabilities/retrieval.js";
import { runToolFailureExample } from "./capabilities/tool-failure.js";
import { configureExamples, sleep } from "./shared.js";

const capabilities = {
  refund: runRefundExample,
  "tool-failure": runToolFailureExample,
  retrieval: runRetrievalExample,
  "multi-agent": runMultiAgentExample,
  deepseek: runDeepSeekExample,
} as const;

type CapabilityName = keyof typeof capabilities;

const requested = process.argv[2];

await configureExamples();

try {
  if (requested === undefined || requested === "all") {
    for (const runCapability of Object.values(capabilities)) {
      await runCapability();
      await sleep(220);
    }
  } else if (isCapabilityName(requested)) {
    await capabilities[requested]();
  } else {
    throw new Error(
      `Unknown capability "${requested}". Use ${Object.keys(capabilities).join(", ")}`,
    );
  }
  process.stdout.write(
    `Emitted ${requested ?? "all"} capability trace(s).\n`,
  );
} finally {
  await shutdownTracing();
}

function isCapabilityName(value: string): value is CapabilityName {
  return Object.hasOwn(capabilities, value);
}
