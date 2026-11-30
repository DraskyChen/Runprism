import { configureTracing } from "runprism-otel-sdk";
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";

try {
  loadEnvFile(
    fileURLToPath(new URL("../../../.env", import.meta.url)),
  );
} catch (error) {
  if (
    !(error instanceof Error) ||
    !("code" in error) ||
    error.code !== "ENOENT"
  ) {
    throw error;
  }
}

const ingestToken =
  process.env.RUNPRISM_INGEST_TOKEN ?? process.env.AGENT_OPS_INGEST_TOKEN;

export const demoConfig = {
  serviceName: "runprism-examples",
  serviceVersion: "0.1.0",
  appName: "runprism-examples",
  environment: "staging" as const,
  endpoint:
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT ??
    "http://127.0.0.1:4318/v1/traces",
  contentCapture: "full" as const,
  ...(ingestToken === undefined
    ? {}
    : {
        headers: { authorization: `Bearer ${ingestToken}` },
        contentToken: ingestToken,
      }),
};

export async function configureExamples(): Promise<void> {
  await configureTracing(demoConfig);
}

export function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

