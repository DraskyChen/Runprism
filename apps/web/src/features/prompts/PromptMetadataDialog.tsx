import { CircleX, History, Save, X } from "lucide-react";
import { useEffect, useState } from "react";

import type {
  PromptRegistryEvent,
  PromptVersionDetail,
  PromptVersionSummary,
} from "@runprism/contracts";

import { fetchPromptVersion, updatePromptVersion } from "./api.js";
import { useI18n, type TranslationKey } from "../../i18n.js";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ErrorAlert } from "@/components/ui/error-alert";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";

export function PromptMetadataDialog({
  promptVersion,
  onClose,
  onUpdated,
}: {
  promptVersion: string;
  onClose: () => void;
  onUpdated: (prompt: PromptVersionSummary) => void;
}) {
  const { locale, t } = useI18n();
  const [detail, setDetail] = useState<PromptVersionDetail | null>(null);
  const [name, setName] = useState("");
  const [owner, setOwner] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<"active" | "deprecated">("active");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchPromptVersion(promptVersion)
      .then((next) => {
        if (!active) {
          return;
        }
        applyDetail(next);
        setError(null);
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(message(loadError, "Unable to load prompt metadata"));
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) {
        onClose();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      active = false;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [promptVersion]);

  const applyDetail = (next: PromptVersionDetail) => {
    setDetail(next);
    setName(next.prompt.name);
    setOwner(next.prompt.owner ?? "");
    setDescription(next.prompt.description ?? "");
    setStatus(next.prompt.status);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const updated = await updatePromptVersion(promptVersion, {
        name,
        owner: owner.trim() === "" ? null : owner,
        description: description.trim() === "" ? null : description,
        status,
      });
      applyDetail(updated);
      onUpdated(updated.prompt);
      setError(null);
    } catch (saveError) {
      setError(message(saveError, "Unable to update prompt metadata"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) {
          onClose();
        }
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="max-h-[calc(100vh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-[860px]"
      >
        <header className="dataset-dialog-header">
          <div>
            <span className="dataset-dialog-icon">
              <History size={17} />
            </span>
            <div>
              <DialogTitle>{t("prompts.metadata")}</DialogTitle>
              <DialogDescription>
                {t("prompts.readOnly", { version: promptVersion })}
              </DialogDescription>
            </div>
          </div>
          <DialogClose asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              type="button"
              aria-label={t("prompts.closeMetadata")}
              disabled={saving}
            >
              <X size={16} />
            </Button>
          </DialogClose>
        </header>

        {loading ? (
          <div className="detail-loading">
            {t("prompts.loadingMetadata")}
          </div>
        ) : detail === null ? null : (
          <div className="prompt-metadata-layout">
            <form className="entity-form prompt-metadata-form" onSubmit={submit}>
              {error === null ? null : (
                <ErrorAlert message={error} />
              )}
              <label className="grid min-w-0 gap-1.5">
                <span className="type-label text-muted-foreground">
                  {t("prompts.displayName")}
                </span>
                <Input
                  className="h-9 text-sm"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={120}
                  required
                />
              </label>
              <label className="grid min-w-0 gap-1.5">
                <span className="type-label text-muted-foreground">
                  {t("prompts.owner")}
                </span>
                <Input
                  className="h-9 text-sm"
                  value={owner}
                  onChange={(event) => setOwner(event.target.value)}
                  maxLength={120}
                  placeholder={t("prompts.unassigned")}
                />
              </label>
              <SelectField
                label={t("prompts.status")}
                value={status}
                onValueChange={(value) =>
                  setStatus(value as "active" | "deprecated")
                }
                options={[
                  { value: "active", label: t("common.active") },
                  {
                    value: "deprecated",
                    label: t("prompts.deprecated"),
                  },
                ]}
              />
              <label className="grid min-w-0 gap-1.5">
                <span className="type-label text-muted-foreground">
                  {t("prompts.descriptionLabel")}
                </span>
                <Textarea
                  className="min-h-24 text-sm"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  maxLength={4000}
                  rows={5}
                />
              </label>
              <div className="form-actions">
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  onClick={onClose}
                  disabled={saving}
                >
                  {t("prompts.close")}
                </Button>
                <Button
                  size="sm"
                  type="submit"
                  disabled={saving || name.trim() === ""}
                >
                  <Save size={13} />
                  {saving
                    ? t("prompts.saving")
                    : t("prompts.saveMetadata")}
                </Button>
              </div>
            </form>

            <div className="prompt-history-panel">
              <div className="panel-heading">
                <div>
                  <History size={14} />
                  <div>
                    <strong>{t("prompts.metadataHistory")}</strong>
                    <small>{t("prompts.lifecycleAudit")}</small>
                  </div>
                </div>
              </div>
              <div className="prompt-history-list">
                {detail.history.map((event) => (
                  <PromptHistoryItem
                    event={event}
                    locale={locale}
                    t={t}
                    key={event.eventId}
                  />
                ))}
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PromptHistoryItem({
  event,
  locale,
  t,
}: {
  event: PromptRegistryEvent;
  locale: "en" | "zh-CN";
  t: ReturnType<typeof useI18n>["t"];
}) {
  return (
    <article>
      <div>
        <strong>
          {event.eventType === "created" || event.eventType === "updated"
            ? t(`prompts.event.${event.eventType}` as TranslationKey)
            : event.eventType}
        </strong>
        <span>{event.actor}</span>
      </div>
      <small>{formatTimestamp(event.createdAt, locale)}</small>
      <p>
        {stringValue(event.after.status)} ·{" "}
        {stringValue(event.after.owner) ?? t("prompts.unassigned")}
      </p>
    </article>
  );
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function formatTimestamp(
  value: string,
  locale: "en" | "zh-CN",
): string {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Shanghai",
  }).format(new Date(value));
}

function message(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}
