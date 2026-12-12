import {
  buildHourlyRollupRows,
  type MetricFact,
  type MetricRollupRow,
} from "@runprism/metrics";

export interface MetricsRollupTransaction {
  claimNextBucket(): Promise<MetricsBucket | null>;
  loadFacts(bucket: MetricsBucket): Promise<MetricFact[]>;
  replaceBucket(bucket: MetricsBucket, rows: MetricRollupRow[]): Promise<void>;
  complete(bucket: MetricsBucket): Promise<void>;
}

export interface MetricsBucket {
  projectId: string;
  bucketStart: Date;
}

export interface MetricsRollupStore {
  transaction<T>(
    work: (transaction: MetricsRollupTransaction) => Promise<T>,
  ): Promise<T>;
  markFailed(bucket: MetricsBucket, error: Error): Promise<void>;
  rebuildBucket(projectId: string, bucketStart: Date): Promise<number>;
}

export interface MetricsRollupWorker {
  processNextJob(): Promise<boolean>;
}

export function createMetricsRollupWorker(
  store: MetricsRollupStore,
): MetricsRollupWorker {
  return {
    async processNextJob() {
      let bucket: MetricsBucket | undefined;
      try {
        return await store.transaction(async (transaction) => {
          const claimed = await transaction.claimNextBucket();
          if (claimed === null) {
            return false;
          }
          bucket = claimed;
          await rebuildMetricsBucket(transaction, claimed);
          await transaction.complete(claimed);
          return true;
        });
      } catch (error) {
        if (bucket !== undefined) {
          await store.markFailed(bucket, normalizeError(error));
        }
        throw error;
      }
    },
  };
}

export async function rebuildMetricsBucket(
  transaction: MetricsRollupTransaction,
  bucket: MetricsBucket,
): Promise<number> {
  const facts = await transaction.loadFacts(bucket);
  const rows = buildHourlyRollupRows(facts, bucket.bucketStart);
  await transaction.replaceBucket(bucket, rows);
  return rows.length;
}

function normalizeError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
