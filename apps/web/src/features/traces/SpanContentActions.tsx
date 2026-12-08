import { Check, Clipboard, Download, ShieldCheck, X } from "lucide-react";
import { useState } from "react";

import type { TraceSpanView } from "./model.js";
import { useI18n } from "../../i18n.js";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";

export function SpanContentActions({
  traceId,
  span,
  tab,
  content,
  downloadable,
}: {
  traceId: string;
  span: TraceSpanView;
  tab: "input" | "output";
  content: string;
  downloadable: boolean;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [confirmDownload, setConfirmDownload] = useState(false);

  if (!downloadable) {
    return null;
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  const download = () => {
    const blob = new Blob([content], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = [
      traceId,
      safeFilePart(span.name),
      tab,
    ].join("-") + ".txt";
    anchor.click();
    URL.revokeObjectURL(url);
    setConfirmDownload(false);
  };

  return (
    <>
      <div className="span-content-actions">
        <Button
          variant="outline"
          size="sm"
          type="button"
          onClick={() => void copy()}
        >
          {copied ? <Check size={12} /> : <Clipboard size={12} />}
          {copied ? t("content.copied") : t("content.copy")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          type="button"
          onClick={() => setConfirmDownload(true)}
        >
          <Download size={12} />
          {t("content.download")}
        </Button>
      </div>
      {confirmDownload ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) {
              setConfirmDownload(false);
            }
          }}
        >
          <DialogContent
            showCloseButton={false}
            className="max-h-[calc(100vh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-[640px]"
          >
            <header className="dataset-dialog-header">
              <div>
                <span className="dataset-dialog-icon">
                  <ShieldCheck size={17} />
                </span>
                <div>
                  <DialogTitle>
                    {t("content.downloadTitle")}
                  </DialogTitle>
                  <DialogDescription>
                    {span.name} ·{" "}
                    {tab === "input"
                      ? t("traceDetail.input")
                      : t("traceDetail.output")}{" "}
                    ·{" "}
                    {t("content.chars", {
                      count: content.length.toLocaleString(),
                    })}
                  </DialogDescription>
                </div>
              </div>
              <DialogClose asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  type="button"
                  aria-label={t("content.close")}
                >
                  <X size={16} />
                </Button>
              </DialogClose>
            </header>
            <div className="content-download-body">
              <p>{t("content.auditWarning")}</p>
              <div className="form-actions">
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  onClick={() => setConfirmDownload(false)}
                >
                  {t("content.cancel")}
                </Button>
                <Button
                  size="sm"
                  type="button"
                  onClick={download}
                >
                  <Download size={13} />
                  {t("content.downloadFile")}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

function safeFilePart(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "span"
  );
}
