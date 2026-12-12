import {
  Activity,
  Archive,
  BellRing,
  CircleX,
  Clock3,
  Database,
  HardDrive,
  Plus,
  Power,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";

import {
  DEFAULT_PROJECT_ID,
  type AlertMetric,
  type AlertOverview,
  type IngestHealthResponse,
} from "@runprism/contracts";

import { Metric } from "../traces/TracePrimitives.js";
import {
  createAlertRule,
  deleteAlertRule,
  fetchAlerts,
  fetchIngestHealth,
  saveAlertNotification,
  updateAlertRule,
} from "./api.js";
import { useI18n } from "../../i18n.js";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorAlert } from "@/components/ui/error-alert";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SelectControl } from "@/components/ui/field";

export function OperationsPage() {
  return (
    <OperationsWorkspace
      mode="operations"
      projectId={DEFAULT_PROJECT_ID}
      canManage={false}
    />
  );
}

export function AlertSettingsSection({
  canManage,
  projectId,
  section,
}: {
  canManage: boolean;
  projectId: string;
  section: "notifications" | "alerts";
}) {
  return (
    <OperationsWorkspace
      mode="settings"
      settingsSection={section}
      projectId={projectId}
      canManage={canManage}
    />
  );
}

function OperationsWorkspace({
  mode,
  settingsSection,
  projectId,
  canManage,
}: {
  mode: "operations" | "settings";
  settingsSection?: "notifications" | "alerts";
  projectId: string;
  canManage: boolean;
}) {
  const { locale, t } = useI18n();
  const [health, setHealth] = useState<IngestHealthResponse | null>(null);
  const [alerts, setAlerts] = useState<AlertOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showRuleForm, setShowRuleForm] = useState(false);
  const [ruleName, setRuleName] = useState("");
  const [ruleMetric, setRuleMetric] = useState<AlertMetric>("failure_rate");
  const [ruleComparison, setRuleComparison] = useState<
    "gt" | "gte" | "lt" | "lte"
  >("gt");
  const [ruleThreshold, setRuleThreshold] = useState("0.05");
  const [ruleWindow, setRuleWindow] = useState("60");
  const [ruleApp, setRuleApp] = useState("");
  const [ruleEnvironment, setRuleEnvironment] = useState("");
  const [ruleTaskType, setRuleTaskType] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [signingSecret, setSigningSecret] = useState("");

  const load = async () => {
    setLoading(true);
    try {
      const [nextHealth, nextAlerts] = await Promise.all([
        mode === "operations" ? fetchIngestHealth(24) : Promise.resolve(null),
        mode === "settings"
          ? fetchAlerts(projectId)
          : Promise.resolve(null),
      ]);
      setHealth(nextHealth);
      setAlerts(nextAlerts);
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

  const submitRule = async () => {
    setSaving(true);
    try {
      await createAlertRule(projectId, {
        name: ruleName,
        metric: ruleMetric,
        comparison: ruleComparison,
        threshold: Number(ruleThreshold),
        windowMinutes: Number(ruleWindow),
        appName: ruleApp === "" ? null : ruleApp,
        environment:
          ruleEnvironment === ""
            ? null
            : (ruleEnvironment as "prod" | "staging" | "dev" | "test"),
        taskType: ruleTaskType === "" ? null : ruleTaskType,
      });
      setRuleName("");
      setShowRuleForm(false);
      await load();
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : "Unable to save alert",
      );
    } finally {
      setSaving(false);
    }
  };

  const setRuleEnabled = async (ruleId: string, enabled: boolean) => {
    try {
      await updateAlertRule(projectId, ruleId, { enabled });
      await load();
    } catch (updateError) {
      setError(
        updateError instanceof Error
          ? updateError.message
          : "Unable to update alert",
      );
    }
  };

  const removeRule = async (ruleId: string) => {
    try {
      await deleteAlertRule(projectId, ruleId);
      await load();
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "Unable to delete alert",
      );
    }
  };

  const submitNotification = async () => {
    setSaving(true);
    try {
      await saveAlertNotification(projectId, {
        webhookUrl,
        signingSecret,
        enabled: true,
      });
      setWebhookUrl("");
      setSigningSecret("");
      await load();
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : "Unable to save notification",
      );
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    void load();
  }, [projectId]);

  if (
    loading &&
    (mode === "settings" ? alerts === null : health === null)
  ) {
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

      {mode === "settings" || health !== null ? (
        <>
          {mode === "operations" && health !== null ? (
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
          ) : null}

          {mode === "operations" && health !== null ? (
          <section className="operations-grid operations-health-grid">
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
          ) : null}

          {mode === "settings" && settingsSection === "notifications" ? (
            <section className="settings-section notification-settings">
              <div className="settings-section-heading notification-settings-heading">
                <div>
                  <h3>飞书机器人</h3>
                  <p>用于发送告警触发与恢复通知。</p>
                </div>
                <div className="notification-status">
                  <Badge
                    variant={
                      alerts?.notification.configured ? "secondary" : "outline"
                    }
                  >
                    {alerts?.notification.configured ? "已配置" : "未配置"}
                  </Badge>
                  <Badge
                    variant={
                      alerts?.notification.enabled ? "secondary" : "outline"
                    }
                  >
                    {alerts?.notification.enabled ? "已启用" : "未启用"}
                  </Badge>
                </div>
              </div>
              <div className="settings-form-rows">
                <label className="settings-form-row notification-form-row">
                  <span>
                    <strong>Webhook URL</strong>
                    <small>飞书群自定义机器人的地址</small>
                  </span>
                  <Input
                    value={webhookUrl}
                    onChange={(event) => setWebhookUrl(event.target.value)}
                    placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
                    type="password"
                  />
                </label>
                <label className="settings-form-row notification-form-row">
                  <span>
                    <strong>签名密钥</strong>
                    <small>开启签名校验后由飞书生成</small>
                  </span>
                  <Input
                    value={signingSecret}
                    onChange={(event) =>
                      setSigningSecret(event.target.value)
                    }
                    placeholder="输入 Signing secret"
                    type="password"
                  />
                </label>
              </div>
              <p className="settings-help">
                获取方式：飞书群 → 设置 → 群机器人 → 添加自定义机器人 →
                开启签名校验。两项都填写后保存，再创建告警规则。
              </p>
              {alerts?.notification.lastError === null ||
              alerts?.notification.lastError === undefined ? null : (
                <p className="alert-delivery-error">
                  {alerts.notification.lastError}
                </p>
              )}
              {canManage ? (
                <div className="settings-card-footer">
                  <span>
                    配置会加密保存，Webhook 不会在页面中再次显示明文。
                  </span>
                  <Button
                    size="sm"
                    type="button"
                    disabled={
                      saving ||
                      webhookUrl.trim() === "" ||
                      signingSecret.trim() === ""
                    }
                    onClick={() => void submitNotification()}
                  >
                    {saving ? "保存中…" : "保存配置"}
                  </Button>
                </div>
              ) : (
                <p className="permission-note">需要管理员权限。</p>
              )}
            </section>
          ) : null}

          {mode === "settings" && settingsSection === "alerts" ? (
          <section className="operations-grid alert-operations-grid">
            <Card className="operations-card alert-rules-card">
              <div className="panel-heading">
                <div>
                  <strong>
                    {mode === "settings" ? "告警规则" : "Alert rules"}
                  </strong>
                  <small>
                    {mode === "settings"
                      ? "创建、暂停或删除项目告警规则"
                      : "Worker 每分钟评估到期规则"}
                  </small>
                </div>
                {canManage && mode === "settings" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    onClick={() => setShowRuleForm((current) => !current)}
                  >
                    <Plus size={14} />
                    新建告警
                  </Button>
                ) : null}
              </div>
              {showRuleForm && mode === "settings" ? (
                <div className="alert-rule-form">
                  <Input
                    value={ruleName}
                    onChange={(event) => setRuleName(event.target.value)}
                    placeholder="规则名称"
                  />
                  <SelectControl
                    value={ruleMetric}
                    ariaLabel="Alert metric"
                    onValueChange={(value) => {
                      const metric = value as AlertMetric;
                      setRuleMetric(metric);
                      setRuleComparison(
                        metric === "online_eval_pass_rate" ? "lt" : "gt",
                      );
                      setRuleThreshold(
                        metric === "p95_latency_ms"
                          ? "5000"
                          : metric === "cost_micros_per_hour"
                            ? "1000000"
                            : "0.05",
                      );
                    }}
                    options={[
                      { value: "failure_rate", label: "失败率" },
                      { value: "p95_latency_ms", label: "P95 延迟" },
                      {
                        value: "cost_micros_per_hour",
                        label: "每小时成本",
                      },
                      {
                        value: "online_eval_pass_rate",
                        label: "在线评测通过率",
                      },
                    ]}
                  />
                  <SelectControl
                    value={ruleComparison}
                    ariaLabel="Comparison"
                    onValueChange={(value) =>
                      setRuleComparison(
                        value as "gt" | "gte" | "lt" | "lte",
                      )
                    }
                    options={[
                      { value: "gt", label: ">" },
                      { value: "gte", label: "≥" },
                      { value: "lt", label: "<" },
                      { value: "lte", label: "≤" },
                    ]}
                  />
                  <Input
                    value={ruleThreshold}
                    onChange={(event) => setRuleThreshold(event.target.value)}
                    placeholder="阈值"
                    inputMode="decimal"
                  />
                  <Input
                    value={ruleWindow}
                    onChange={(event) => setRuleWindow(event.target.value)}
                    placeholder="窗口（分钟）"
                    inputMode="numeric"
                  />
                  <Input
                    value={ruleApp}
                    onChange={(event) => setRuleApp(event.target.value)}
                    placeholder="应用（可选）"
                  />
                  <SelectControl
                    value={ruleEnvironment}
                    ariaLabel="Environment"
                    onValueChange={setRuleEnvironment}
                    options={[
                      { value: "", label: "全部环境" },
                      { value: "prod", label: "生产" },
                      { value: "staging", label: "预发布" },
                      { value: "dev", label: "开发" },
                      { value: "test", label: "测试" },
                    ]}
                  />
                  <Input
                    value={ruleTaskType}
                    onChange={(event) => setRuleTaskType(event.target.value)}
                    placeholder="任务类型（可选）"
                  />
                  <Button
                    size="sm"
                    type="button"
                    disabled={
                      saving ||
                      ruleName.trim() === "" ||
                      ruleThreshold.trim() === "" ||
                      ruleWindow.trim() === ""
                    }
                    onClick={() => void submitRule()}
                  >
                    创建告警
                  </Button>
                </div>
              ) : null}
              <div className="alert-rule-list">
                {alerts?.rules.length === 0 ? (
                  <p className="empty-copy">尚未配置告警规则。</p>
                ) : (
                  alerts?.rules.map((rule) => (
                    <div className="alert-rule-row" key={rule.ruleId}>
                      <BellRing size={15} />
                      <span>
                        <strong>{rule.name}</strong>
                        <small>
                          {rule.metric} {rule.comparison} {rule.threshold} ·{" "}
                          {rule.windowMinutes} min
                          {rule.environment === null
                            ? ""
                            : ` · ${rule.environment}`}
                        </small>
                        {rule.lastEvaluationError === null ? null : (
                          <small className="alert-rule-error">
                            {rule.lastEvaluationError}
                          </small>
                        )}
                      </span>
                      <span
                        className={`status-badge ${
                          rule.enabled ? "completed" : "cancelled"
                        }`}
                      >
                        {rule.enabled ? "已启用" : "已暂停"}
                      </span>
                      {canManage && mode === "settings" ? (
                        <span className="alert-rule-actions">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            type="button"
                            aria-label={
                              rule.enabled ? "暂停告警" : "启用告警"
                            }
                            onClick={() =>
                              void setRuleEnabled(rule.ruleId, !rule.enabled)
                            }
                          >
                            <Power size={14} />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            type="button"
                            aria-label="删除告警"
                            onClick={() => void removeRule(rule.ruleId)}
                          >
                            <Trash2 size={14} />
                          </Button>
                        </span>
                      ) : null}
                    </div>
                  ))
                )}
              </div>
            </Card>

          </section>
          ) : null}

          {mode === "operations" && health !== null ? (
          <section className="operations-footnote">
            <Archive size={15} />
            {t("operations.footnote", {
              time: new Date(health.generatedAt).toLocaleString(locale),
            })}
          </section>
          ) : null}
        </>
      ) : null}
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
