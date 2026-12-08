import {
  Activity,
  Archive,
  CircleX,
  Clock3,
  Database,
  HardDrive,
} from "lucide-react";
import { useEffect, useState } from "react";

import type { IngestHealthResponse } from "@runprism/contracts";

import { Metric } from "../traces/TracePrimitives.js";
import { fetchIngestHealth } from "./api.js";
import { useI18n } from "../../i18n.js";
import { Button } from "@/components/ui/button";
import { ErrorAlert } from "@/components/ui/error-alert";
import { Card } from "@/components/ui/card";

export function OperationsPage() {
  const { locale, t } = useI18n();
  const [health, setHealth] = useState<IngestHealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      setHealth(await fetchIngestHealth(24));
      setError(null);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Unable to load operations health",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (loading && health === null) {
    return (
      <div className="page detail-loading">{t("operations.loading")}</div>
    );
  }

  return (
    <div className="page operations-page">
      <div className="page-actions-only">
        <Button
          variant="outline"
          size="sm"
          type="button"
          onClick={() => void load()}
          disabled={loading}
        >
          {loading
            ? t("operations.refreshing")
            : t("common.refresh")}
        </Button>
      </div>

      {error === null ? null : (
        <ErrorAlert message={error} />
      )}

      {health === null ? null : (
        <>
          <section className="metrics-strip">
            <Metric
              icon={<Activity size={16} />}
              label={t("operations.batches")}
              value={health.batches.total.toLocaleString()}
              detail={t("operations.lastHours", {
                count: health.windowHours,
              })}
            />
            <Metric
              icon={<Database size={16} />}
              label={t("operations.acceptedSpans")}
              value={health.batches.acceptedSpans.toLocaleString()}
              detail={t("operations.acceptedDetail", {
                hours: health.windowHours,
                rejected: health.batches.rejectedSpans.toLocaleString(),
              })}
            />
            <Metric
              icon={<Clock3 size={16} />}
              label={t("operations.backlog")}
              value={health.aggregation.pending.toLocaleString()}
              detail={t("operations.backlogDetail", {
                failed: health.aggregation.failed,
              })}
            />
            <Metric
              icon={<HardDrive size={16} />}
              label={t("operations.availableContent")}
              value={health.content.available.toLocaleString()}
              detail={t("operations.contentDetail", {
                expired: health.content.expired,
              })}
            />
          </section>

          <section className="operations-grid">
            <Card className="operations-card">
              <div className="panel-heading">
                <div>
                  <strong>{t("operations.batchOutcomes")}</strong>
                  <small>
                    {t("operations.lastHoursTitle", {
                      count: health.windowHours,
                    })}
                  </small>
                </div>
              </div>
              <StatusLine
                label={t("operations.accepted")}
                value={health.batches.accepted}
                tone="success"
              />
              <StatusLine
                label={t("operations.partial")}
                value={health.batches.partial}
                tone="partial"
              />
              <StatusLine
                label={t("operations.failed")}
                value={health.batches.failed}
                tone="failed"
              />
            </Card>

            <Card className="operations-card">
              <div className="panel-heading">
                <div>
                  <strong>{t("operations.rejected")}</strong>
                  <small>
                    {t("operations.topReasons", {
                      count: health.windowHours,
                    })}
                  </small>
                </div>
              </div>
              {health.rejectsByReason.length === 0 ? (
                <p className="empty-copy">{t("operations.noRejected")}</p>
              ) : (
                <div className="reason-list">
                  {health.rejectsByReason.map((reason) => (
                    <div key={reason.reason}>
                      <code>{reason.reason}</code>
                      <strong>{reason.count}</strong>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="operations-card">
              <div className="panel-heading">
                <div>
                  <strong>{t("operations.aggregation")}</strong>
                  <small>{t("operations.workerState")}</small>
                </div>
              </div>
              <StatusLine
                label={t("operations.pending")}
                value={health.aggregation.pending}
                tone="partial"
              />
              <StatusLine
                label={t("operations.processing")}
                value={health.aggregation.processing}
                tone="success"
              />
              <StatusLine
                label={t("operations.failed")}
                value={health.aggregation.failed}
                tone="failed"
              />
              <p className="operations-note">
                {t("operations.oldestPending", {
                  time:
                    health.aggregation.oldestPendingAt === null
                      ? t("operations.none")
                      : new Date(
                          health.aggregation.oldestPendingAt,
                        ).toLocaleString(locale),
                })}
              </p>
            </Card>

            <Card className="operations-card">
              <div className="panel-heading">
                <div>
                  <strong>{t("operations.contentLifecycle")}</strong>
                  <small>{t("operations.contentState")}</small>
                </div>
              </div>
              <StatusLine
                label={t("operations.available")}
                value={health.content.available}
                tone="success"
              />
              <StatusLine
                label={t("operations.unavailable")}
                value={health.content.unavailable}
                tone="partial"
              />
              <StatusLine
                label={t("operations.expired")}
                value={health.content.expired}
                tone="failed"
              />
            </Card>
          </section>

          <section className="operations-footnote">
            <Archive size={15} />
            {t("operations.footnote", {
              time: new Date(health.generatedAt).toLocaleString(locale),
            })}
          </section>
        </>
      )}
    </div>
  );
}

function StatusLine({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "success" | "partial" | "failed";
}) {
  return (
    <div className="operations-status-line">
      <span className={`service-dot ${tone}`} />
      <span>{label}</span>
      <strong>{value.toLocaleString()}</strong>
    </div>
  );
}
