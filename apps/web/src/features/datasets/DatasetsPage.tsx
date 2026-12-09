import {
  ArrowLeft,
  ChevronRight,
  CopyPlus,
  Database,
  FlaskConical,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";

import type {
  DatasetDetail,
  DatasetItem,
  DatasetRevisionDetail,
  DatasetSummary,
} from "@runprism/contracts";

import { fetchContentText } from "../../shared/content.js";
import { DatasetItemPreview } from "./DatasetItemPreview.js";
import { DatasetRevisionDiffPanel } from "./DatasetRevisionDiffPanel.js";
import {
  createDataset,
  createDatasetRevision,
  fetchDataset,
  fetchDatasetRevision,
  fetchDatasets,
} from "./api.js";
import { useI18n, type TranslationKey } from "../../i18n.js";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ErrorAlert } from "@/components/ui/error-alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { SelectControl } from "@/components/ui/field";
import { TooltipHint } from "@/components/ui/tooltip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  TablePagination,
  useTablePagination,
} from "@/components/ui/table-pagination";

interface RevisionDraft {
  sourceRevisionItemId?: string;
  traceId: string;
  caseId: string;
  expectedOutput: string;
  expectedBehavior: string;
  tags: string[];
}

const EMPTY_ITEM: RevisionDraft = {
  traceId: "",
  caseId: "",
  expectedOutput: "",
  expectedBehavior: "",
  tags: [],
};

export interface DatasetSelection {
  datasetId: string;
  revisionId?: string;
  itemId?: string;
}

export function DatasetsPage({
  canManage,
  initialSelection = null,
  onEvaluateRevision,
}: {
  canManage: boolean;
  initialSelection?: DatasetSelection | null;
  onEvaluateRevision?: (selection: {
    datasetId: string;
    revisionId: string;
  }) => void;
}) {
  const { locale, t } = useI18n();
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialSelection?.datasetId ?? null,
  );
  const [detail, setDetail] = useState<DatasetDetail | null>(null);
  const [revision, setRevision] =
    useState<DatasetRevisionDetail | null>(null);
  const [selectedRevisionId, setSelectedRevisionId] = useState<string | null>(
    initialSelection?.revisionId ?? null,
  );
  const [selectedItemId, setSelectedItemId] = useState<string | null>(
    initialSelection?.itemId ?? null,
  );
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [metadataJson, setMetadataJson] = useState("{}");
  const [metadataError, setMetadataError] = useState<string | null>(null);
  const [inputSchemaEnabled, setInputSchemaEnabled] = useState(false);
  const [inputSchemaJson, setInputSchemaJson] = useState("{}");
  const [inputSchemaError, setInputSchemaError] = useState<string | null>(null);
  const [expectedSchemaEnabled, setExpectedSchemaEnabled] = useState(false);
  const [expectedSchemaJson, setExpectedSchemaJson] = useState("{}");
  const [expectedSchemaError, setExpectedSchemaError] =
    useState<string | null>(null);
  const [note, setNote] = useState("");
  const [revisionBaseId, setRevisionBaseId] = useState<string | null>(null);
  const [items, setItems] = useState<RevisionDraft[]>([{ ...EMPTY_ITEM }]);
  const [loading, setLoading] = useState(true);
  const [revisionLoading, setRevisionLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [seedingRevision, setSeedingRevision] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [datasetSearch, setDatasetSearch] = useState("");
  const [showCreateDataset, setShowCreateDataset] = useState(false);
  const [showRevisionForm, setShowRevisionForm] = useState(false);
  const [caseSearch, setCaseSearch] = useState("");
  const [selectedDatasetIds, setSelectedDatasetIds] = useState<Set<string>>(
    () => new Set(),
  );

  const loadList = async (preferredId?: string) => {
    setLoading(true);
    try {
      const next = await fetchDatasets();
      setDatasets(next);
      const nextSelected =
        preferredId ??
        (selectedId !== null &&
        next.some((dataset) => dataset.datasetId === selectedId)
          ? selectedId
          : null);
      setSelectedId(nextSelected);
      setError(null);
    } catch (loadError) {
      setError(message(loadError, "Unable to load datasets"));
    } finally {
      setLoading(false);
    }
  };

  const loadRevision = async (datasetId: string, revisionId: string) => {
    setRevisionLoading(true);
    try {
      const nextRevision = await fetchDatasetRevision(datasetId, revisionId);
      setRevision(nextRevision);
      setSelectedRevisionId(nextRevision.revisionId);
      setSelectedItemId((current) =>
        current !== null &&
        nextRevision.items.some((item) => item.itemId === current)
          ? current
          : null,
      );
      setError(null);
    } catch (loadError) {
      setRevision(null);
      setSelectedItemId(null);
      setError(message(loadError, "Unable to load dataset revision"));
    } finally {
      setRevisionLoading(false);
    }
  };

  const loadDetail = async (
    datasetId: string,
    preferredRevisionId?: string,
  ) => {
    try {
      const nextDetail = await fetchDataset(datasetId);
      setDetail(nextDetail);
      const nextRevision =
        nextDetail.revisions.find(
          (candidate) =>
            candidate.revisionId ===
            (preferredRevisionId ?? selectedRevisionId),
        ) ?? nextDetail.revisions[0];
      if (nextRevision === undefined) {
        setRevision(null);
        setSelectedRevisionId(null);
        setSelectedItemId(null);
        return;
      }
      await loadRevision(
        datasetId,
        nextRevision.revisionId,
      );
      setError(null);
    } catch (loadError) {
      setDetail(null);
      setRevision(null);
      setError(message(loadError, "Unable to load dataset"));
    }
  };

  useEffect(() => {
    void loadList();
  }, []);

  useEffect(() => {
    setSelectedDatasetIds(new Set());
  }, [datasetSearch]);

  useEffect(() => {
    if (selectedId !== null) {
      void loadDetail(selectedId);
    } else {
      setDetail(null);
      setRevision(null);
    }
  }, [selectedId]);

  const submitDataset = async (event: React.FormEvent) => {
    event.preventDefault();
    const metadata = parseMetadata(metadataJson);
    if (metadata === null) {
      setMetadataError(t("datasets.metadataInvalid"));
      return;
    }
    const inputSchema = inputSchemaEnabled
      ? parseJsonObject(inputSchemaJson)
      : null;
    if (inputSchemaEnabled && inputSchema === null) {
      setInputSchemaError(t("datasets.schemaInvalid"));
      return;
    }
    const expectedOutputSchema = expectedSchemaEnabled
      ? parseJsonObject(expectedSchemaJson)
      : null;
    if (expectedSchemaEnabled && expectedOutputSchema === null) {
      setExpectedSchemaError(t("datasets.schemaInvalid"));
      return;
    }
    setMetadataError(null);
    setInputSchemaError(null);
    setExpectedSchemaError(null);
    setSubmitting(true);
    try {
      const created = await createDataset({
        name,
        description,
        metadata,
        ...(inputSchema === null ? {} : { inputSchema }),
        ...(expectedOutputSchema === null
          ? {}
          : { expectedOutputSchema }),
      });
      setName("");
      setDescription("");
      setMetadataJson("{}");
      setInputSchemaEnabled(false);
      setInputSchemaJson("{}");
      setExpectedSchemaEnabled(false);
      setExpectedSchemaJson("{}");
      setShowCreateDataset(false);
      await loadList(created.datasetId);
    } catch (submitError) {
      setError(message(submitError, "Unable to create dataset"));
    } finally {
      setSubmitting(false);
    }
  };

  const submitRevision = async (event: React.FormEvent) => {
    event.preventDefault();
    if (selectedId === null) {
      return;
    }
    setSubmitting(true);
    try {
      const created = await createDatasetRevision(selectedId, {
        ...(revisionBaseId === null
          ? {}
          : { baseRevisionId: revisionBaseId }),
        note,
        items: items.map((item) => ({
          ...(item.sourceRevisionItemId === undefined
            ? { traceId: item.traceId }
            : { sourceRevisionItemId: item.sourceRevisionItemId }),
          ...(item.caseId.trim() === ""
            ? {}
            : { caseId: item.caseId }),
          ...(item.expectedOutput.trim() === ""
            ? {}
            : { expectedOutput: item.expectedOutput }),
          ...(item.expectedBehavior.trim() === ""
            ? {}
            : { expectedBehavior: item.expectedBehavior }),
          tags: item.tags,
        })),
      });
      setNote("");
      setRevisionBaseId(null);
      setItems([{ ...EMPTY_ITEM }]);
      setShowRevisionForm(false);
      await loadList(selectedId);
      await loadDetail(selectedId, created.revisionId);
    } catch (submitError) {
      setError(message(submitError, "Unable to create dataset revision"));
    } finally {
      setSubmitting(false);
    }
  };

  const updateItem = (index: number, patch: Partial<RevisionDraft>) => {
    setItems((current) =>
      current.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...patch } : item,
      ),
    );
  };

  const seedFromRevision = async () => {
    if (revision === null) {
      return;
    }
    setSeedingRevision(true);
    try {
      const drafts = await Promise.all(
        revision.items.map(async (item): Promise<RevisionDraft> => ({
          sourceRevisionItemId: item.itemId,
          traceId: item.sourceTraceId,
          caseId: item.caseId,
          expectedOutput:
            item.expectedOutputContentRef === null
              ? ""
              : await fetchContentText(item.expectedOutputContentRef),
          expectedBehavior: item.expectedBehavior ?? "",
          tags: item.tags,
        })),
      );
      setItems(drafts);
      setRevisionBaseId(revision.revisionId);
      setNote(t("datasets.derivedNote", { revision: revision.revision }));
      setShowRevisionForm(true);
      setError(null);
    } catch (seedError) {
      setError(
        message(seedError, "Unable to prepare the next dataset revision"),
      );
    } finally {
      setSeedingRevision(false);
    }
  };

  const selectedItem =
    revision?.items.find((item) => item.itemId === selectedItemId) ?? null;
  const filteredDatasets = datasets.filter((dataset) =>
    matchesDatasetSearch(dataset, datasetSearch),
  );
  const selectedDatasets = filteredDatasets.filter((dataset) =>
    selectedDatasetIds.has(dataset.datasetId),
  );
  const allDatasetsSelected =
    filteredDatasets.length > 0 &&
    filteredDatasets.every((dataset) =>
      selectedDatasetIds.has(dataset.datasetId),
    );
  const filteredCaseItems = (revision?.items ?? []).filter((item) =>
    matchesCaseSearch(item, caseSearch),
  );
  const datasetPagination = useTablePagination(filteredDatasets.length, {
    resetKey: datasetSearch,
  });
  const casePagination = useTablePagination(filteredCaseItems.length, {
    resetKey: `${selectedRevisionId}:${caseSearch}`,
  });
  const pageDatasets = filteredDatasets.slice(
    datasetPagination.startIndex,
    datasetPagination.endIndex,
  );
  const pageCaseItems = filteredCaseItems.slice(
    casePagination.startIndex,
    casePagination.endIndex,
  );

  const toggleDataset = (datasetId: string, selected: boolean) => {
    setSelectedDatasetIds((current) => {
      const next = new Set(current);
      if (selected) {
        next.add(datasetId);
      } else {
        next.delete(datasetId);
      }
      return next;
    });
  };

  const toggleAllDatasets = (selected: boolean) => {
    setSelectedDatasetIds(
      selected
        ? new Set(
            filteredDatasets.map((dataset) => dataset.datasetId),
          )
        : new Set(),
    );
  };

  return (
    <div className="page">
      {selectedId === null ? (
        <div className="page-actions-only">
          <div className="page-heading-actions">
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={() => void loadList()}
              disabled={loading}
            >
              <RefreshCw size={14} />
              {loading ? t("datasets.refresh") : t("common.refresh")}
            </Button>
            {canManage ? (
              <Button
                size="sm"
                type="button"
                onClick={() => {
                  setName("");
                  setDescription("");
                  setMetadataJson("{}");
                  setMetadataError(null);
                  setInputSchemaEnabled(false);
                  setInputSchemaJson("{}");
                  setInputSchemaError(null);
                  setExpectedSchemaEnabled(false);
                  setExpectedSchemaJson("{}");
                  setExpectedSchemaError(null);
                  setShowCreateDataset(true);
                }}
              >
                <Plus size={14} />
                {t("datasets.new")}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {error === null ? null : (
        <ErrorAlert message={error} />
      )}

      {selectedId === null ? (
        <section className="entity-directory-shell dataset-directory">
          <div className="entity-directory-toolbar">
            <label className="search-field">
              <Search size={15} />
              <Input
                className="h-full border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
                type="search"
                value={datasetSearch}
                onChange={(event) => setDatasetSearch(event.target.value)}
                placeholder={t("datasets.searchPlaceholder")}
                aria-label={t("datasets.searchPlaceholder")}
              />
            </label>
            <span>
              {selectedDatasets.length > 0
                ? `${t("datasets.selectedCount", {
                    count: selectedDatasets.length,
                  })} · ${t("datasets.resultCount", {
                    count: filteredDatasets.length,
                  })}`
                : t("datasets.resultCount", {
                    count: filteredDatasets.length,
                  })}
            </span>
          </div>
          {loading && datasets.length === 0 ? (
            <div className="detail-loading">{t("common.loading")}</div>
          ) : filteredDatasets.length === 0 ? (
            <Empty className="rounded-none border-0">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Database />
                </EmptyMedia>
                <EmptyTitle>{t("datasets.none")}</EmptyTitle>
                <EmptyDescription>
                  {t("datasets.stableInputs")}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <>
            <Table className="console-table dataset-table">
              <TableHeader>
                <TableRow>
                  <TableHead className="dataset-select-cell">
                    <Checkbox
                      checked={allDatasetsSelected}
                      onCheckedChange={(checked) =>
                        toggleAllDatasets(checked === true)
                      }
                      aria-label={t("datasets.selectAll")}
                      disabled={filteredDatasets.length === 0}
                    />
                  </TableHead>
                  <TableHead>{t("datasets.name")}</TableHead>
                  <TableHead>{t("datasets.descriptionLabel")}</TableHead>
                  <TableHead>{t("datasets.latestRevision")}</TableHead>
                  <TableHead>{t("datasets.selectedCases")}</TableHead>
                  <TableHead>{t("datasets.createdBy")}</TableHead>
                  <TableHead>{t("datasets.updatedAt")}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageDatasets.map((dataset) => (
                  <TableRow
                    className={
                      selectedDatasetIds.has(dataset.datasetId)
                        ? "selected"
                        : ""
                    }
                    key={dataset.datasetId}
                  >
                    <TableCell className="dataset-select-cell">
                      <Checkbox
                        checked={selectedDatasetIds.has(dataset.datasetId)}
                        onCheckedChange={(checked) =>
                          toggleDataset(
                            dataset.datasetId,
                            checked === true,
                          )
                        }
                        aria-label={t("datasets.selectOne", {
                          name: dataset.name,
                        })}
                      />
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="link"
                        className="dataset-table-name"
                        type="button"
                        onClick={() => {
                          setSelectedId(dataset.datasetId);
                          setSelectedItemId(null);
                          setItems([{ ...EMPTY_ITEM }]);
                          setRevisionBaseId(null);
                          setNote("");
                          setShowRevisionForm(false);
                        }}
                      >
                        <strong>{dataset.name}</strong>
                      </Button>
                    </TableCell>
                    <TableCell className="dataset-table-description">
                      {dataset.description ?? t("datasets.noDescription")}
                    </TableCell>
                    <TableCell>
                      {dataset.latestRevision === null
                        ? t("datasets.noRevision")
                        : t("datasets.revision", {
                            revision: dataset.latestRevision,
                          })}
                    </TableCell>
                    <TableCell>{dataset.itemCount}</TableCell>
                    <TableCell>{dataset.createdBy}</TableCell>
                    <TableCell>
                      {new Date(dataset.updatedAt).toLocaleDateString(locale)}
                    </TableCell>
                    <TableCell>
                      <TooltipHint content={t("datasets.open")}>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          type="button"
                          aria-label={t("datasets.open")}
                          onClick={() => {
                            setSelectedId(dataset.datasetId);
                            setSelectedItemId(null);
                            setShowRevisionForm(false);
                          }}
                        >
                          <ChevronRight size={14} />
                        </Button>
                      </TooltipHint>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <TablePagination
              pageIndex={datasetPagination.pageIndex}
              pageCount={datasetPagination.pageCount}
              pageSize={datasetPagination.pageSize}
              totalItems={filteredDatasets.length}
              onPageChange={datasetPagination.setPageIndex}
              onPageSizeChange={datasetPagination.setPageSize}
            />
            </>
          )}
        </section>
      ) : detail === null ? (
        <div className="detail-loading">{t("common.loading")}</div>
      ) : selectedItem !== null ? (
        <div className="dataset-case-detail-page">
          <div className="dataset-detail-topbar">
            <Button
              variant="ghost"
              size="sm"
              type="button"
              onClick={() => setSelectedItemId(null)}
            >
              <ArrowLeft size={14} />
              {t("datasets.backToCases")}
            </Button>
            <span>{detail.name}</span>
          </div>
          <DatasetItemPreview item={selectedItem} />
        </div>
      ) : (
        <div className="dataset-detail-page">
          <div className="dataset-workbench-header">
            <div className="dataset-workbench-title">
              <TooltipHint content={t("datasets.back")}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  type="button"
                  aria-label={t("datasets.back")}
                  onClick={() => {
                    setSelectedId(null);
                    setDetail(null);
                    setRevision(null);
                    setSelectedRevisionId(null);
                    setSelectedItemId(null);
                    setShowRevisionForm(false);
                  }}
                >
                  <ArrowLeft size={15} />
                </Button>
              </TooltipHint>
              <Database size={18} />
              <div>
                <h1>{detail.name}</h1>
                <p>{detail.description ?? t("datasets.noDescription")}</p>
              </div>
            </div>
            <div className="dataset-workbench-actions">
              <SelectControl
                className="dataset-revision-select"
                value={selectedRevisionId ?? ""}
                ariaLabel={t("datasets.revisionHistory")}
                onValueChange={(revisionId) => {
                  if (revisionId !== "") {
                    setSelectedItemId(null);
                    if (
                      items.some(
                        (item) => item.sourceRevisionItemId !== undefined,
                      )
                    ) {
                      setItems([{ ...EMPTY_ITEM }]);
                      setRevisionBaseId(null);
                      setNote("");
                    }
                    void loadRevision(detail.datasetId, revisionId);
                  }
                }}
                disabled={detail.revisions.length === 0 || revisionLoading}
                options={detail.revisions.map((candidate) => ({
                  value: candidate.revisionId,
                  label: t("datasets.revisionSummary", {
                    revision: candidate.revision,
                    count: candidate.itemCount,
                  }),
                }))}
              />
              {revision === null ? null : (
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  onClick={() => void seedFromRevision()}
                  disabled={
                    revision.items.length === 0 ||
                    revisionLoading ||
                    seedingRevision
                  }
                >
                  <CopyPlus size={13} />
                  {seedingRevision
                    ? t("datasets.preparing")
                    : t("datasets.useNext")}
                </Button>
              )}
              {canManage ? (
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  onClick={() => setShowRevisionForm((current) => !current)}
                >
                  <Plus size={14} />
                  {showRevisionForm
                    ? t("datasets.hideRevisionForm")
                    : t("datasets.createRevision")}
                </Button>
              ) : null}
              {onEvaluateRevision === undefined ||
              selectedRevisionId === null ? null : (
                <Button
                  size="sm"
                  type="button"
                  onClick={() =>
                    onEvaluateRevision({
                      datasetId: detail.datasetId,
                      revisionId: selectedRevisionId,
                    })
                  }
                >
                  <FlaskConical size={13} />
                  {t("datasets.evaluateRevision")}
                </Button>
              )}
            </div>
          </div>

          <div className="dataset-workbench-tabs">
            <span className="active">{t("datasets.itemsTab")}</span>
            <span>
              {revision === null
                ? t("datasets.noRevision")
                : t("datasets.revisionSummary", {
                    revision: revision.revision,
                    count: revision.items.length,
                  })}
            </span>
          </div>

          {detail.revisions.length < 2 ? null : (
            <DatasetRevisionDiffPanel
              datasetId={detail.datasetId}
              revisions={detail.revisions}
            />
          )}

          {canManage && showRevisionForm ? (
            <form
              className="entity-form revision-form dataset-revision-form"
              onSubmit={submitRevision}
            >
              <div className="form-heading">
                <strong>{t("datasets.createRevision")}</strong>
                <small>
                  {revisionBaseId === null
                    ? t("datasets.sealedRequirement")
                    : t("datasets.derivedRequirement")}
                </small>
              </div>
              <Field label={t("datasets.note")}>
                <Input
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  placeholder={t("datasets.notePlaceholder")}
                />
              </Field>
              <div className="revision-items">
                {items.map((item, index) => (
                  <div className="revision-item" key={index}>
                    <div className="revision-item-heading">
                      <strong>
                        {t("datasets.case", { count: index + 1 })}
                      </strong>
                      {items.length > 1 ? (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          type="button"
                          aria-label={t("datasets.removeCase", {
                            count: index + 1,
                          })}
                          onClick={() =>
                            setItems((current) =>
                              current.filter(
                                (_entry, itemIndex) => itemIndex !== index,
                              ),
                            )
                          }
                        >
                          <Trash2 size={14} />
                        </Button>
                      ) : null}
                    </div>
                    <div className="revision-item-grid">
                      <Field label={t("datasets.traceId")}>
                        <Input
                          value={item.traceId}
                          onChange={(event) =>
                            updateItem(index, {
                              traceId: event.target.value,
                            })
                          }
                          required={item.sourceRevisionItemId === undefined}
                          disabled={item.sourceRevisionItemId !== undefined}
                        />
                      </Field>
                      <Field label={t("datasets.caseId")}>
                        <Input
                          value={item.caseId}
                          onChange={(event) =>
                            updateItem(index, {
                              caseId: event.target.value,
                            })
                          }
                          placeholder={t("datasets.casePlaceholder")}
                        />
                      </Field>
                      <Field label={t("datasets.expectedOutput")}>
                        <Textarea
                          value={item.expectedOutput}
                          onChange={(event) =>
                            updateItem(index, {
                              expectedOutput: event.target.value,
                            })
                          }
                          rows={2}
                        />
                      </Field>
                      <Field label={t("datasets.expectedBehavior")}>
                        <Textarea
                          value={item.expectedBehavior}
                          onChange={(event) =>
                            updateItem(index, {
                              expectedBehavior: event.target.value,
                            })
                          }
                          rows={2}
                        />
                      </Field>
                    </div>
                  </div>
                ))}
              </div>
              <div className="form-actions">
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  onClick={() =>
                    setItems((current) => [...current, { ...EMPTY_ITEM }])
                  }
                >
                  <Plus size={14} />
                  {t("datasets.addCase")}
                </Button>
                <Button
                  size="sm"
                  type="submit"
                  disabled={
                    submitting ||
                    items.some((item) => item.traceId.trim() === "")
                  }
                >
                  {t("datasets.createVersion")}
                </Button>
              </div>
            </form>
          ) : null}

          <section className="entity-directory-shell dataset-items-shell">
            {revision === null ? (
              <div className="entity-empty">
                <Database size={22} />
                <strong>{t("datasets.noRevision")}</strong>
                <span>{t("datasets.addSealed")}</span>
              </div>
            ) : (
              <>
                <div className="entity-directory-toolbar dataset-case-toolbar">
                  <label className="search-field">
                    <Search size={15} />
                    <Input
                      className="h-full border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
                      type="search"
                      value={caseSearch}
                      onChange={(event) => setCaseSearch(event.target.value)}
                      placeholder={t("datasets.searchCases")}
                      aria-label={t("datasets.searchCases")}
                    />
                  </label>
                  <span>
                    {t("datasets.filteredCases", {
                      filtered: filteredCaseItems.length,
                      total: revision.items.length,
                    })}
                  </span>
                </div>
                {filteredCaseItems.length === 0 ? (
                  <div className="entity-empty">
                    <Search size={22} />
                    <strong>{t("datasets.noMatchingCases")}</strong>
                    <span>{t("datasets.noMatchingCasesHelp")}</span>
                  </div>
                ) : (
                  <>
                  <Table className="console-table dataset-items-table">
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("datasets.caseId")}</TableHead>
                        <TableHead>{t("datasets.source")}</TableHead>
                        <TableHead>{t("datasets.status")}</TableHead>
                        <TableHead>{t("datasets.createdAt")}</TableHead>
                        <TableHead>{t("datasets.input")}</TableHead>
                        <TableHead>{t("datasets.expectedOutput")}</TableHead>
                        <TableHead>{t("datasets.metadataColumn")}</TableHead>
                        <TableHead />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pageCaseItems.map((item) => (
                        <DatasetCaseRow
                          item={item}
                          key={item.itemId}
                          locale={locale}
                          onSelect={() => setSelectedItemId(item.itemId)}
                        />
                      ))}
                    </TableBody>
                  </Table>
                  <TablePagination
                    pageIndex={casePagination.pageIndex}
                    pageCount={casePagination.pageCount}
                    pageSize={casePagination.pageSize}
                    totalItems={filteredCaseItems.length}
                    onPageChange={casePagination.setPageIndex}
                    onPageSizeChange={casePagination.setPageSize}
                  />
                  </>
                )}
              </>
            )}
          </section>

        </div>
      )}

      {showCreateDataset && canManage ? (
        <Dialog
          open
          onOpenChange={(open) => !open && setShowCreateDataset(false)}
        >
          <DialogContent className="dataset-create-dialog sm:max-w-[520px]">
            <DialogHeader>
              <DialogTitle>{t("datasets.new")}</DialogTitle>
              <DialogDescription>{t("datasets.newHelp")}</DialogDescription>
            </DialogHeader>
            <form className="entity-form" onSubmit={submitDataset}>
              <Field label={t("datasets.name")}>
                <Input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  required
                  maxLength={120}
                />
              </Field>
              <Field label={t("datasets.descriptionLabel")}>
                <Textarea
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  maxLength={2000}
                  rows={3}
                />
              </Field>
              <Field label={t("datasets.metadata")}>
                <Textarea
                  aria-invalid={metadataError !== null}
                  className="min-h-24 font-mono text-compact"
                  value={metadataJson}
                  onChange={(event) => {
                    setMetadataJson(event.target.value);
                    setMetadataError(null);
                  }}
                  rows={4}
                />
                <small
                  className={
                    metadataError === null
                      ? "field-help"
                      : "field-help field-help-error"
                  }
                >
                  {metadataError ?? t("datasets.metadataHelp")}
                </small>
              </Field>
              <div className="dataset-schema-field">
                <label className="dataset-schema-toggle">
                  <Checkbox
                    checked={inputSchemaEnabled}
                    onCheckedChange={(checked) =>
                      setInputSchemaEnabled(checked === true)
                    }
                  />
                  <span>
                    <strong>{t("datasets.inputSchema")}</strong>
                    <small>{t("datasets.inputSchemaHelp")}</small>
                  </span>
                </label>
                {inputSchemaEnabled ? (
                  <>
                    <Textarea
                      aria-invalid={inputSchemaError !== null}
                      className="min-h-24 font-mono text-compact"
                      value={inputSchemaJson}
                      onChange={(event) => {
                        setInputSchemaJson(event.target.value);
                        setInputSchemaError(null);
                      }}
                      rows={4}
                    />
                    {inputSchemaError === null ? null : (
                      <small className="field-help field-help-error">
                        {inputSchemaError}
                      </small>
                    )}
                  </>
                ) : null}
              </div>
              <div className="dataset-schema-field">
                <label className="dataset-schema-toggle">
                  <Checkbox
                    checked={expectedSchemaEnabled}
                    onCheckedChange={(checked) =>
                      setExpectedSchemaEnabled(checked === true)
                    }
                  />
                  <span>
                    <strong>{t("datasets.expectedOutputSchema")}</strong>
                    <small>{t("datasets.expectedOutputSchemaHelp")}</small>
                  </span>
                </label>
                {expectedSchemaEnabled ? (
                  <>
                    <Textarea
                      aria-invalid={expectedSchemaError !== null}
                      className="min-h-24 font-mono text-compact"
                      value={expectedSchemaJson}
                      onChange={(event) => {
                        setExpectedSchemaJson(event.target.value);
                        setExpectedSchemaError(null);
                      }}
                      rows={4}
                    />
                    {expectedSchemaError === null ? null : (
                      <small className="field-help field-help-error">
                        {expectedSchemaError}
                      </small>
                    )}
                  </>
                ) : null}
              </div>
              <div className="form-actions">
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  onClick={() => setShowCreateDataset(false)}
                  disabled={submitting}
                >
                  {t("common.close")}
                </Button>
                <Button
                  size="sm"
                  type="submit"
                  disabled={submitting || name.trim() === ""}
                >
                  <Plus size={14} />
                  {t("datasets.create")}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

function DatasetCaseRow({
  item,
  locale,
  onSelect,
}: {
  item: DatasetItem;
  locale: "en" | "zh-CN";
  onSelect: () => void;
}) {
  const { t } = useI18n();
  const [input, setInput] = useState<string | null>(null);
  const [expected, setExpected] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetchContentText(item.inputContentRef),
      item.expectedOutputContentRef === null
        ? Promise.resolve(null)
        : fetchContentText(item.expectedOutputContentRef),
    ])
      .then(([nextInput, nextExpected]) => {
        if (active) {
          setInput(nextInput);
          setExpected(nextExpected);
        }
      })
      .catch(() => {
        if (active) {
          setInput(null);
          setExpected(null);
        }
      })
      .finally(() => {
        if (active) {
          setLoaded(true);
        }
      });
    return () => {
      active = false;
    };
  }, [
    item.expectedOutputContentRef,
    item.inputContentRef,
  ]);

  return (
    <TableRow>
      <TableCell>
        <Button
          variant="link"
          className="dataset-item-name"
          type="button"
          onClick={onSelect}
        >
          {item.caseId}
        </Button>
      </TableCell>
      <TableCell>
        <span className="dataset-case-source">
          <strong>{item.appName ?? t("datasets.unknownApp")}</strong>
          <small>{item.promptVersion ?? t("datasets.noPrompt")}</small>
        </span>
      </TableCell>
      <TableCell>
        <Badge
          variant="outline"
          className={`dataset-case-status ${item.runStatus ?? "unknown"}`}
        >
          {item.runStatus === null
            ? t("common.unknown")
            : t(`traceStatus.${item.runStatus}` as TranslationKey)}
        </Badge>
      </TableCell>
      <TableCell>
        {item.sourceStartedAt === null
          ? "—"
          : new Date(item.sourceStartedAt).toLocaleString(locale, {
              month: "short",
              day: "2-digit",
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
            })}
      </TableCell>
      <TableCell>
        <pre className="dataset-case-preview">
          {loaded
            ? input ?? t("datasets.contentUnavailable")
            : t("datasets.loadingContent")}
        </pre>
      </TableCell>
      <TableCell>
        <pre className="dataset-case-preview">
          {!loaded
            ? t("datasets.loadingContent")
            : expected ??
              item.expectedBehavior ??
              t("datasets.behaviorOnly")}
        </pre>
      </TableCell>
      <TableCell>
        <span className="dataset-case-metadata">
          {item.tags.length === 0 ? (
            <span>{t("datasets.noTags")}</span>
          ) : (
            item.tags.slice(0, 4).map((tag) => (
              <span key={tag}>{tag}</span>
            ))
          )}
        </span>
      </TableCell>
      <TableCell>
        <TooltipHint content={t("datasets.previewCase")}>
          <Button
            variant="ghost"
            size="icon-xs"
            type="button"
            aria-label={t("datasets.previewCase")}
            onClick={onSelect}
          >
            <ChevronRight size={14} />
          </Button>
        </TooltipHint>
      </TableCell>
    </TableRow>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="grid min-w-0 gap-1.5">
      <span className="type-label text-muted-foreground">
        {label}
      </span>
      {children}
    </label>
  );
}

function matchesDatasetSearch(
  dataset: DatasetSummary,
  search: string,
): boolean {
  const query = search.trim().toLowerCase();
  if (query === "") {
    return true;
  }
  return [dataset.name, dataset.description, dataset.createdBy]
    .filter((value): value is string => value !== null)
    .some((value) => value.toLowerCase().includes(query));
}

function matchesCaseSearch(item: DatasetItem, search: string): boolean {
  const query = search.trim().toLowerCase();
  if (query === "") {
    return true;
  }
  return [
    item.caseId,
    item.sourceTraceId,
    item.appName,
    item.promptVersion,
    item.taskType,
    item.model,
    item.environment,
    item.runStatus,
    ...item.tags,
  ]
    .filter((value): value is string => value !== null)
    .some((value) => value.toLowerCase().includes(query));
}

function parseMetadata(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value.trim() === "" ? "{}" : value);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed) ||
      new TextEncoder().encode(JSON.stringify(parsed)).length > 16_384
    ) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function parseJsonObject(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value.trim() === "" ? "{}" : value);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed) ||
      new TextEncoder().encode(JSON.stringify(parsed)).length > 32_768
    ) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function message(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}
