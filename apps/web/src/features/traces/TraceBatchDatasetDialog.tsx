import {
  CircleCheck,
  CircleX,
  Database,
  FlaskConical,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";

import type {
  DatasetRevisionDetail,
  DatasetSummary,
} from "@runprism/contracts";

import {
  fetchDatasets,
  importDatasetRevision,
} from "../datasets/api.js";
import type { DatasetTraceTarget } from "./TraceDatasetDialog.js";

interface BatchTraceDraft {
  trace: DatasetTraceTarget;
  caseId: string;
  expectedOutput: string;
  expectedBehavior: string;
}

export function TraceBatchDatasetDialog({
  traces,
  onClose,
  onOpenDatasets,
  onOpenEvaluations,
}: {
  traces: DatasetTraceTarget[];
  onClose: () => void;
  onOpenDatasets: (selection: {
    datasetId: string;
    revisionId: string;
  }) => void;
  onOpenEvaluations?: (selection: {
    datasetId: string;
    revisionId: string;
  }) => void;
}) {
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [target, setTarget] = useState("new");
  const [newDatasetName, setNewDatasetName] = useState("");
  const [newDatasetDescription, setNewDatasetDescription] = useState("");
  const [note, setNote] = useState("Imported from trace list");
  const [drafts, setDrafts] = useState<BatchTraceDraft[]>(() =>
    traces.map((trace) => ({
      trace,
      caseId: trace.evalCaseId ?? "",
      expectedOutput: "",
      expectedBehavior: "",
    })),
  );
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<DatasetRevisionDetail | null>(null);

  useEffect(() => {
    let active = true;
    fetchDatasets()
      .then((next) => {
        if (!active) {
          return;
        }
        setDatasets(next);
        setTarget(next[0]?.datasetId ?? "new");
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(
            message(loadError, "Unable to load existing datasets"),
          );
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) {
        onClose();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose, submitting]);

  const caseIds = drafts.map((draft) => draft.caseId.trim());
  const duplicateCaseIds = new Set(
    caseIds.filter(
      (caseId, index) =>
        caseId !== "" && caseIds.indexOf(caseId) !== index,
    ),
  );
  const eligible = drafts.every(
    (draft) => draft.trace.ingestState === "sealed_complete",
  );
  const canSubmit =
    eligible &&
    !loading &&
    !submitting &&
    confirmed &&
    target !== "" &&
    (target !== "new" || newDatasetName.trim() !== "") &&
    caseIds.every((caseId) => caseId !== "") &&
    duplicateCaseIds.size === 0;

  const updateDraft = (
    index: number,
    patch: Partial<BatchTraceDraft>,
  ) => {
    setDrafts((current) =>
      current.map((draft, draftIndex) =>
        draftIndex === index ? { ...draft, ...patch } : draft,
      ),
    );
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) {
      return;
    }
    setSubmitting(true);
    try {
      const revision = await importDatasetRevision({
        target:
          target === "new"
            ? {
                kind: "new",
                name: newDatasetName.trim(),
                ...(newDatasetDescription.trim() === ""
                  ? {}
                  : { description: newDatasetDescription.trim() }),
              }
            : { kind: "existing", datasetId: target },
        ...(note.trim() === "" ? {} : { note: note.trim() }),
        items: drafts.map((draft) => ({
          traceId: draft.trace.id,
          caseId: draft.caseId.trim(),
          ...(draft.expectedOutput.trim() === ""
            ? {}
            : { expectedOutput: draft.expectedOutput }),
          ...(draft.expectedBehavior.trim() === ""
            ? {}
            : { expectedBehavior: draft.expectedBehavior.trim() }),
        })),
      });
      setCreated(revision);
      setError(null);
    } catch (submitError) {
      setError(
        message(submitError, "Unable to create the dataset revision"),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="dataset-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <section
        className="dataset-dialog batch-dataset-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="batch-dataset-dialog-title"
      >
        <header className="dataset-dialog-header">
          <div>
            <span className="dataset-dialog-icon">
              <Database size={17} />
            </span>
            <div>
              <h2 id="batch-dataset-dialog-title">
                Create dataset revision
              </h2>
              <p>
                Snapshot {traces.length} selected trace
                {traces.length === 1 ? "" : "s"} into one immutable revision.
              </p>
            </div>
          </div>
          <button
            className="icon-button"
            type="button"
            aria-label="Close batch dataset dialog"
            onClick={onClose}
            disabled={submitting}
          >
            <X size={16} />
          </button>
        </header>

        {created === null ? (
          <form className="dataset-dialog-body" onSubmit={(event) => void submit(event)}>
            {error === null ? null : (
              <div className="data-error" role="alert">
                <CircleX size={15} />
                {error}
              </div>
            )}

            <div className="batch-dataset-summary">
              <div>
                <span>Selected traces</span>
                <strong>{traces.length}</strong>
              </div>
              <div>
                <span>Ready to snapshot</span>
                <strong>
                  {
                    drafts.filter(
                      (draft) =>
                        draft.trace.ingestState === "sealed_complete" &&
                        draft.caseId.trim() !== "",
                    ).length
                  }
                </strong>
              </div>
              <div>
                <span>Duplicate Case IDs</span>
                <strong>{duplicateCaseIds.size}</strong>
              </div>
            </div>

            {loading ? (
              <p className="empty-copy">Loading datasets…</p>
            ) : (
              <>
                <div className="entity-form-row">
                  <label className="entity-field">
                    <span>Dataset</span>
                    <select
                      value={target}
                      onChange={(event) => setTarget(event.target.value)}
                      required
                    >
                      {datasets.map((dataset) => (
                        <option key={dataset.datasetId} value={dataset.datasetId}>
                          {dataset.name} ·{" "}
                          {dataset.latestRevision === null
                            ? "no revisions"
                            : `revision ${dataset.latestRevision}`}
                        </option>
                      ))}
                      <option value="new">+ New dataset</option>
                    </select>
                  </label>
                  <label className="entity-field">
                    <span>Revision note</span>
                    <input
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      maxLength={2000}
                      placeholder="Why these traces were selected"
                    />
                  </label>
                </div>

                {target === "new" ? (
                  <div className="entity-form-row">
                    <label className="entity-field">
                      <span>New dataset name</span>
                      <input
                        value={newDatasetName}
                        onChange={(event) =>
                          setNewDatasetName(event.target.value)
                        }
                        placeholder="Refund regressions"
                        maxLength={120}
                        required
                      />
                    </label>
                    <label className="entity-field">
                      <span>Description</span>
                      <input
                        value={newDatasetDescription}
                        onChange={(event) =>
                          setNewDatasetDescription(event.target.value)
                        }
                        placeholder="What this dataset protects"
                        maxLength={2000}
                      />
                    </label>
                  </div>
                ) : null}

                <div className="batch-trace-list">
                  {drafts.map((draft, index) => {
                    const duplicate = duplicateCaseIds.has(
                      draft.caseId.trim(),
                    );
                    const eligibleTrace =
                      draft.trace.ingestState === "sealed_complete";
                    return (
                      <article
                        className={`batch-trace-row ${
                          eligibleTrace ? "" : "unavailable"
                        }`}
                        key={draft.trace.id}
                      >
                        <header>
                          <div>
                            <strong>{draft.trace.runName}</strong>
                            <code>{draft.trace.id}</code>
                          </div>
                          <span>
                            {draft.trace.appName} · {draft.trace.promptVersion}
                          </span>
                        </header>
                        <div className="entity-form-row">
                          <label className="entity-field">
                            <span>Case ID</span>
                            <input
                              value={draft.caseId}
                              onChange={(event) =>
                                updateDraft(index, {
                                  caseId: event.target.value,
                                })
                              }
                              maxLength={128}
                              placeholder="refund-case-001"
                              aria-invalid={
                                duplicate || draft.caseId.trim() === ""
                              }
                              required
                            />
                            {duplicate ? (
                              <small className="field-error">
                                Duplicate Case ID in this selection
                              </small>
                            ) : eligibleTrace ? null : (
                              <small className="field-error">
                                Trace must be sealed before snapshotting
                              </small>
                            )}
                          </label>
                          <label className="entity-field">
                            <span>Expected behavior</span>
                            <input
                              value={draft.expectedBehavior}
                              onChange={(event) =>
                                updateDraft(index, {
                                  expectedBehavior: event.target.value,
                                })
                              }
                              maxLength={4000}
                              placeholder="Optional behavioral expectation"
                            />
                          </label>
                        </div>
                        <label className="entity-field">
                          <span>Expected output</span>
                          <textarea
                            value={draft.expectedOutput}
                            onChange={(event) =>
                              updateDraft(index, {
                                expectedOutput: event.target.value,
                              })
                            }
                            placeholder="Optional expected answer"
                            rows={2}
                          />
                        </label>
                      </article>
                    );
                  })}
                </div>

                <label className="judge-consent">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(event) =>
                      setConfirmed(event.target.checked)
                    }
                    disabled={!eligible}
                  />
                  <span>
                    I confirm these traces and their captured input/output
                    content should become immutable evaluation data.
                  </span>
                </label>

                <div className="form-actions">
                  <button
                    className="button secondary compact"
                    type="button"
                    onClick={onClose}
                    disabled={submitting}
                  >
                    Cancel
                  </button>
                  <button
                    className="button primary compact"
                    type="submit"
                    disabled={!canSubmit}
                  >
                    {submitting
                      ? "Creating revision…"
                      : `Snapshot ${traces.length} trace${
                          traces.length === 1 ? "" : "s"
                        }`}
                  </button>
                </div>
              </>
            )}
          </form>
        ) : (
          <div className="dataset-dialog-success" aria-live="polite">
            <CircleCheck size={24} />
            <strong>
              Created dataset revision {created.revision}
            </strong>
            <span>
              {created.itemCount} case
              {created.itemCount === 1 ? "" : "s"} snapshot into{" "}
              {created.datasetId.slice(0, 8)}. Source traces were not modified.
            </span>
            <div className="form-actions">
              <button
                className="button secondary compact"
                type="button"
                onClick={() =>
                  onOpenDatasets({
                    datasetId: created.datasetId,
                    revisionId: created.revisionId,
                  })
                }
              >
                Open dataset
              </button>
              {onOpenEvaluations === undefined ? null : (
                <button
                  className="button primary compact"
                  type="button"
                  onClick={() =>
                    onOpenEvaluations({
                      datasetId: created.datasetId,
                      revisionId: created.revisionId,
                    })
                  }
                >
                  <FlaskConical size={13} />
                  Configure evaluation
                </button>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function message(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}
