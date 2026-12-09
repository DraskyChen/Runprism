import { shutdownTracing } from "runprism-otel-sdk";

import { runCodingAgentExample } from "./agents/coding-agent.js";
import { runSupportAgentExample } from "./agents/support-agent.js";
import { configureExamples, sleep } from "./shared.js";

const agents = {
  "coding-agent": runCodingAgentExample,
  "support-agent": runSupportAgentExample,
} as const;

type AgentName = keyof typeof agents;

const requested = process.argv[2];

await configureExamples();

try {
  if (requested === undefined || requested === "all") {
    for (const runAgent of Object.values(agents)) {
      await runAgent();
      await sleep(220);
    }
  } else if (isAgentName(requested)) {
    await agents[requested]();
  } else {
    throw new Error(
      `Unknown agent "${requested}". Use ${Object.keys(agents).join(", ")}`,
    );
  }
  process.stdout.write(
    `Emitted ${requested ?? "all"} agent trace(s).\n`,
  );
} finally {
  await shutdownTracing();
}

function isAgentName(value: string): value is AgentName {
  return Object.hasOwn(agents, value);
}

