import { describe, expect, it, vi } from "vitest";

import type { HumanPrincipal } from "../src/application/auth.js";
import {
  PromptRegistryValidationError,
  createPromptRegistryService,
  type PromptRegistryRepository,
} from "../src/application/prompt-registry.js";

const principal: HumanPrincipal = {
  subject: "reviewer-1",
  displayName: "Reviewer One",
  email: null,
  role: "reviewer",
};

describe("prompt registry service", () => {
  it("lists registry entries and observed unregistered versions", async () => {
    const response = {
      entries: [],
      groups: [],
      observedUnregistered: [
        {
          promptVersion: "refund-v12",
          traceCount: 2,
          lastSeenAt: "2026-11-24T10:00:00.000Z",
        },
      ],
    };
    const list = vi.fn().mockResolvedValue(response);
    const prompts = createPromptRegistryService(repository({ list }));

    await expect(prompts.list()).resolves.toEqual(response);
    expect(list).toHaveBeenCalledOnce();
  });

  it("normalizes metadata and optional immutable content", async () => {
    const create = vi.fn().mockImplementation(async (_principal, input) => ({
      ...input,
      traceCount: 0,
      datasetCount: 0,
      evaluationCount: 0,
      promptSnapshotId: "snapshot-1",
      contentHash: "hash-1",
      contentAvailable: true,
      lastSeenAt: null,
      createdAt: "2026-11-24T10:00:00.000Z",
      updatedAt: "2026-11-24T10:00:00.000Z",
    }));
    const prompts = createPromptRegistryService(repository({ create }));

    await prompts.create(principal, {
      promptVersion: " refund-v12 ",
      name: " Refund policy ",
      description: " Versioned policy prompt ",
      content: "System policy",
    });

    expect(create).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000001",
      principal,
      {
      promptVersion: "refund-v12",
      name: "Refund policy",
      owner: "Reviewer One",
      description: "Versioned policy prompt",
      status: "active",
      content: "System policy",
      },
    );
  });

  it("rejects malformed prompt versions", () => {
    const prompts = createPromptRegistryService(repository());
    expect(() =>
      prompts.create(principal, {
        promptVersion: "invalid version",
      }),
    ).toThrow(PromptRegistryValidationError);
  });

  it("normalizes lifecycle metadata updates", async () => {
    const update = vi.fn().mockResolvedValue({
      prompt: {
        promptVersion: "refund-v12",
        name: "Refund policy",
        owner: null,
        description: "Deprecated after replacement",
        status: "deprecated",
        traceCount: 9,
        datasetCount: 1,
        evaluationCount: 2,
        promptSnapshotId: null,
        contentHash: null,
        contentAvailable: false,
        lastSeenAt: null,
        createdAt: "2026-11-24T10:00:00.000Z",
        updatedAt: "2026-11-24T11:00:00.000Z",
      },
      content: null,
      history: [],
    });
    const prompts = createPromptRegistryService(repository({ update }));

    await prompts.update(principal, "refund-v12", {
      owner: null,
      description: " Deprecated after replacement ",
      status: "deprecated",
    });

    expect(update).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000001",
      principal,
      "refund-v12",
      {
        owner: null,
        description: "Deprecated after replacement",
        status: "deprecated",
      },
    );
  });

  it("compares content across versions with the same prompt name", async () => {
    const detail = (promptVersion: string, content: string) => ({
      prompt: summary(promptVersion),
      content,
      history: [],
    });
    const get = vi.fn(async (_projectId: string, version: string) =>
      version === "refund-v1"
        ? detail("refund-v1", "Use evidence.\nRefund.")
        : detail("refund-v2", "Use evidence.\nRefund fully."),
    );
    const prompts = createPromptRegistryService(repository({ get }));

    const comparison = await prompts.compare("refund-v1", "refund-v2");

    expect(comparison.diff).toEqual(
      expect.arrayContaining([
        { kind: "removed", text: "Refund." },
        { kind: "added", text: "Refund fully." },
      ]),
    );
  });
});

function repository(
  overrides: Partial<PromptRegistryRepository> = {},
): PromptRegistryRepository {
  return {
    list: async () => ({
      entries: [],
      groups: [],
      observedUnregistered: [],
    }),
    get: async () => null,
    create: async (_principal, input) => ({
      ...input,
      traceCount: 0,
      datasetCount: 0,
      evaluationCount: 0,
      promptSnapshotId: null,
      contentHash: null,
      contentAvailable: false,
      lastSeenAt: null,
      createdAt: "2026-11-24T10:00:00.000Z",
      updatedAt: "2026-11-24T10:00:00.000Z",
    }),
    update: async (_principal, promptVersion, input) => ({
      prompt: {
        promptVersion,
        name: input.name ?? "prompt",
        owner: input.owner ?? null,
        description: input.description ?? null,
        status: input.status ?? "active",
        traceCount: 0,
        datasetCount: 0,
        evaluationCount: 0,
        promptSnapshotId: null,
        contentHash: null,
        contentAvailable: false,
        lastSeenAt: null,
        createdAt: "2026-11-24T10:00:00.000Z",
        updatedAt: "2026-11-24T10:00:00.000Z",
      },
      content: null,
      history: [],
    }),
    ...overrides,
  };
}

function summary(promptVersion: string) {
  return {
    promptVersion,
    name: "refund",
    owner: "Reviewer",
    description: null,
    status: "active" as const,
    traceCount: 0,
    datasetCount: 0,
    evaluationCount: 0,
    promptSnapshotId: `snapshot-${promptVersion}`,
    contentHash: `hash-${promptVersion}`,
    contentAvailable: true,
    lastSeenAt: null,
    createdAt: "2026-11-24T10:00:00.000Z",
    updatedAt: "2026-11-24T10:00:00.000Z",
  };
}
