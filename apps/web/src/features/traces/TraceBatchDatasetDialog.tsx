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
import { useI18n } from "../../i18n.js";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SelectControl } from "@/components/ui/field";
import { ErrorAlert } from "@/components/ui/error-alert";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";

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
  const { t } = useI18n();
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [target, setTarget] = useState("new");
  const [newDatasetName, setNewDatasetName] = useState("");
  const [newDatasetDescription, setNewDatasetDescription] = useState("");
  const [note, setNote] = useState(t("batchDialog.importedNote"));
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
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting) {
          onClose();
        }
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="max-h-[calc(100vh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-[1040px]"
      >
        <header className="dataset-dialog-header">
          <div>
            <span className="dataset-dialog-icon">
              <Database size={17} />
            </span>
            <div>
              <DialogTitle>
                {t("batchDialog.title")}
              </DialogTitle>
              <DialogDescription>
                {t(
                  traces.length === 1
                    ? "batchDialog.help"
                    : "batchDialog.help_plural",
                  { count: traces.length },
                )}
              </DialogDescription>
            </div>
          </div>
          <DialogClose asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              type="button"
              aria-label={t("batchDialog.close")}
              disabled={submitting}
            >
              <X size={16} />
            </Button>
          </DialogClose>
        </header>

        {created === null ? (
          <form className="dataset-dialog-body" onSubmit={(event) => void submit(event)}>
            {error === null ? null : (
              <ErrorAlert message={error} />
            )}

            <div className="batch-dataset-summary">
              <div>
                <span>{t("batchDialog.selected")}</span>
                <strong>{traces.length}</strong>
              </div>
              <div>
                <span>{t("batchDialog.ready")}</span>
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
                <span>{t("batchDialog.duplicates")}</span>
                <strong>{duplicateCaseIds.size}</strong>
              </div>
            </div>

            {loading ? (
              <p className="empty-copy">
                {t("datasetDialog.loadingDatasets")}
              </p>
            ) : (
              <>
                <div className="entity-form-row">
                  <label className="shadcn-field">
                    <span>{t("datasetDialog.dataset")}</span>
                    <SelectControl
                      value={target}
                      ariaLabel={t("datasetDialog.dataset")}
                      onValueChange={setTarget}
                      required
                      options={[
                        ...datasets.map((dataset) => ({
                          value: dataset.datasetId,
                          label: `${dataset.name} · ${
                            dataset.latestRevision === null
                            ? t("datasetDialog.noRevisions")
                            : t("datasetDialog.revision", {
                                revision: dataset.latestRevision,
                              })
                          }`,
                        })),
                        {
                          value: "new",
                          label: t("datasetDialog.newDataset"),
                        },
                      ]}
                    />
                  </label>
                  <label className="shadcn-field">
                    <span>{t("datasetDialog.note")}</span>
                    <Input
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      maxLength={2000}
                      placeholder={t("batchDialog.notePlaceholder")}
                    />
                  </label>
                </div>

                {target === "new" ? (
                  <div className="entity-form-row">
                    <label className="shadcn-field">
                      <span>{t("datasetDialog.newName")}</span>
                      <Input
                        value={newDatasetName}
                        onChange={(event) =>
                          setNewDatasetName(event.target.value)
                        }
                        placeholder={t("datasetDialog.namePlaceholder")}
                        maxLength={120}
                        required
                      />
                    </label>
                    <label className="shadcn-field">
                      <span>{t("datasetDialog.description")}</span>
                      <Input
                        value={newDatasetDescription}
                        onChange={(event) =>
                          setNewDatasetDescription(event.target.value)
                        }
                        placeholder={t(
                          "batchDialog.descriptionPlaceholder",
                        )}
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
                          <label className="shadcn-field">
                            <span>{t("datasetDialog.caseId")}</span>
                            <Input
                              value={draft.caseId}
                              onChange={(event) =>
                                updateDraft(index, {
                                  caseId: event.target.value,
                                })
                              }
                              maxLength={128}
                              placeholder={t(
                                "datasetDialog.casePlaceholder",
                              )}
                              aria-invalid={
                                duplicate || draft.caseId.trim() === ""
                              }
                              required
                            />
                            {duplicate ? (
                              <small className="field-error">
                                {t("batchDialog.duplicate")}
                              </small>
                            ) : eligibleTrace ? null : (
                              <small className="field-error">
                                {t("batchDialog.sealedRequired")}
                              </small>
                            )}
                          </label>
                          <label className="shadcn-field">
                            <span>{t("datasetDialog.expectedBehavior")}</span>
                            <Input
                              value={draft.expectedBehavior}
                              onChange={(event) =>
                                updateDraft(index, {
                                  expectedBehavior: event.target.value,
                                })
                              }
                              maxLength={4000}
                              placeholder={t(
                                "batchDialog.expectedBehaviorPlaceholder",
                              )}
                            />
                          </label>
                        </div>
                        <label className="shadcn-field">
                          <span>{t("datasetDialog.expectedOutput")}</span>
                          <Textarea
                            value={draft.expectedOutput}
                            onChange={(event) =>
                              updateDraft(index, {
                                expectedOutput: event.target.value,
                              })
                            }
                            placeholder={t(
                              "batchDialog.expectedOutputPlaceholder",
                            )}
                            rows={2}
                          />
                        </label>
                      </article>
                    );
                  })}
                </div>

                <label className="judge-consent">
                  <Checkbox
                    checked={confirmed}
                    onCheckedChange={(checked) =>
                      setConfirmed(checked === true)
                    }
                    disabled={!eligible}
                  />
                  <span>
                    {t("batchDialog.confirm")}
                  </span>
                </label>

                <div className="form-actions">
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    onClick={onClose}
                    disabled={submitting}
                  >
                    {t("datasetDialog.cancel")}
                  </Button>
                  <Button
                    size="sm"
                    type="submit"
                    disabled={!canSubmit}
                  >
                    {submitting
                      ? t("batchDialog.creating")
                      : t(
                          traces.length === 1
                            ? "batchDialog.snapshot"
                            : "batchDialog.snapshot_plural",
                          { count: traces.length },
                        )}
                  </Button>
                </div>
              </>
            )}
          </form>
        ) : (
          <div className="dataset-dialog-success" aria-live="polite">
            <CircleCheck size={24} />
            <strong>
              {t("batchDialog.created", {
                revision: created.revision,
              })}
            </strong>
            <span>
              {t(
                created.itemCount === 1
                  ? "batchDialog.createdHelp"
                  : "batchDialog.createdHelp_plural",
                {
                  count: created.itemCount,
                  dataset: created.datasetId.slice(0, 8),
                },
              )}
            </span>
            <div className="form-actions">
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={() =>
                  onOpenDatasets({
                    datasetId: created.datasetId,
                    revisionId: created.revisionId,
                  })
                }
              >
                {t("batchDialog.openDataset")}
              </Button>
              {onOpenEvaluations === undefined ? null : (
                <Button
                  size="sm"
                  type="button"
                  onClick={() =>
                    onOpenEvaluations({
                      datasetId: created.datasetId,
                      revisionId: created.revisionId,
                    })
                  }
                >
                  <FlaskConical size={13} />
                  {t("datasetDialog.openEvaluations")}
                </Button>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function message(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}
