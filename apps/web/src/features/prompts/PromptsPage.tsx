import {
  Braces,
  Plus,
  RefreshCw,
  Search,
  Settings2,
} from "lucide-react";
import { useEffect, useState } from "react";

import type {
  PromptRegistryResponse,
  PromptVersionSummary,
} from "@runprism/contracts";

import { PromptMetadataDialog } from "./PromptMetadataDialog.js";
import { createPromptVersion, fetchPromptRegistry } from "./api.js";
import { useI18n } from "../../i18n.js";
import { withProjectContext } from "../../shared/console-url.js";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
import { Input } from "@/components/ui/input";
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
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { TooltipHint } from "@/components/ui/tooltip";

type PromptRegistryView = "registered" | "observed";

export function PromptsPage({
  canManage,
  onOpenPrompt,
}: {
  canManage: boolean;
  onOpenPrompt: (promptVersion: string) => void;
}) {
  const { locale, t } = useI18n();
  const [registry, setRegistry] = useState<PromptRegistryResponse | null>(null);
  const [search, setSearch] = useState("");
  const [promptVersion, setPromptVersion] = useState("");
  const [name, setName] = useState("");
  const [owner, setOwner] = useState("");
  const [description, setDescription] = useState("");
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [managedPrompt, setManagedPrompt] = useState<string | null>(null);
  const [view, setView] = useState<PromptRegistryView>("registered");
  const [showRegister, setShowRegister] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      setRegistry(await fetchPromptRegistry());
      setError(null);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Unable to load prompt registry",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const register = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    try {
      await createPromptVersion({
        promptVersion,
        ...(name.trim() === "" ? {} : { name: name.trim() }),
        ...(owner.trim() === "" ? {} : { owner: owner.trim() }),
        ...(description.trim() === ""
          ? {}
          : { description: description.trim() }),
        ...(content.trim() === "" ? {} : { content }),
      });
      setPromptVersion("");
      setName("");
      setOwner("");
      setDescription("");
      setContent("");
      setShowRegister(false);
      await load();
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : "Unable to register prompt version",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const entries = (registry?.entries ?? []).filter((entry) =>
    matchesSearch(entry, search),
  );
  const unregistered = (registry?.observedUnregistered ?? []).filter(
    (entry) =>
      search.trim() === "" ||
      entry.promptVersion.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const entryPagination = useTablePagination(entries.length, {
    resetKey: search,
  });
  const unregisteredPagination = useTablePagination(unregistered.length, {
    resetKey: search,
  });
  const pageEntries = entries.slice(
    entryPagination.startIndex,
    entryPagination.endIndex,
  );
  const pageUnregistered = unregistered.slice(
    unregisteredPagination.startIndex,
    unregisteredPagination.endIndex,
  );
  const openRegistration = (observedVersion?: string) => {
    setPromptVersion(observedVersion ?? "");
    setName(observedVersion ?? "");
    setOwner("");
    setDescription("");
    setContent("");
    setError(null);
    setShowRegister(true);
  };

  return (
    <div className="page prompts-page">
      <div className="page-actions-only">
        <div className="page-heading-actions">
          <Button
            variant="outline"
            size="sm"
            type="button"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw size={14} />
            {loading ? t("prompts.refresh") : t("common.refresh")}
          </Button>
          {canManage ? (
            <Button
              size="sm"
              type="button"
              onClick={() => openRegistration()}
            >
              <Plus size={14} />
              {t("prompts.register")}
            </Button>
          ) : null}
        </div>
      </div>

      {error === null ? null : (
        <ErrorAlert message={error} />
      )}

      <section className="entity-directory-shell prompt-directory-shell">
        <div className="entity-directory-toolbar">
          <label className="search-field">
            <Search size={15} />
            <Input
              className="h-full border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("prompts.searchPlaceholder")}
              aria-label={t("prompts.search")}
            />
          </label>
          <ToggleGroup
            type="single"
            size="sm"
            variant="outline"
            value={view}
            onValueChange={(value) => {
              if (value !== "") {
                setView(value as PromptRegistryView);
              }
            }}
          >
            <ToggleGroupItem value="registered">
              {t("prompts.registeredTab")}
              <span>{entries.length}</span>
            </ToggleGroupItem>
            <ToggleGroupItem value="observed">
              {t("prompts.observedTab")}
              <span>{unregistered.length}</span>
            </ToggleGroupItem>
          </ToggleGroup>
          <span>
            {view === "registered"
              ? t("prompts.registeredCount", { count: entries.length })
              : t("prompts.observedCount", { count: unregistered.length })}
          </span>
        </div>

        {loading && registry === null ? (
          <div className="detail-loading">{t("prompts.loading")}</div>
        ) : view === "registered" ? (
          entries.length === 0 ? (
            <Empty className="rounded-none border-0">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Braces />
                </EmptyMedia>
                <EmptyTitle>{t("prompts.noneTitle")}</EmptyTitle>
                <EmptyDescription>{t("prompts.noneBody")}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <>
            <Table className="console-table prompt-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("prompts.prompt")}</TableHead>
                  <TableHead>{t("prompts.status")}</TableHead>
                  <TableHead>{t("prompts.owner")}</TableHead>
                  <TableHead>{t("prompts.usage")}</TableHead>
                  <TableHead>{t("prompts.lastSeenColumn")}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageEntries.map((entry) => (
                  <TableRow key={entry.promptVersion}>
                    <TableCell>
                      <Button
                        asChild
                        variant="link"
                        className="prompt-table-name"
                      >
                        <a
                          href={withProjectContext(
                            `/console?view=traces&promptVersion=${encodeURIComponent(entry.promptVersion)}`,
                          )}
                          onClick={(event) => {
                            if (
                              event.button !== 0 ||
                              event.metaKey ||
                              event.ctrlKey ||
                              event.shiftKey ||
                              event.altKey
                            ) {
                              return;
                            }
                            event.preventDefault();
                            onOpenPrompt(entry.promptVersion);
                          }}
                        >
                          <strong>{entry.name}</strong>
                          <small>
                            {entry.promptVersion} ·{" "}
                            {t("prompts.versionCount", {
                              count: entries.filter(
                                (candidate) =>
                                  candidate.name === entry.name,
                              ).length,
                            })}
                          </small>
                        </a>
                      </Button>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={`prompt-status ${entry.status}`}
                      >
                        {entry.status === "active"
                          ? t("common.active")
                          : t("prompts.deprecated")}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {entry.owner ?? t("prompts.unassigned")}
                    </TableCell>
                    <TableCell>
                      <span className="prompt-table-usage">
                        <span>
                          {t("prompts.traces", {
                            count: entry.traceCount,
                          })}
                        </span>
                        <span>
                          {t("prompts.datasets", {
                            count: entry.datasetCount,
                          })}
                        </span>
                        <span>
                          {t("prompts.evaluations", {
                            count: entry.evaluationCount,
                          })}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell>
                      {entry.lastSeenAt === null
                        ? t("prompts.neverObserved")
                        : formatDate(entry.lastSeenAt, locale)}
                    </TableCell>
                    <TableCell>
                      {canManage ? (
                        <TooltipHint content={t("prompts.manage")}>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            type="button"
                            aria-label={t("prompts.manage")}
                            onClick={() =>
                              setManagedPrompt(entry.promptVersion)
                            }
                          >
                            <Settings2 size={14} />
                          </Button>
                        </TooltipHint>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <TablePagination
              pageIndex={entryPagination.pageIndex}
              pageCount={entryPagination.pageCount}
              pageSize={entryPagination.pageSize}
              totalItems={entries.length}
              onPageChange={entryPagination.setPageIndex}
              onPageSizeChange={entryPagination.setPageSize}
            />
            </>
          )
        ) : unregistered.length === 0 ? (
          <Empty className="rounded-none border-0">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Braces />
              </EmptyMedia>
              <EmptyTitle>{t("prompts.noObservedTitle")}</EmptyTitle>
              <EmptyDescription>
                {t("prompts.noObservedBody")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
          <Table className="console-table prompt-table">
            <TableHeader>
              <TableRow>
                <TableHead>{t("prompts.version")}</TableHead>
                <TableHead>{t("prompts.observedTraces")}</TableHead>
                <TableHead>{t("prompts.lastSeenColumn")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageUnregistered.map((entry) => (
                <TableRow key={entry.promptVersion}>
                  <TableCell>
                    <strong className="prompt-observed-name">
                      {entry.promptVersion}
                    </strong>
                  </TableCell>
                  <TableCell>{entry.traceCount}</TableCell>
                  <TableCell>
                    {entry.lastSeenAt === null
                      ? t("prompts.neverObserved")
                      : formatDate(entry.lastSeenAt, locale)}
                  </TableCell>
                  <TableCell>
                    {canManage ? (
                      <Button
                        variant="outline"
                        size="xs"
                        type="button"
                        onClick={() =>
                          openRegistration(entry.promptVersion)
                        }
                      >
                        <Plus size={13} />
                        {t("prompts.register")}
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePagination
            pageIndex={unregisteredPagination.pageIndex}
            pageCount={unregisteredPagination.pageCount}
            pageSize={unregisteredPagination.pageSize}
            totalItems={unregistered.length}
            onPageChange={unregisteredPagination.setPageIndex}
            onPageSizeChange={unregisteredPagination.setPageSize}
          />
          </>
        )}
      </section>

      {showRegister && canManage ? (
        <Dialog open onOpenChange={(open) => !open && setShowRegister(false)}>
          <DialogContent className="prompt-register-dialog sm:max-w-[520px]">
            <DialogHeader>
              <DialogTitle>{t("prompts.registerTitle")}</DialogTitle>
              <DialogDescription>{t("prompts.registerHelp")}</DialogDescription>
            </DialogHeader>
            <form className="entity-form prompt-register-form" onSubmit={register}>
              <Field label={t("prompts.version")}>
                <Input
                  className="h-9 text-sm"
                  value={promptVersion}
                  onChange={(event) => setPromptVersion(event.target.value)}
                  placeholder={t("prompts.versionPlaceholder")}
                  maxLength={128}
                  required
                />
              </Field>
              <Field label={t("prompts.displayName")}>
                <Input
                  className="h-9 text-sm"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={t("prompts.namePlaceholder")}
                  maxLength={120}
                />
              </Field>
              <Field label={t("prompts.owner")}>
                <Input
                  className="h-9 text-sm"
                  value={owner}
                  onChange={(event) => setOwner(event.target.value)}
                  placeholder={t("prompts.ownerPlaceholder")}
                  maxLength={120}
                />
              </Field>
              <Field label={t("prompts.descriptionLabel")}>
                <Textarea
                  className="min-h-24 text-sm"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder={t("prompts.descriptionPlaceholder")}
                  maxLength={4000}
                  rows={4}
                />
              </Field>
              <Field label={t("prompts.contentLabel")}>
                <Textarea
                  className="min-h-40 font-mono text-sm"
                  value={content}
                  onChange={(event) => setContent(event.target.value)}
                  placeholder={t("prompts.contentPlaceholder")}
                  maxLength={50000}
                  rows={8}
                />
              </Field>
              <div className="form-actions">
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  onClick={() => setShowRegister(false)}
                  disabled={submitting}
                >
                  {t("prompts.close")}
                </Button>
                <Button
                  size="sm"
                  type="submit"
                  disabled={submitting || promptVersion.trim() === ""}
                >
                  <Plus size={14} />
                  {submitting
                    ? t("prompts.registering")
                    : t("prompts.register")}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}
      {managedPrompt === null ? null : (
        <PromptMetadataDialog
          promptVersion={managedPrompt}
          onClose={() => setManagedPrompt(null)}
          onUpdated={() => void load()}
        />
      )}
    </div>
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

function matchesSearch(
  entry: PromptVersionSummary,
  search: string,
): boolean {
  const query = search.trim().toLowerCase();
  if (query === "") {
    return true;
  }
  return [entry.promptVersion, entry.name, entry.owner, entry.description]
    .filter((value): value is string => value !== null)
    .some((value) => value.toLowerCase().includes(query));
}

function formatDate(value: string, locale: "en" | "zh-CN"): string {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Shanghai",
  }).format(new Date(value));
}
