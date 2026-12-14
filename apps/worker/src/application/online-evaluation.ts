import type {
  AgentTrajectoryStep,
  EvaluatorDefinition,
} from "@runprism/contracts";
import {
  evaluateRule,
  RuleEvaluationUnscorableError,
} from "@runprism/evaluators";

import {
  buildJudgePrompt,
  parseJudgeDecision,
  type JudgeDecision,
  type JudgePrompt,
} from "../domain/llm-judge.js";
import type {
  JudgeCallResult,
  JudgeClient,
} from "./judge-client.js";

export interface OnlineEvaluationWork {
  executionId: string;
  automationId: string;
  evaluatorVersionId: string;
  evaluator: EvaluatorDefinition;
  scoreConfigId: string | null;
  passThreshold: number;
  traceId: string;
  spanId: string | null;
  trigger: "online" | "backfill" | "deep_review";
}

export interface OnlineEvaluationTarget {
  inputContentRef: string | null;
  candidateOutputContentRef: string | null;
  latencyMs: number | null;
  costMicros: number | null;
  toolErrorCount: number | null;
  stepCount: number | null;
  trajectory: AgentTrajectoryStep[];
}

export interface OnlineEvaluationResult {
  status: "completed" | "unscorable" | "failed";
  score: number | null;
  passed: boolean | null;
  reason: string | null;
  error: string | null;
  decision: JudgeDecision | null;
  prompt: JudgePrompt | null;
  response: JudgeCallResult | null;
}

export interface OnlineEvaluationStore {
  enqueueRecent(now: Date): Promise<number>;
  claimNext(): Promise<OnlineEvaluationWork | null>;
  loadTarget(
    traceId: string,
    spanId: string | null,
  ): Promise<OnlineEvaluationTarget | null>;
  readText(contentId: string): Promise<string | null>;
  saveResult(
    work: OnlineEvaluationWork,
    result: OnlineEvaluationResult,
  ): Promise<void>;
}

export interface OnlineEvaluationWorker {
  processNextJob(): Promise<boolean>;
}

export interface OnlineEvaluationWorkerOptions {
  judgeClient?: JudgeClient;
  scanIntervalMs?: number;
}

export function createOnlineEvaluationWorker(
  store: OnlineEvaluationStore,
  options: OnlineEvaluationWorkerOptions = {},
): OnlineEvaluationWorker {
  let nextScanAt = 0;
  return {
    async processNextJob() {
      let enqueued = 0;
      const now = Date.now();
      if (now >= nextScanAt) {
        enqueued = await store.enqueueRecent(new Date(now));
        nextScanAt = now + (options.scanIntervalMs ?? 1_000);
      }
      const work = await store.claimNext();
      if (work === null) {
        return enqueued > 0;
      }

      let result: OnlineEvaluationResult;
      let judgePrompt: JudgePrompt | null = null;
      let lastJudgeResponse: JudgeCallResult | null = null;
      try {
        const target = await store.loadTarget(work.traceId, work.spanId);
        if (target === null) {
          throw new RuleEvaluationUnscorableError(
            "Trace has no sealed root span",
          );
        }
        const [input, candidateOutput] = await Promise.all([
          readOptional(store, target.inputContentRef),
          readOptional(store, target.candidateOutputContentRef),
        ]);

        if (work.evaluator.kind === "llm_judge") {
          if (candidateOutput === null || candidateOutput.trim() === "") {
            throw new RuleEvaluationUnscorableError(
              "Candidate trace has no output content",
            );
          }
          if (options.judgeClient === undefined) {
            throw new Error(
              "LLM Judge is enabled but no Judge client is configured",
            );
          }
          const prompt = buildJudgePrompt(work.evaluator, {
            input,
            expectedOutput: null,
            expectedBehavior: null,
            candidateOutput,
            trajectory: target.trajectory,
          }, work.passThreshold);
          judgePrompt = prompt;
          let lastError: unknown;
          for (let attempt = 0; attempt < 2; attempt += 1) {
            const response = await options.judgeClient.evaluate({
              model: work.evaluator.config.model,
              temperature: work.evaluator.config.temperature,
              system: prompt.system,
              user: prompt.user,
            });
            lastJudgeResponse = response;
            try {
              const decision = parseJudgeDecision(
                response.content,
                work.passThreshold,
              );
              result = {
                status: "completed",
                score: decision.score,
                passed: decision.pass,
                reason: `[${decision.category}] ${decision.reason}`,
                error: null,
                decision,
                prompt,
                response,
              };
              await store.saveResult(work, result);
              return true;
            } catch (error) {
              lastError = error;
            }
          }
          throw lastError instanceof Error
            ? lastError
            : new Error("Judge returned an invalid response");
        }

        const evaluation = evaluateRule(work.evaluator, {
          expectedOutput: null,
          candidateOutput,
          latencyMs: target.latencyMs,
          costMicros: target.costMicros,
          toolErrorCount: target.toolErrorCount,
          stepCount: target.stepCount,
          trajectory: target.trajectory,
        });
        result = {
          status: "completed",
          score: evaluation.score,
          passed: evaluation.pass,
          reason: evaluation.reason,
          error: null,
          decision: null,
          prompt: null,
          response: null,
        };
      } catch (error) {
        result =
          error instanceof RuleEvaluationUnscorableError
            ? {
                status: "unscorable",
                score: null,
                passed: null,
                reason: error.message,
                error: null,
                decision: null,
                prompt: judgePrompt,
                response: null,
              }
            : {
                status: "failed",
                score: null,
                passed: null,
                reason: null,
                error: errorMessage(error),
                decision: null,
                prompt: judgePrompt,
                response: lastJudgeResponse,
              };
      }
      await store.saveResult(work, result);
      return true;
    },
  };
}

async function readOptional(
  store: OnlineEvaluationStore,
  contentId: string | null,
): Promise<string | null> {
  return contentId === null ? null : store.readText(contentId);
}

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(
    0,
    2000,
  );
}
