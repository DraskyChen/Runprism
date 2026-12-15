import { setTimeout as delay } from "node:timers/promises";
import {
  configureTracing,
  currentTraceId,
  forceFlushTracing,
  shutdownTracing,
  withAgentRun,
  withToolCall,
} from "runprism-otel-sdk";
import samples from "./demo.json" with { type: "json" };

const origin = "http://127.0.0.1:4318";
let projectId;
async function api(path, body, allowPending = false) {
  const response = await fetch(origin + "/api/v1" + path, {
    method: body ? "POST" : "GET",
    headers: {
      ...(projectId && { "x-runprism-project-id": projectId }),
      ...(body && { "content-type": "application/json" }),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  if (allowPending && response.status === 404) return null;
  if (!response.ok)
    throw new Error(`${path}: ${response.status} ${await response.text()}`);
  return response.status === 204 ? null : response.json();
}

async function waitFor(path, ready) {
  for (let attempt = 0; attempt < 240; attempt++) {
    const result = await api(path, undefined, true);
    if (result && ready(result)) return result;
    await delay(1000);
  }
  throw new Error(
    `Timed out waiting for ${path}. Check the worker and object store.`,
  );
}

// Three deterministic agent policies. Only the last one checks the tool result.
const success = "Your subscription was cancelled.";
const uncertain = "Cancellation unconfirmed. Please check before retrying.";
const versions = {
  baseline: () => success,
  cautious: () => uncertain,
  fixed: (confirmed) => (confirmed ? success : uncertain),
};

async function trace(sample, version, source = false) {
  const { caseId, request, observation } = sample;
  return withAgentRun(
    {
      name: "support-agent",
      sessionId: `${version}-${caseId}`,
      taskType: "support",
      promptVersion: version,
      ...(!source && { evalCaseId: caseId }),
      inputSummary: request,
      inputContent: { request, observation },
      extractOutputContent: (result) => result.answer,
    },
    async (run) => {
      const timeout = new Error("Billing service timed out");
      let confirmed = false;
      try {
        confirmed = await withToolCall(
          {
            name: "cancel_subscription",
            inputContent: { request },
            extractOutputContent: (cancelled) => ({ cancelled }),
          },
          async () => {
            await delay(120);
            if (observation === "timeout") throw timeout;
            return true;
          },
        );
      } catch (error) {
        if (error !== timeout) throw error;
      }
      const answer = versions[version](confirmed);
      run.setOutputSummary(answer);
      run.complete(
        confirmed ? "success" : "failed",
        confirmed ? "final_answer" : "error",
      );
      return { caseId, traceId: currentTraceId(), answer };
    },
  );
}

async function batch(version, source = false) {
  const rows = [];
  for (const sample of samples) rows.push(await trace(sample, version, source));
  return rows;
}

async function demo() {
  const link = (view) =>
    `http://localhost:3000/console?projectId=${projectId}&view=${view}`;
  const sources = await batch("baseline", true);
  const runs = {};
  for (const version of Object.keys(versions))
    runs[version] = await batch(version);
  await forceFlushTracing();
  console.log(
    "Waiting for the worker to seal 8 traces (about 2 minutes by default)…",
  );
  await Promise.all(
    [...sources, ...Object.values(runs).flat()].map(({ traceId }) =>
      waitFor(
        "/traces/" + traceId,
        (trace) => trace.ingestState === "sealed_complete",
      ),
    ),
  );
  console.log("1. Failure", link("traces&traceId=" + sources[0].traceId));
  const revision = await api("/datasets/import", {
    target: { kind: "new", name: "Subscription cancellation" },
    items: sources.map(({ caseId, traceId }, i) => ({
      caseId,
      traceId,
      expectedOutput: samples[i].expectedOutput,
    })),
  });
  console.log("2. Dataset", link("datasets"));
  const evaluator = await api("/evaluators", {
    evaluator: {
      name: "Cancellation reply",
      version: 1,
      kind: "exact",
      config: {},
    },
  });
  const ids = {};
  for (const version of Object.keys(versions)) {
    const rows = runs[version];
    const { experimentId } = await api("/experiments", {
      name: version,
      datasetRevisionId: revision.revisionId,
      evaluatorIds: [evaluator.evaluatorId],
      traceSelector: { promptVersion: version },
      candidateSelections: rows.map(({ caseId, traceId }) => ({
        caseId,
        traceId,
      })),
    });
    const result = await waitFor(
      "/experiments/" + experimentId,
      ({ status }) => !["running", "queued"].includes(status),
    );
    if (result.status !== "completed" || result.scoredCases !== samples.length)
      throw new Error(
        `Incomplete experiment: ${experimentId} (${result.status})`,
      );
    ids[version] = experimentId;
    console.log(version, result.passedCases + "/" + result.totalCases);
  }
  console.log("3. Experiments", link("experiments"));
  for (const version of ["cautious", "fixed"]) {
    const report = await api("/reports", {
      baselineExperimentId: ids.baseline,
      candidateExperimentId: ids[version],
      policy: { maxRegressions: 0, enforcementMode: "enforce" },
    });
    console.log(
      version,
      report.verdict,
      link("reports&reportId=" + report.reportId),
    );
    if (report.verdict !== (version === "fixed" ? "passed" : "blocked"))
      throw new Error("Unexpected release verdict for " + version);
  }
}

const me = await api("/me");
if (me.role !== "admin")
  throw new Error("Use the local dev server with the admin role.");
const slug = "demo-" + Date.now();
({ projectId } = await api("/projects", { name: "Support " + slug, slug }));
console.log("Created", slug);
const path = "/projects/" + projectId + "/tokens";
const { tokenId, token } = await api(path, {
  name: "demo",
  scopes: ["ingest"],
});
try {
  await configureTracing({
    serviceName: "support-agent",
    serviceVersion: "1.0.0",
    appName: "support-agent",
    environment: "staging",
    endpoint: origin + "/v1/traces",
    contentCapture: "full",
    headers: { authorization: "Bearer " + token },
    contentToken: token,
  });
  try {
    await demo();
  } finally {
    await shutdownTracing();
  }
} finally {
  await api(path + "/" + tokenId + "/revoke", {});
}
