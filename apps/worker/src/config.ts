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
  evaluationJudgeEnabled: boolean;
  judgeContentRetentionDays: number;
  deepseek: {
    apiKey: string | null;
    baseUrl: string;
    model: string;
    timeoutMs: number;
  };
  content: MinioContentConfig;
}

const DEFAULT_DATABASE_URL =
  "postgres://runprism:runprism_dev@127.0.0.1:5433/runprism";

export function loadWorkerConfig(
  environment: NodeJS.ProcessEnv = process.env,
): WorkerConfig {
  const evaluationJudgeEnabled =
    environment.EVALUATION_JUDGE_ENABLED === "true";
  const deepseekApiKey =
    environment.DEEPSEEK_API_KEY === undefined ||
    environment.DEEPSEEK_API_KEY.trim() === ""
      ? null
      : environment.DEEPSEEK_API_KEY.trim();
  if (evaluationJudgeEnabled && deepseekApiKey === null) {
    throw new Error(
      "DEEPSEEK_API_KEY is required when EVALUATION_JUDGE_ENABLED=true",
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
    evaluationJudgeEnabled,
    judgeContentRetentionDays: positiveInteger(
      environment.JUDGE_CONTENT_RETENTION_DAYS ?? "180",
      "JUDGE_CONTENT_RETENTION_DAYS",
    ),
    deepseek: {
      apiKey: deepseekApiKey,
      baseUrl: environment.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com",
      model: environment.DEEPSEEK_MODEL ?? "deepseek-flash",
      timeoutMs: positiveInteger(
        environment.DEEPSEEK_TIMEOUT_MS ?? "60000",
        "DEEPSEEK_TIMEOUT_MS",
      ),
    },
    content: {
      endpoint: environment.S3_ENDPOINT ?? "http://127.0.0.1:9000",
      region: environment.S3_REGION ?? "us-east-1",
      bucket: environment.S3_BUCKET ?? "runprism-content",
      accessKey: environment.S3_ACCESS_KEY ?? "runprism",
      secretKey: environment.S3_SECRET_KEY ?? "runprism_dev_secret",
    },
  };
}

function positiveInteger(value: string, name: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}
