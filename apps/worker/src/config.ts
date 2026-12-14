import { fileURLToPath } from "node:url";

export interface MinioContentConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
}

export interface WorkerConfig {
  databaseUrl: string;
  databasePoolSize: number;
  pollIntervalMs: number;
  rootSealGraceMs: number;
  idleTimeoutMs: number;
  contentCleanupIntervalMs: number;
  alertEvaluationIntervalMs: number;
  alertEncryptionKey: string;
  publicBaseUrl: string;
  evaluationJudgeEnabled: boolean;
  judgeContentRetentionDays: number;
  judge: {
    apiKey: string | null;
    baseUrl: string;
    model: string;
    timeoutMs: number;
    provider: string;
  };
  pricingFile: string;
  content: MinioContentConfig;
}

const DEFAULT_DATABASE_URL =
  "postgres://runprism:runprism_dev@127.0.0.1:5433/runprism";

export function loadWorkerConfig(
  environment: NodeJS.ProcessEnv = process.env,
): WorkerConfig {
  const evaluationJudgeEnabled =
    environment.EVALUATION_JUDGE_ENABLED === "true";
  const judgeApiKey = firstNonEmpty(
    environment.JUDGE_API_KEY,
    environment.DEEPSEEK_API_KEY,
  );
  if (evaluationJudgeEnabled && judgeApiKey === null) {
    throw new Error(
      "JUDGE_API_KEY (or legacy DEEPSEEK_API_KEY) is required when EVALUATION_JUDGE_ENABLED=true",
    );
  }
  return {
    databaseUrl: environment.DATABASE_URL ?? DEFAULT_DATABASE_URL,
    databasePoolSize: positiveInteger(
      environment.WORKER_DATABASE_POOL_SIZE ?? "5",
      "WORKER_DATABASE_POOL_SIZE",
    ),
    pollIntervalMs: positiveInteger(
      environment.WORKER_POLL_INTERVAL_MS ?? "500",
      "WORKER_POLL_INTERVAL_MS",
    ),
    rootSealGraceMs: positiveInteger(
      environment.TRACE_ROOT_SEAL_GRACE_MS ?? "120000",
      "TRACE_ROOT_SEAL_GRACE_MS",
    ),
    idleTimeoutMs: positiveInteger(
      environment.TRACE_IDLE_TIMEOUT_MS ?? "900000",
      "TRACE_IDLE_TIMEOUT_MS",
    ),
    contentCleanupIntervalMs: positiveInteger(
      environment.CONTENT_CLEANUP_INTERVAL_MS ?? "900000",
      "CONTENT_CLEANUP_INTERVAL_MS",
    ),
    alertEvaluationIntervalMs: positiveInteger(
      environment.ALERT_EVALUATION_INTERVAL_MS ?? "60000",
      "ALERT_EVALUATION_INTERVAL_MS",
    ),
    alertEncryptionKey:
      firstNonEmpty(environment.ALERT_CONFIG_ENCRYPTION_KEY) ??
      (environment.NODE_ENV === "production"
        ? requiredProduction(environment, "ALERT_CONFIG_ENCRYPTION_KEY")
        : "runprism-local-alert-encryption-key"),
    publicBaseUrl:
      firstNonEmpty(environment.RUNPRISM_PUBLIC_URL) ??
      "http://localhost:3000",
    evaluationJudgeEnabled,
    judgeContentRetentionDays: positiveInteger(
      environment.JUDGE_CONTENT_RETENTION_DAYS ?? "180",
      "JUDGE_CONTENT_RETENTION_DAYS",
    ),
    judge: {
      apiKey: judgeApiKey,
      baseUrl:
        firstNonEmpty(environment.JUDGE_BASE_URL, environment.DEEPSEEK_BASE_URL) ??
        "https://api.deepseek.com",
      model:
        firstNonEmpty(environment.JUDGE_MODEL, environment.DEEPSEEK_MODEL) ??
        "deepseek-flash",
      timeoutMs: positiveInteger(
        firstNonEmpty(
          environment.JUDGE_TIMEOUT_MS,
          environment.DEEPSEEK_TIMEOUT_MS,
        ) ?? "60000",
        "JUDGE_TIMEOUT_MS",
      ),
      provider: environment.JUDGE_PROVIDER?.trim() || "deepseek",
    },
    pricingFile:
      firstNonEmpty(environment.PRICING_FILE) ??
      fileURLToPath(new URL("../../../pricing.yaml", import.meta.url)),
    content: {
      endpoint: environment.S3_ENDPOINT ?? "http://127.0.0.1:9000",
      region: environment.S3_REGION ?? "us-east-1",
      bucket: environment.S3_BUCKET ?? "runprism-content",
      accessKey: environment.S3_ACCESS_KEY ?? "runprism",
      secretKey: environment.S3_SECRET_KEY ?? "runprism_dev_secret",
    },
  };
}

function requiredProduction(
  environment: NodeJS.ProcessEnv,
  name: string,
): string {
  const value = firstNonEmpty(environment[name]);
  if (value === null) {
    throw new Error(`${name} is required in production`);
  }
  return value;
}

function firstNonEmpty(
  ...values: Array<string | undefined>
): string | null {
  for (const value of values) {
    if (value !== undefined && value.trim() !== "") {
      return value.trim();
    }
  }
  return null;
}

function positiveInteger(value: string, name: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}
