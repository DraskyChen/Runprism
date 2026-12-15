import {
  CircleCheck,
  CircleX,
  Database,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";

import type {
  DatasetRevisionDetail,
  DatasetSummary,
} from "@runprism/contracts";

import {
  createDataset,
  createDatasetRevision,
  fetchDatasets,
} from "../datasets/api.js";
import type { TraceView } from "./model.js";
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

export type DatasetTraceTarget = Pick<
  TraceView,
  | "id"
  | "runName"
  | "appName"
  | "promptVersion"
  | "evalCaseId"
  | "ingestState"
>;

export function TraceDatasetDialog({
  trace,
  defaultCaseId,
  duplicateWarning,
  onRevisionCreated,
  onClose,
  onOpenDatasets,
  onOpenEvaluations,
}: {
  trace: DatasetTraceTarget;
  defaultCaseId?: string;
  duplicateWarning?: string | null;
  onRevisionCreated?: (info: {
    datasetId: string;
    revisionId: string;
    caseId: string;
  }) => Promise<void> | void;
  onClose: () => void;
  onOpenDatasets: () => void;
  onOpenEvaluations?: (selection: {
    datasetId: string;
    revisionId: string;
  }) => void;
}) {
  const { t } = useI18n();
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [datasetId, setDatasetId] = useState("");
  const [newDatasetName, setNewDatasetName] = useState("");
  const [newDatasetDescription, setNewDatasetDescription] = useState("");
  const [caseId, setCaseId] = useState(trace.evalCaseId ?? defaultCaseId ?? "");
  const [note, setNote] = useState("");
  const [expectedOutput, setExpectedOutput] = useState("");
  const [expectedBehavior, setExpectedBehavior] = useState("");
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
        setDatasetId(next[0]?.datasetId ?? "new");
        setError(null);
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(message(loadError, "Unable to load datasets"));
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

  const eligible = trace.ingestState === "sealed_complete";
  const canSubmit =
    eligible &&
    !loading &&
    !submitting &&
    datasetId !== "" &&
    (datasetId !== "new" || newDatasetName.trim() !== "") &&
    caseId.trim() !== "" &&
    confirmed;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) {
      return;
    }
    setSubmitting(true);
    try {
      const targetDatasetId =
        datasetId === "new"
          ? (
              await createDataset({
                name: newDatasetName.trim(),
                ...(newDatasetDescription.trim() === ""
                  ? {}
                  : { description: newDatasetDescription.trim() }),
              })
            ).datasetId
          : datasetId;
      const revision = await createDatasetRevision(targetDatasetId, {
        ...(note.trim() === "" ? {} : { note: note.trim() }),
        items: [
          {
            traceId: trace.id,
            caseId: caseId.trim(),
            ...(expectedOutput.trim() === ""
              ? {}
              : { expectedOutput }),
            ...(expectedBehavior.trim() === ""
              ? {}
              : { expectedBehavior: expectedBehavior.trim() }),
          },
        ],
      });
      if (onRevisionCreated !== undefined) {
        await onRevisionCreated({
          datasetId: targetDatasetId,
          revisionId: revision.revisionId,
          caseId: caseId.trim(),
        });
      }
      setCreated(revision);
      setError(null);
    } catch (submitError) {
      setError(message(submitError, "Unable to add trace to dataset"));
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
        className="max-h-[calc(100vh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-[680px]"
      >
        <header className="dataset-dialog-header">
          <div>
            <span className="dataset-dialog-icon">
              <Database size={17} />
            </span>
            <div>
              <DialogTitle>
                {t("datasetDialog.addTitle")}
              </DialogTitle>
              <DialogDescription>
                {t("datasetDialog.addHelp")}
              </DialogDescription>
            </div>
          </div>
          <DialogClose asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              type="button"
              aria-label={t("datasetDialog.closeAdd")}
              disabled={submitting}
            >
              <X size={16} />
            </Button>
          </DialogClose>
        </header>

        {created === null ? (
          <form className="dataset-dialog-body" onSubmit={(event) => void submit(event)}>
            {duplicateWarning ? (
              <div
                className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
                role="status"
              >
                {duplicateWarning}
              </div>
            ) : null}
            <div className="dialog-trace-summary">
              <div>
                <span>{t("datasetDialog.selectedTrace")}</span>
                <strong>{trace.runName}</strong>
                <code>{trace.id}</code>
              </div>
              <div>
                <span>{t("common.application")}</span>
                <strong>{trace.appName}</strong>
                <small>{trace.promptVersion}</small>
              </div>
              <div>
                <span>{t("datasetDialog.ingestState")}</span>
                <strong>{trace.ingestState.replaceAll("_", " ")}</strong>
                <small>
                  {eligible
                    ? t("datasetDialog.eligible")
                    : t("datasetDialog.sealedRequired")}
                </small>
              </div>
            </div>

            {error === null ? null : (
              <ErrorAlert message={error} />
            )}

            {loading ? (
              <p className="empty-copy">
                {t("datasetDialog.loadingDatasets")}
              </p>
            ) : (
              <>
                <label className="shadcn-field">
                  <span>{t("datasetDialog.dataset")}</span>
                  <SelectControl
                    value={datasetId}
                    ariaLabel={t("datasetDialog.dataset")}
                    onValueChange={setDatasetId}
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

                {datasetId === "new" ? (
                  <>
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
                      <Textarea
                        value={newDatasetDescription}
                        onChange={(event) =>
                          setNewDatasetDescription(event.target.value)
                        }
                        placeholder={t(
                          "datasetDialog.descriptionPlaceholder",
                        )}
                        maxLength={2000}
                        rows={2}
                      />
                    </label>
                  </>
                ) : null}

                <div className="entity-form-row">
                  <label className="shadcn-field">
                    <span>{t("datasetDialog.caseId")}</span>
                    <Input
                      value={caseId}
                      onChange={(event) => setCaseId(event.target.value)}
                      placeholder={t("datasetDialog.casePlaceholder")}
                      maxLength={128}
                      required
                    />
                  </label>
                  <label className="shadcn-field">
                    <span>{t("datasetDialog.note")}</span>
                    <Input
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      placeholder={t("datasetDialog.notePlaceholder")}
                      maxLength={2000}
                    />
                  </label>
                </div>

                <label className="shadcn-field">
                  <span>{t("datasetDialog.expectedOutput")}</span>
                  <Textarea
                    value={expectedOutput}
                    onChange={(event) => setExpectedOutput(event.target.value)}
                    placeholder={t(
                      "datasetDialog.expectedOutputPlaceholder",
                    )}
                    rows={3}
                  />
                </label>

                <label className="shadcn-field">
                  <span>{t("datasetDialog.expectedBehavior")}</span>
                  <Textarea
                    value={expectedBehavior}
                    onChange={(event) => setExpectedBehavior(event.target.value)}
                    placeholder={t(
                      "datasetDialog.expectedBehaviorPlaceholder",
                    )}
                    rows={3}
                  />
                </label>

                <div className="dataset-snapshot-note">
                  <Database size={15} />
                  <span>{t("datasetDialog.snapshotNote")}</span>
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
                    {t("datasetDialog.confirmOne")}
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
                      ? t("datasetDialog.adding")
                      : t("datasetDialog.createRevision")}
                  </Button>
                </div>
              </>
            )}
          </form>
        ) : (
          <div className="dataset-dialog-success" aria-live="polite">
            <CircleCheck size={24} />
            <strong>
              {t("datasetDialog.addSuccess", {
                revision: created.revision,
              })}
            </strong>
            <span>
              {t(
                created.itemCount === 1
                  ? "datasetDialog.addSuccessHelp"
                  : "datasetDialog.addSuccessHelp_plural",
                { count: created.itemCount },
              )}
            </span>
            <div className="form-actions">
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={onClose}
              >
                {t("datasetDialog.close")}
              </Button>
              <Button
                size="sm"
                type="button"
                onClick={onOpenDatasets}
              >
                {t("datasetDialog.openDatasets")}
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
