import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PROJECT_ID,
  classifyRuntimeIssueOutcome,
  extractRuntimeIssueSignals,
  normalizeErrorTemplate,
  type IssueDetail,
} from "@runprism/contracts";

import {
  IssueValidationError,
  createIssueService,
  normalizeIssueListQuery,
  type IssueRepository,
} from "../src/application/issues.js";

const REVIEWER = {
  subject: "rev-1",
  displayName: "Reviewer One",
  email: "reviewer@example.com",
  role: "reviewer" as const,
};

function makeIssueDetail(overrides: Partial<IssueDetail> = {}): IssueDetail {
  return {
    issueId: "00000000-0000-4000-8000-000000000101",
    fingerprint: "rf:v1:abc123",
    ruleVersion: "v1",
    signalSource: "runtime_failure",
    environment: "prod",
    appName: "support-agent",
    operationName: "order_lookup",
    errorType: "TimeoutError",
    errorTemplate: "upstream timed out after <n>ms (<id>)",
    title: "order_lookup · TimeoutError: upstream timed out after <n>ms (<id>)",
    status: "new",
    isCritical: false,
    suspectedRecurrence: false,
    fixedServiceVersion: null,
    verifiedAt: null,
    verifiedReportUrl: null,
    ignoredReason: null,
    affectedRunCount: 3,
    failedRunCount: 2,
    recoveredRunCount: 1,
    affectedSessionCount: 2,
    serviceVersions: ["v1.0.0", "v1.1.0"],
    linkedCaseCount: 0,
    firstSeenAt: "2026-12-14T10:00:00.000Z",
    lastSeenAt: "2026-12-14T11:00:00.000Z",
    sampleTraceId: "trace-1",
    updatedAt: "2026-12-14T11:00:00.000Z",
    versionDistribution: [],
    trend: [],
    samples: [],
    linkedCases: [],
    events: [],
    ...overrides,
  };
}

function makeStubRepo(overrides: Partial<IssueRepository> = {}): IssueRepository {
  return {
    list: vi.fn(async () => ({
      items: [],
      counts: {
        open: 0,
        new: 0,
        investigating: 0,
        awaitingVerification: 0,
        verified: 0,
        reopened: 0,
        ignored: 0,
        all: 0,
      },
      total: 0,
    })),
    getById: vi.fn(async () => makeIssueDetail()),
    createManual: vi.fn(async () => makeIssueDetail()),
    update: vi.fn(async (_id, patch, prev) => ({
      ...prev,
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.fixedServiceVersion !== undefined
        ? { fixedServiceVersion: patch.fixedServiceVersion }
        : {}),
      ...(patch.ignoredReason !== undefined
        ? { ignoredReason: patch.ignoredReason }
        : {}),
      ...(patch.verifiedAt !== undefined
        ? { verifiedAt: patch.verifiedAt }
        : {}),
    })),
    linkTrace: vi.fn(async () => makeIssueDetail()),
    removeTrace: vi.fn(async () => makeIssueDetail()),
    linkDatasetCase: vi.fn(async () => ({
      linkedCase: {
        id: "case-link-1",
        datasetId: "00000000-0000-4000-8000-000000000201",
        datasetName: "Support Regression",
        datasetRevisionId: "00000000-0000-4000-8000-000000000202",
        datasetRevision: 1,
        caseId: "case-timeout-1",
        sourceTraceId: "trace-1",
        createdBy: "Reviewer One",
        createdAt: "2026-12-14T12:00:00.000Z",
      },
      duplicateForTrace: false,
      existingCaseCountForTrace: 0,
    })),
    listProjectRuntimeTraceInputs: vi.fn(async () => []),
    upsertRuntimeSignals: vi.fn(async () => ({
      issuesTouched: 0,
      linksRecorded: 0,
    })),
    ...overrides,
  };
}

describe("issue error normalization & fingerprinting", () => {
  it("normalizes UUIDs, timestamps, request IDs, and durations while keeping HTTP status and tool names", () => {
    const a = normalizeErrorTemplate(
      "order_lookup failed HTTP 504 after 3001ms at 2026-12-14T10:15:00.123Z (req_98a7bc, order_48291, 123e4567-e89b-12d3-a456-426614174000)",
    );
    const b = normalizeErrorTemplate(
      "order_lookup failed HTTP 504 after 3045ms at 2026-12-14T11:22:10.999Z (req_11f2de, order_99999, 999e4567-e89b-12d3-a456-426614174111)",
    );

    expect(a).toBe(b);
    expect(a).toContain("order_lookup");
    expect(a).toContain("HTTP 504");
    expect(a).toContain("<n>ms");
    expect(a).toContain("<ts>");
    expect(a).toContain("<uuid>");
    expect(a).toContain("<id>");
  });

  it("classifies tool_error_count > 0 && run_status === success as recovered", () => {
    expect(classifyRuntimeIssueOutcome("success", 1)).toBe("recovered");
    expect(classifyRuntimeIssueOutcome("failed", 1)).toBe("failed");
    expect(classifyRuntimeIssueOutcome("timeout", 0)).toBe("failed");
    expect(classifyRuntimeIssueOutcome("partial", 0)).toBe("failed");
    expect(classifyRuntimeIssueOutcome("success", 0)).toBeNull();
  });

  it("produces identical fingerprints across dynamic errors and deduplicates retries within a trace", () => {
    const base = {
      projectId: DEFAULT_PROJECT_ID,
      environment: "prod",
      appName: "support-agent",
      runName: "support-chat",
      sessionId: "sess-1",
      startTime: new Date("2026-12-14T10:00:00.000Z"),
    };

    const trace1 = extractRuntimeIssueSignals({
      ...base,
      traceId: "trace-1",
      serviceVersion: "v1.0.0",
      runStatus: "failed",
      toolErrorCount: 2,
      spans: [
        {
          spanId: "s1",
          spanType: "tool.call",
          name: "order_lookup",
          status: "ERROR",
          attributes: {
            "agent.tool.name": "order_lookup",
            "agent.error.type": "TimeoutError",
            "agent.error.message": "upstream timed out after 3001ms (req_aaa1)",
          },
        },
        {
          spanId: "s2",
          spanType: "tool.call",
          name: "order_lookup",
          status: "ERROR",
          attributes: {
            "agent.tool.name": "order_lookup",
            "agent.error.type": "TimeoutError",
            "agent.error.message": "upstream timed out after 3015ms (req_aaa2)",
          },
        },
      ],
    });

    const trace2Recovered = extractRuntimeIssueSignals({
      ...base,
      traceId: "trace-2",
      serviceVersion: "v1.1.0",
      runStatus: "success",
      toolErrorCount: 1,
      spans: [
        {
          spanId: "s3",
          spanType: "tool.call",
          name: "order_lookup",
          status: "ERROR",
          attributes: {
            "agent.tool.name": "order_lookup",
            "agent.error.type": "TimeoutError",
            "agent.error.message": "upstream timed out after 3045ms (req_bbb3)",
          },
        },
      ],
    });

    const trace3Staging = extractRuntimeIssueSignals({
      ...base,
      environment: "staging",
      traceId: "trace-3",
      serviceVersion: "v1.1.0",
      runStatus: "failed",
      toolErrorCount: 1,
      spans: trace2Recovered.length > 0
        ? [
            {
              spanId: "s4",
              spanType: "tool.call",
              name: "order_lookup",
              status: "ERROR",
              attributes: {
                "agent.tool.name": "order_lookup",
                "agent.error.type": "TimeoutError",
                "agent.error.message": "upstream timed out after 3045ms (req_ccc4)",
              },
            },
          ]
        : [],
    });

    expect(trace1).toHaveLength(1);
    expect(trace2Recovered).toHaveLength(1);
    expect(trace1[0]!.fingerprint).toBe(trace2Recovered[0]!.fingerprint);
    expect(trace1[0]!.outcome).toBe("failed");
    expect(trace2Recovered[0]!.outcome).toBe("recovered");
    expect(trace3Staging[0]!.fingerprint).not.toBe(trace1[0]!.fingerprint);
  });
});

describe("issue service validation & status transitions", () => {
  it("validates list query parameters", () => {
    const query = normalizeIssueListQuery({
      status: "open",
      environment: "prod",
      startedAfter: "2026-12-01T00:00:00.000Z",
      startedBefore: "2026-12-15T00:00:00.000Z",
    });
    expect(query.status).toBe("open");
    expect(query.limit).toBe(50);

    expect(() =>
      normalizeIssueListQuery({
        startedAfter: "2026-12-15T00:00:00.000Z",
        startedBefore: "2026-12-01T00:00:00.000Z",
      }),
    ).toThrow(IssueValidationError);
  });

  it("requires fixedServiceVersion and at least 1 linked case for awaiting_verification", async () => {
    const repo = makeStubRepo({
      getById: vi.fn(async () => makeIssueDetail({ linkedCaseCount: 0 })),
    });
    const service = createIssueService(repo);

    await expect(
      service.update(
        "00000000-0000-4000-8000-000000000101",
        { status: "awaiting_verification", fixedServiceVersion: "v1.2.0" },
        REVIEWER,
      ),
    ).rejects.toThrow(IssueValidationError);

    const repoWithCase = makeStubRepo({
      getById: vi.fn(async () => makeIssueDetail({ linkedCaseCount: 1 })),
    });
    const serviceWithCase = createIssueService(repoWithCase);

    await expect(
      serviceWithCase.update(
        "00000000-0000-4000-8000-000000000101",
        { status: "awaiting_verification" },
        REVIEWER,
      ),
    ).rejects.toThrow(IssueValidationError);

    const updated = await serviceWithCase.update(
      "00000000-0000-4000-8000-000000000101",
      { status: "awaiting_verification", fixedServiceVersion: "v1.2.0" },
      REVIEWER,
    );
    expect(updated.status).toBe("awaiting_verification");
    expect(updated.fixedServiceVersion).toBe("v1.2.0");
  });

  it("requires ignoredReason when ignoring an issue", async () => {
    const service = createIssueService(makeStubRepo());
    await expect(
      service.update(
        "00000000-0000-4000-8000-000000000101",
        { status: "ignored" },
        REVIEWER,
      ),
    ).rejects.toThrow(IssueValidationError);

    const ignored = await service.update(
      "00000000-0000-4000-8000-000000000101",
      { status: "ignored", ignoredReason: "Known synthetic chaos drill" },
      REVIEWER,
    );
    expect(ignored.status).toBe("ignored");
    expect(ignored.ignoredReason).toBe("Known synthetic chaos drill");
  });
});
