import pg from "pg";

import { createTraceAggregationWorker } from "./application/aggregate-trace-job.js";
import { createAlertEvaluationWorker } from "./application/alert-evaluation.js";
import {
  createAlertNotificationWorker,
  createFeishuSender,
} from "./application/alert-notification.js";
import { createContentRetentionWorker } from "./application/content-retention.js";
import { createEvaluationWorker } from "./application/evaluate-rule-run.js";
import { createMetricsRollupWorker } from "./application/metrics-rollup.js";
import { createOnlineEvaluationWorker } from "./application/online-evaluation.js";
import { loadWorkerConfig } from "./config.js";
import { createDeepSeekJudgeClient } from "./infrastructure/deepseek/judge-client.js";
import { createPostgresAggregationJobStore } from "./infrastructure/postgres/aggregation-job-store.js";
import {
  createPostgresAlertEvaluationStore,
  createPostgresAlertNotificationStore,
} from "./infrastructure/postgres/alert-store.js";
import { createPostgresContentRetentionRepository } from "./infrastructure/postgres/content-retention-repository.js";
import { createPostgresEvaluationWorkerStore } from "./infrastructure/postgres/evaluation-worker-store.js";
import { createPostgresMetricsRollupStore } from "./infrastructure/postgres/metrics-rollup-store.js";
import { createPostgresOnlineEvaluationStore } from "./infrastructure/postgres/online-evaluation-store.js";
import { syncPricingFile } from "./infrastructure/postgres/pricing-sync.js";
import { createMinioContentDeleter } from "./infrastructure/minio/content-deleter.js";
import { createObjectTextReader } from "./infrastructure/minio/object-reader.js";
import { createObjectTextWriter } from "./infrastructure/minio/object-writer.js";

const config = loadWorkerConfig();
const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: config.databasePoolSize,
});
const syncedPrices = await syncPricingFile(pool, config.pricingFile);
const jobStore = createPostgresAggregationJobStore(pool);
const worker = createTraceAggregationWorker(jobStore, {
  rootSealGraceMs: config.rootSealGraceMs,
  idleTimeoutMs: config.idleTimeoutMs,
});
const contentRetention = createContentRetentionWorker(
  createPostgresContentRetentionRepository(pool),
  createMinioContentDeleter(config.content),
);
const metricsRollup = createMetricsRollupWorker(
  createPostgresMetricsRollupStore(pool),
);
const judgeClient =
  config.evaluationJudgeEnabled && config.judge.apiKey !== null
    ? createDeepSeekJudgeClient({
        apiKey: config.judge.apiKey,
        baseUrl: config.judge.baseUrl,
        timeoutMs: config.judge.timeoutMs,
      })
    : undefined;
const evaluationWorker = createEvaluationWorker(
  createPostgresEvaluationWorkerStore(
    pool,
    createObjectTextReader(config.content),
    createObjectTextWriter(config.content),
    config.judgeContentRetentionDays,
    config.judge.provider,
  ),
  {
    ...(judgeClient === undefined ? {} : { judgeClient }),
  },
);
const onlineEvaluationWorker = createOnlineEvaluationWorker(
  createPostgresOnlineEvaluationStore(
    pool,
    createObjectTextReader(config.content),
    createObjectTextWriter(config.content),
    config.judgeContentRetentionDays,
    config.judge.provider,
  ),
  judgeClient === undefined ? {} : { judgeClient },
);
const alertEvaluationWorker = createAlertEvaluationWorker(
  createPostgresAlertEvaluationStore(pool),
  { intervalMs: config.alertEvaluationIntervalMs },
);
const alertNotificationWorker = createAlertNotificationWorker(
  createPostgresAlertNotificationStore(pool),
  createFeishuSender(),
  {
    encryptionKey: config.alertEncryptionKey,
    publicBaseUrl: config.publicBaseUrl,
  },
);
let stopping = false;
let nextContentCleanupAt = 0;

async function run(): Promise<void> {
  process.stdout.write(
    `Runprism worker connected, synced ${syncedPrices} price rows, and is waiting for jobs.\n`,
  );
  while (!stopping) {
    try {
      const processed = await worker.processNextJob();
      const metricsProcessed = await metricsRollup.processNextJob();
      const evaluationProcessed = await evaluationWorker.processNextRun();
      const onlineProcessed = await onlineEvaluationWorker.processNextJob();
      const alertProcessed = await alertEvaluationWorker.processNextRule();
      const notificationProcessed =
        await alertNotificationWorker.processNextNotification();
      if (
        !processed &&
        !metricsProcessed &&
        !evaluationProcessed &&
        !onlineProcessed &&
        !alertProcessed &&
        !notificationProcessed
      ) {
        if (Date.now() >= nextContentCleanupAt) {
          const result = await contentRetention.runOnce();
          nextContentCleanupAt =
            Date.now() + config.contentCleanupIntervalMs;
          if (result.expired > 0 || result.failed > 0) {
            process.stdout.write(
              `Content retention: ${result.expired} expired, ${result.failed} deferred.\n`,
            );
          }
        }
      }
      if (
        !processed &&
        !metricsProcessed &&
        !evaluationProcessed &&
        !onlineProcessed &&
        !alertProcessed &&
        !notificationProcessed
      ) {
        await sleep(config.pollIntervalMs);
      }
    } catch (error) {
      process.stderr.write(
        `Worker loop error: ${
          error instanceof Error ? error.message : String(error)
        }\n`,
      );
      await sleep(config.pollIntervalMs);
    }
  }
  await pool.end();
  process.stdout.write("Runprism worker stopped.\n");
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

process.once("SIGINT", () => {
  stopping = true;
});
process.once("SIGTERM", () => {
  stopping = true;
});

await run();
