import {
  ArrowRight,
  CircleX,
  GitCompareArrows,
  RefreshCw,
} from "lucide-react";
import { useEffect, useState } from "react";

import type {
  DatasetItem,
  DatasetRevisionChangeKind,
  DatasetRevisionDiff,
  DatasetRevisionDiffItem,
  DatasetRevisionSummary,
} from "@runprism/contracts";

import { fetchContentText } from "../../shared/content.js";
import { fetchDatasetRevisionDiff } from "./api.js";
import { useI18n, type TranslationKey } from "../../i18n.js";
import { Button } from "@/components/ui/button";
import { ErrorAlert } from "@/components/ui/error-alert";
import { SelectControl } from "@/components/ui/field";

interface ItemContents {
  baseline: ContentSide;
  candidate: ContentSide;
}

interface ContentSide {
  input: TextContent;
  baselineOutput: TextContent;
  expectedOutput: TextContent;
}

interface TextContent {
  text: string | null;
  error: string | null;
}

export function DatasetRevisionDiffPanel({
  datasetId,
  revisions,
}: {
  datasetId: string;
  revisions: DatasetRevisionSummary[];
}) {
  const { t } = useI18n();
  const [baselineId, setBaselineId] = useState(
    revisions[1]?.revisionId ?? "",
  );
  const [candidateId, setCandidateId] = useState(
    revisions[0]?.revisionId ?? "",
  );
  const [diff, setDiff] = useState<DatasetRevisionDiff | null>(null);
  const [selectedCase, setSelectedCase] =
    useState<DatasetRevisionDiffItem | null>(null);
  const [contents, setContents] = useState<ItemContents | null>(null);
  const [loading, setLoading] = useState(false);
  const [contentLoading, setContentLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setBaselineId(revisions[1]?.revisionId ?? "");
    setCandidateId(revisions[0]?.revisionId ?? "");
    setDiff(null);
    setSelectedCase(null);
    setContents(null);
    setError(null);
  }, [datasetId]);

  const loadDiff = async () => {
    if (baselineId === "" || candidateId === "" || baselineId === candidateId) {
      setError("Select two distinct revisions.");
      return;
    }
    setLoading(true);
    try {
      const next = await fetchDatasetRevisionDiff(
        datasetId,
        baselineId,
        candidateId,
      );
      setDiff(next);
      setSelectedCase(null);
      setContents(null);
      setError(null);
    } catch (loadError) {
      setDiff(null);
      setError(message(loadError, "Unable to compare dataset revisions"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (
      revisions.length >= 2 &&
      baselineId !== "" &&
      candidateId !== "" &&
      baselineId !== candidateId &&
      revisions.some((revision) => revision.revisionId === baselineId) &&
      revisions.some((revision) => revision.revisionId === candidateId)
    ) {
      void loadDiff();
    }
  }, [baselineId, candidateId, datasetId]);

  const selectItem = async (item: DatasetRevisionDiffItem) => {
    setSelectedCase(item);
    setContentLoading(true);
    try {
      const [baseline, candidate] = await Promise.all([
        loadContents(item.baseline),
        loadContents(item.candidate),
      ]);
      setContents({ baseline, candidate });
      setError(null);
    } catch (loadError) {
      setContents(null);
      setError(message(loadError, "Unable to load revision contents"));
    } finally {
      setContentLoading(false);
    }
  };

  if (revisions.length < 2) {
    return (
      <section className="revision-diff-panel">
        <div className="revision-diff-heading">
          <div>
            <GitCompareArrows size={16} />
            <div>
              <strong>{t("datasets.diffTitle")}</strong>
              <small>{t("datasets.diffEmptyHelp")}</small>
            </div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="revision-diff-panel">
      <div className="revision-diff-heading">
        <div>
          <GitCompareArrows size={16} />
          <div>
            <strong>{t("datasets.diffTitle")}</strong>
            <small>{t("datasets.diffHelp")}</small>
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          type="button"
          onClick={() => void loadDiff()}
          disabled={loading}
        >
          <RefreshCw size={13} />
          {loading ? t("datasets.comparing") : t("datasets.compare")}
        </Button>
      </div>
      <div className="revision-diff-controls">
        <label>
          <span>{t("datasets.baseline")}</span>
          <SelectControl
            value={baselineId}
            ariaLabel={t("datasets.baseline")}
            onValueChange={setBaselineId}
            options={revisions.map((revision) => ({
              value: revision.revisionId,
              label: t("datasets.revisionSummary", {
                revision: revision.revision,
                count: revision.itemCount,
              }),
            }))}
          />
        </label>
        <ArrowRight size={15} />
        <label>
          <span>{t("datasets.candidate")}</span>
          <SelectControl
            value={candidateId}
            ariaLabel={t("datasets.candidate")}
            onValueChange={setCandidateId}
            options={revisions.map((revision) => ({
              value: revision.revisionId,
              label: t("datasets.revisionSummary", {
                revision: revision.revision,
                count: revision.itemCount,
              }),
            }))}
          />
        </label>
      </div>

      {error === null ? null : (
        <ErrorAlert message={error} className="revision-diff-error" />
      )}

      {diff === null ? null : (
        <>
          <div className="revision-diff-summary">
            <span className="added">
              {t("datasets.added", { count: diff.addedCount })}
            </span>
            <span className="removed">
              {t("datasets.removed", { count: diff.removedCount })}
            </span>
            <span className="changed">
              {t("datasets.changed", { count: diff.changedCount })}
            </span>
            <span>
              {t("datasets.unchanged", { count: diff.unchangedCount })}
            </span>
          </div>
          <div className="revision-diff-list">
            {diff.items
              .filter((item) => item.status !== "unchanged")
              .map((item) => (
                <Button
                  variant="ghost"
                  className={`${item.status} ${
                    selectedCase?.caseId === item.caseId ? "selected" : ""
                  }`}
                  type="button"
                  key={item.caseId}
                  onClick={() => void selectItem(item)}
                >
                  <span>
                    <strong>{item.caseId}</strong>
                    <small>
                      {item.changes.length === 0
                        ? item.status
                        : item.changes
                            .map((change) => changeLabel(change, t))
                            .join(" · ")}
                    </small>
                  </span>
                  <span className={`revision-change-status ${item.status}`}>
                    {t(`datasets.status.${item.status}` as TranslationKey)}
                  </span>
                </Button>
              ))}
            {diff.changedCount + diff.addedCount + diff.removedCount === 0 ? (
              <p className="revision-diff-empty">
                {t("datasets.noChanges")}
              </p>
            ) : null}
          </div>
          {selectedCase === null ? null : (
            <div className="revision-content-diff">
              <div className="panel-heading">
                <div>
                  <strong>{selectedCase.caseId}</strong>
                  <small>
                    {contentLoading
                      ? t("datasets.loadingCaptured")
                      : t("datasets.snapshotComparison")}
                  </small>
                </div>
              </div>
              {contents === null ? null : (
                <>
                  <ContentComparison
                    label={t("datasets.input")}
                    baseline={contents.baseline.input}
                    candidate={contents.candidate.input}
                  />
                  <ContentComparison
                    label={t("datasets.baselineOutput")}
                    baseline={contents.baseline.baselineOutput}
                    candidate={contents.candidate.baselineOutput}
                  />
                  <ContentComparison
                    label={t("datasets.expectedOutput")}
                    baseline={contents.baseline.expectedOutput}
                    candidate={contents.candidate.expectedOutput}
                  />
                  {selectedCase.baseline?.expectedBehavior !==
                    selectedCase.candidate?.expectedBehavior && (
                    <div className="expected-behavior-diff">
                      <span>{t("datasets.expectedBehavior")}</span>
                      <div>
                        <pre>
                          {selectedCase.baseline?.expectedBehavior ??
                            t("datasets.notSpecified")}
                        </pre>
                        <pre>
                          {selectedCase.candidate?.expectedBehavior ??
                            t("datasets.notSpecified")}
                        </pre>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function ContentComparison({
  label,
  baseline,
  candidate,
}: {
  label: string;
  baseline: TextContent;
  candidate: TextContent;
}) {
  const { t } = useI18n();
  if (
    baseline.error === null &&
    candidate.error === null &&
    baseline.text === candidate.text
  ) {
    return null;
  }
  return (
    <div className="revision-content-row">
      <span>{label}</span>
      <div>
        <pre>{displayText(baseline, t)}</pre>
        <pre>{displayText(candidate, t)}</pre>
      </div>
    </div>
  );
}

async function loadContents(item: DatasetItem | null): Promise<ContentSide> {
  if (item === null) {
    return {
      input: { text: null, error: null },
      baselineOutput: { text: null, error: null },
      expectedOutput: { text: null, error: null },
    };
  }
  const [input, baselineOutput, expectedOutput] = await Promise.all([
    loadText(item.inputContentRef),
    loadText(item.baselineOutputContentRef),
    loadText(item.expectedOutputContentRef),
  ]);
  return { input, baselineOutput, expectedOutput };
}

async function loadText(contentId: string | null): Promise<TextContent> {
  if (contentId === null) {
    return { text: null, error: null };
  }
  try {
    return { text: await fetchContentText(contentId), error: null };
  } catch (error) {
    return {
      text: null,
      error: message(error, "Content unavailable"),
    };
  }
}

function displayText(
  content: TextContent,
  t: ReturnType<typeof useI18n>["t"],
): string {
  if (content.error !== null) {
    return content.error;
  }
  return content.text ?? t("datasets.notPresent");
}

function changeLabel(
  change: DatasetRevisionChangeKind,
  t: ReturnType<typeof useI18n>["t"],
): string {
  switch (change) {
    case "case_metadata":
      return t("datasets.change.caseMetadata");
    case "input_content":
      return t("datasets.change.input");
    case "baseline_output":
      return t("datasets.change.baselineOutput");
    case "expected_output":
      return t("datasets.change.expectedOutput");
    case "expected_behavior":
      return t("datasets.change.expectedBehavior");
    case "tags":
      return t("datasets.change.tags");
  }
}

function message(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}
