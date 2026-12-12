import {
  evaluateAlertThreshold,
  type AlertComparison,
  type AlertMetric,
} from "@runprism/alerts";

export interface WorkerAlertRule {
  ruleId: string;
  projectId: string;
  projectName: string;
  name: string;
  metric: AlertMetric;
  comparison: AlertComparison;
  threshold: number;
  windowMinutes: number;
  appName: string | null;
  environment: string | null;
  taskType: string | null;
  encryptedNotificationConfig: string | null;
}

export interface AlertMetricResult {
  value: number | null;
  sampleTraceIds: string[];
  windowStart: Date;
  windowEnd: Date;
}

export interface AlertEvaluationTransaction {
  claimNextRule(now: Date): Promise<WorkerAlertRule | null>;
  evaluateRule(
    rule: WorkerAlertRule,
    now: Date,
  ): Promise<AlertMetricResult>;
  hasFiringEvent(ruleId: string): Promise<boolean>;
  createFiringEvent(
    rule: WorkerAlertRule,
    result: AlertMetricResult,
    now: Date,
  ): Promise<void>;
  resolveEvent(
    rule: WorkerAlertRule,
    result: AlertMetricResult,
    now: Date,
  ): Promise<void>;
  completeRule(ruleId: string, now: Date, intervalMs: number): Promise<void>;
}

export interface AlertEvaluationStore {
  transaction<T>(
    work: (transaction: AlertEvaluationTransaction) => Promise<T>,
  ): Promise<T>;
  markRuleFailed(ruleId: string, now: Date, error: Error): Promise<void>;
}

export interface AlertEvaluationWorker {
  processNextRule(now?: Date): Promise<boolean>;
}

export function createAlertEvaluationWorker(
  store: AlertEvaluationStore,
  options: { intervalMs: number; now?: () => Date },
): AlertEvaluationWorker {
  const now = options.now ?? (() => new Date());
  return {
    async processNextRule(processedAt = now()) {
      let ruleId: string | undefined;
      try {
        return await store.transaction(async (transaction) => {
          const rule = await transaction.claimNextRule(processedAt);
          if (rule === null) {
            return false;
          }
          ruleId = rule.ruleId;
          const result = await transaction.evaluateRule(rule, processedAt);
          const currentlyFiring = await transaction.hasFiringEvent(
            rule.ruleId,
          );
          const evaluation = evaluateAlertThreshold(
            result.value,
            rule.threshold,
            rule.comparison,
            currentlyFiring,
          );
          if (evaluation.transition === "firing") {
            await transaction.createFiringEvent(
              rule,
              result,
              processedAt,
            );
          } else if (evaluation.transition === "resolved") {
            await transaction.resolveEvent(rule, result, processedAt);
          }
          await transaction.completeRule(
            rule.ruleId,
            processedAt,
            options.intervalMs,
          );
          return true;
        });
      } catch (error) {
        if (ruleId !== undefined) {
          await store.markRuleFailed(
            ruleId,
            processedAt,
            normalizeError(error),
          );
        }
        throw error;
      }
    },
  };
}

function normalizeError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
