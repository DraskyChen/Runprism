import { createHash } from "node:crypto";

import {
  forceFlushTracing,
  getConfiguredBaseUrl,
  getConfiguredServiceVersion,
} from "./runtime.js";
import { currentTraceId, withAgentRun } from "./tracing.js";

interface DatasetRevisionResponse {
  datasetId: string;
  revisionId: string;
  revision: number;
  items: DatasetRevisionItem[];
}

interface DatasetRevisionItem {
  itemId: string;
  caseId: string;
  appName: string | null;
  promptVersion: string | null;
  taskType: string | null;
  model: string | null;
  sourceStartedAt: string | null;
  inputContentRef: string;
  baselineOutputContentRef: string;
  expectedOutputContentRef: string | null;
  expectedBehavior: string | null;
  tags: string[];
}

export interface DatasetRunItem {
  caseId: string;
  input: string;
  expectedOutput: string | null;
  baselineOutput: string;
  expectedBehavior: string | null;
  tags: string[];
  source: {
    itemId: string;
    appName: string | null;
    promptVersion: string | null;
    taskType: string | null;
    model: string | null;
    sourceStartedAt: string | null;
  };
}

export interface DatasetRunContext {
  caseId: string;
  evalCaseId: string;
  promptVersion: string;
  serviceVersion: string;
  sessionId: string;
}

interface ExperimentDetailResponse {
  experimentId: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  [key: string]: unknown;
}

export interface RunDatasetOptions<TResult> {
  datasetId: string;
  revisionId: string;
  token: string;
  evaluatorIds: string[];
  run: (
    item: DatasetRunItem,
    context: DatasetRunContext,
  ) => Promise<TResult> | TResult;
  name?: string;
  prompt?: {
    name: string;
    content: string;
  };
  serviceVersion?: string;
  sessionId?: string;
  taskType?: string;
  concurrency?: number;
  pollIntervalMs?: number;
  timeoutMs?: number;
  baseUrl?: string;
  runIdPrefix?: string;
  fetcher?: typeof fetch;
  signal?: AbortSignal;
}

export interface DatasetRunCase<TResult> {
  caseId: string;
  traceId: string;
  output: TResult;
}

export interface DatasetRunResult<TResult> {
  experiment: ExperimentDetailResponse;
  cases: Array<DatasetRunCase<TResult>>;
}

export async function runDataset<TResult>(
  options: RunDatasetOptions<TResult>,
): Promise<DatasetRunResult<TResult>> {
  validateOptions(options);
  const baseUrl = normalizeBaseUrl(
    options.baseUrl ?? getConfiguredBaseUrl(),
  );
  const serviceVersion =
    options.serviceVersion ?? getConfiguredServiceVersion();
  if (serviceVersion === undefined || serviceVersion.trim() === "") {
    throw new Error(
      "serviceVersion is required; configure tracing or pass options.serviceVersion",
    );
  }
  const promptVersion =
    options.prompt === undefined
      ? undefined
      : createHash("sha256")
          .update(options.prompt.content, "utf8")
          .digest("hex");
  const fetcher = options.fetcher ?? fetch;
  const headers = {
    authorization: `Bearer ${options.token}`,
    accept: "application/json",
  };
  const revisionResponse = await fetcher(
    `${baseUrl}/api/v1/ci/datasets/${encodeURIComponent(options.datasetId)}/revisions/${encodeURIComponent(options.revisionId)}`,
    { headers, signal: options.signal },
  );
  const revision = await readJson<DatasetRevisionResponse>(
    revisionResponse,
    "read dataset revision",
  );
  if (!Array.isArray(revision.items) || revision.items.length === 0) {
    throw new Error("Dataset revision has no cases");
  }

  const concurrency = options.concurrency ?? 4;
  const cases: Array<DatasetRunCase<TResult>> = [];
  try {
    await mapConcurrent(revision.items, concurrency, async (item) => {
      const [input, baselineOutput, expectedOutput] = await Promise.all([
        readContent(
          fetcher,
          baseUrl,
          options.token,
          item.inputContentRef,
          options.signal,
        ),
        readContent(
          fetcher,
          baseUrl,
          options.token,
          item.baselineOutputContentRef,
          options.signal,
        ),
        item.expectedOutputContentRef === null
          ? Promise.resolve(null)
          : readContent(
              fetcher,
              baseUrl,
              options.token,
              item.expectedOutputContentRef,
              options.signal,
            ),
      ]);
      const datasetItem: DatasetRunItem = {
        caseId: item.caseId,
        input,
        expectedOutput,
        baselineOutput,
        expectedBehavior: item.expectedBehavior,
        tags: item.tags,
        source: {
          itemId: item.itemId,
          appName: item.appName,
          promptVersion: item.promptVersion,
          taskType: item.taskType,
          model: item.model,
          sourceStartedAt: item.sourceStartedAt,
        },
      };
      const sessionId = [
        options.sessionId ?? options.runIdPrefix ?? "dataset-run",
        item.caseId,
      ]
        .filter((part) => part !== "")
        .join(":");
      const context: DatasetRunContext = {
        caseId: item.caseId,
        evalCaseId: item.caseId,
        promptVersion: promptVersion ?? "unversioned",
        serviceVersion,
        sessionId,
      };
      let traceId: string | undefined;
      const output = await withAgentRun<TResult>(
        {
          sessionId,
          taskType: options.taskType ?? "regression",
          runId: `${sessionId}:${item.itemId}`,
          promptVersion: promptVersion ?? "unversioned",
          evalCaseId: item.caseId,
          inputContent: input,
          extractOutputContent: (result) => result,
        },
        async (run) => {
          const result = await options.run(datasetItem, context);
          traceId = currentTraceId();
          run.complete("success");
          return result;
        },
      );
      if (traceId === undefined) {
        throw new Error(`Case ${item.caseId} did not produce a trace`);
      }
      cases.push({ caseId: item.caseId, traceId, output });
    });
  } finally {
    await forceFlushTracing();
  }
  cases.sort((left, right) => left.caseId.localeCompare(right.caseId));

  const experimentResponse = await fetcher(`${baseUrl}/api/v1/ci/experiments`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({
      name: options.name ?? `CI dataset run ${new Date().toISOString()}`,
      datasetRevisionId: options.revisionId,
      evaluatorIds: options.evaluatorIds,
      traceSelector: {
        ...(promptVersion === undefined
          ? {}
          : { promptVersion }),
        serviceVersion,
      },
      candidateSelections: cases.map((item) => ({
        caseId: item.caseId,
        traceId: item.traceId,
      })),
      ...(options.prompt === undefined ? {} : { prompt: options.prompt }),
    }),
    signal: options.signal,
  });
  const created = await readJson<ExperimentDetailResponse>(
    experimentResponse,
    "create experiment",
  );
  const experiment = await waitForExperiment({
    fetcher,
    baseUrl,
    token: options.token,
    experimentId: created.experimentId,
    pollIntervalMs: options.pollIntervalMs ?? 1000,
    timeoutMs: options.timeoutMs ?? 10 * 60 * 1000,
    signal: options.signal,
  });
  return { experiment, cases };
}

function validateOptions<TResult>(options: RunDatasetOptions<TResult>): void {
  if (options.token.trim() === "") {
    throw new Error("token must be non-empty");
  }
  if (options.datasetId.trim() === "") {
    throw new Error("datasetId must be non-empty");
  }
  if (options.revisionId.trim() === "") {
    throw new Error("revisionId must be non-empty");
  }
  if (!Array.isArray(options.evaluatorIds) || options.evaluatorIds.length === 0) {
    throw new Error("evaluatorIds must contain at least one evaluator");
  }
  if (
    options.concurrency !== undefined &&
    (!Number.isInteger(options.concurrency) || options.concurrency < 1)
  ) {
    throw new Error("concurrency must be a positive integer");
  }
}

function normalizeBaseUrl(value: string | undefined): string {
  if (value === undefined || value.trim() === "") {
    throw new Error(
      "baseUrl is required; configure tracing or pass options.baseUrl",
    );
  }
  return value.replace(/\/+$/, "");
}

async function readContent(
  fetcher: typeof fetch,
  baseUrl: string,
  token: string,
  contentId: string,
  signal?: AbortSignal,
): Promise<string> {
  const response = await fetcher(
    `${baseUrl}/api/v1/content/${encodeURIComponent(contentId)}`,
    {
      headers: {
        authorization: `Bearer ${token}`,
        accept: "text/plain, application/json",
      },
      signal,
    },
  );
  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Unable to read dataset content (${response.status})${body === "" ? "" : `: ${body.slice(0, 240)}`}`,
    );
  }
  return response.text();
}

async function waitForExperiment(options: {
  fetcher: typeof fetch;
  baseUrl: string;
  token: string;
  experimentId: string;
  pollIntervalMs: number;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<ExperimentDetailResponse> {
  const deadline = Date.now() + options.timeoutMs;
  for (;;) {
    const response = await options.fetcher(
      `${options.baseUrl}/api/v1/ci/experiments/${encodeURIComponent(options.experimentId)}`,
      {
        headers: { authorization: `Bearer ${options.token}` },
        signal: options.signal,
      },
    );
    const experiment = await readJson<ExperimentDetailResponse>(
      response,
      "read experiment",
    );
    if (experiment.status === "completed") {
      return experiment;
    }
    if (experiment.status === "failed" || experiment.status === "cancelled") {
      throw new Error(
        `Experiment ${experiment.experimentId} finished as ${experiment.status}`,
      );
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `Timed out waiting for experiment ${experiment.experimentId}`,
      );
    }
    await sleep(options.pollIntervalMs, options.signal);
  }
}

async function mapConcurrent<T>(
  items: T[],
  concurrency: number,
  operation: (item: T) => Promise<void>,
): Promise<void> {
  let nextIndex = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      for (;;) {
        const index = nextIndex;
        nextIndex += 1;
        const item = items[index];
        if (item === undefined) {
          return;
        }
        await operation(item);
      }
    },
  );
  await Promise.all(workers);
}

async function readJson<T>(
  response: Response,
  operation: string,
): Promise<T> {
  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Unable to ${operation} (${response.status})${body === "" ? "" : `: ${body.slice(0, 240)}`}`,
    );
  }
  return (await response.json()) as T;
}

function sleep(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(resolve, milliseconds);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}
