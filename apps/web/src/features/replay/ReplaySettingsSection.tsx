import type { ReplayTargetSummary } from "@runprism/contracts";
import { Plus, Power, ShieldCheck, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorAlert } from "@/components/ui/error-alert";
import { Input } from "@/components/ui/input";
import { SelectControl } from "@/components/ui/field";
import {
  createReplayTarget,
  deleteReplayTarget,
  fetchReplayConfig,
  updateReplayTarget,
} from "./api.js";

export function ReplaySettingsSection({
  canManage,
  projectId,
  onChanged,
}: {
  canManage: boolean;
  projectId: string;
  onChanged?: () => void;
}) {
  const [targets, setTargets] = useState<ReplayTargetSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [provider, setProvider] = useState("deepseek");
  const [baseUrl, setBaseUrl] = useState("https://api.deepseek.com");
  const [apiKey, setApiKey] = useState("");
  const [defaultModel, setDefaultModel] = useState("deepseek-chat");
  const [allowedModelsText, setAllowedModelsText] = useState(
    "deepseek-chat, deepseek-reasoner",
  );
  const [dailyRequestLimit, setDailyRequestLimit] = useState("50");
  const [dailyBudgetUsd, setDailyBudgetUsd] = useState("5");
  const [trafficTag, setTrafficTag] = useState("runprism_replay");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const config = await fetchReplayConfig();
      setTargets(config.targets);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "无法加载模型回放配置",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, projectId]);

  const handleProviderPreset = (nextProvider: string) => {
    setProvider(nextProvider);
    if (nextProvider === "deepseek") {
      setBaseUrl("https://api.deepseek.com");
      setDefaultModel("deepseek-chat");
      setAllowedModelsText("deepseek-chat, deepseek-reasoner");
    } else if (nextProvider === "openai") {
      setBaseUrl("https://api.openai.com/v1");
      setDefaultModel("gpt-4o-mini");
      setAllowedModelsText("gpt-4o-mini, gpt-4o");
    } else if (nextProvider === "ollama") {
      setBaseUrl("http://host.docker.internal:11434/v1");
      setDefaultModel("qwen2.5:7b");
      setAllowedModelsText("qwen2.5:7b");
    }
  };

  const handleCreate = async () => {
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      const parsedLimit = Number(dailyRequestLimit);
      const parsedBudgetUsd =
        dailyBudgetUsd.trim() === "" ? null : Number(dailyBudgetUsd);
      const dailyBudgetMicros =
        parsedBudgetUsd !== null && Number.isFinite(parsedBudgetUsd)
          ? Math.round(parsedBudgetUsd * 1_000_000)
          : null;
      const allowedModels = allowedModelsText
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item !== "");
      await createReplayTarget({
        name,
        provider,
        baseUrl,
        ...(apiKey.trim() === "" ? {} : { apiKey: apiKey.trim() }),
        defaultModel,
        allowedModels,
        dailyRequestLimit: Number.isInteger(parsedLimit) ? parsedLimit : 50,
        dailyBudgetMicros,
        trafficTag,
        enabled: true,
      });
      setName("");
      setApiKey("");
      setNotice("已保存模型回放目标，API Key 已加密存储。");
      await load();
      onChanged?.();
    } catch (createError) {
      setError(
        createError instanceof Error
          ? createError.message
          : "创建模型回放目标失败",
      );
    } finally {
      setCreating(false);
    }
  };

  const handleToggle = async (target: ReplayTargetSummary) => {
    setBusyId(target.id);
    setError(null);
    setNotice(null);
    try {
      await updateReplayTarget(target.id, { enabled: !target.enabled });
      await load();
      onChanged?.();
    } catch (toggleError) {
      setError(
        toggleError instanceof Error ? toggleError.message : "更新目标状态失败",
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (target: ReplayTargetSummary) => {
    setBusyId(target.id);
    setError(null);
    setNotice(null);
    try {
      await deleteReplayTarget(target.id);
      setNotice(`已删除回放目标「${target.name}」。`);
      await load();
      onChanged?.();
    } catch (deleteError) {
      setError(
        deleteError instanceof Error ? deleteError.message : "删除回放目标失败",
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {error !== null ? <ErrorAlert message={error} /> : null}
      {notice !== null ? <div className="settings-success">{notice}</div> : null}

      <section className="settings-section">
        <div className="settings-section-heading">
          <h3>已配置的回放目标</h3>
          <p>
            仅项目管理员可维护允许调用的模型端点、调试预算和流量标识。未配置启用目标时，回放工作区将禁用发送。
          </p>
        </div>

        {loading ? (
          <p className="settings-nav-empty">加载回放目标…</p>
        ) : targets.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border/80 bg-muted/20 p-4 text-sm text-muted-foreground">
            当前项目尚未配置任何允许的模型回放目标。请在下方新增至少一个启用目标，调试人员才能在回放工作区执行单次模型调用。
          </div>
        ) : (
          <div className="space-y-3">
            {targets.map((target) => (
              <div
                key={target.id}
                className="flex flex-col gap-3 rounded-lg border border-border/80 bg-card p-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-sm font-semibold">
                        {target.name}
                      </strong>
                      <Badge variant={target.enabled ? "default" : "secondary"}>
                        {target.enabled ? "已启用" : "已停用"}
                      </Badge>
                      <Badge variant="outline">{target.provider}</Badge>
                      <Badge variant="outline">
                        tag: {target.trafficTag}
                      </Badge>
                    </div>
                    <p className="font-mono text-xs text-muted-foreground">
                      {target.baseUrl}
                    </p>
                  </div>
                  {canManage ? (
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busyId === target.id}
                        onClick={() => void handleToggle(target)}
                      >
                        <Power size={13} />
                        {target.enabled ? "停用" : "启用"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busyId === target.id}
                        onClick={() => void handleDelete(target)}
                      >
                        <Trash2 size={13} />
                        删除
                      </Button>
                    </div>
                  ) : null}
                </div>

                <div className="grid grid-cols-1 gap-2 text-xs text-muted-foreground sm:grid-cols-3">
                  <div>
                    <span>默认 / 允许模型：</span>
                    <strong className="text-foreground">
                      {target.defaultModel}
                    </strong>
                    {target.allowedModels.length > 1
                      ? ` (+${target.allowedModels.length - 1})`
                      : ""}
                  </div>
                  <div>
                    <span>今日请求额度：</span>
                    <strong className="text-foreground">
                      {target.todayRequestCount} / {target.dailyRequestLimit}
                    </strong>
                  </div>
                  <div>
                    <span>今日调试成本：</span>
                    <strong className="text-foreground">
                      ${(target.todayCostMicros / 1_000_000).toFixed(4)}
                      {target.dailyBudgetMicros !== null
                        ? ` / $${(target.dailyBudgetMicros / 1_000_000).toFixed(2)}`
                        : " (无上限)"}
                    </strong>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <ShieldCheck size={12} />
                    API Key:{" "}
                    {target.hasApiKey
                      ? target.apiKeyPreview ?? "已加密存储"
                      : "未设置（本地无鉴权网关）"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {canManage ? (
        <section className="settings-section">
          <div className="settings-section-heading">
            <h3>新增模型回放目标</h3>
            <p>
              API Key 使用服务端 AES-256-GCM 加密落库，不会以明文返回浏览器。所有回放请求自动携带{" "}
              <code>x-runprism-traffic</code> 隔离标识，不写入生产 Trace 或告警统计。
            </p>
          </div>
          <div className="settings-form-rows">
            <label className="settings-form-row">
              <span>目标名称</span>
              <Input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="例如：DeepSeek 调试通道"
              />
            </label>
            <label className="settings-form-row">
              <span>模型提供方</span>
              <SelectControl
                value={provider}
                onValueChange={handleProviderPreset}
                options={[
                  { value: "deepseek", label: "DeepSeek (OpenAI 兼容)" },
                  { value: "openai", label: "OpenAI" },
                  { value: "ollama", label: "本地 Ollama / vLLM" },
                  { value: "openai-compatible", label: "其他 OpenAI 兼容网关" },
                ]}
              />
            </label>
            <label className="settings-form-row">
              <span>Base URL</span>
              <Input
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
                placeholder="https://api.deepseek.com"
              />
            </label>
            <label className="settings-form-row">
              <span>API Key（可选）</span>
              <Input
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder="sk-...（加密存储）"
              />
            </label>
            <label className="settings-form-row">
              <span>默认模型</span>
              <Input
                value={defaultModel}
                onChange={(event) => setDefaultModel(event.target.value)}
                placeholder="deepseek-chat"
              />
            </label>
            <label className="settings-form-row">
              <span>允许模型列表（逗号分隔）</span>
              <Input
                value={allowedModelsText}
                onChange={(event) => setAllowedModelsText(event.target.value)}
                placeholder="deepseek-chat, deepseek-reasoner"
              />
            </label>
            <label className="settings-form-row">
              <span>每日最大请求次数</span>
              <Input
                type="number"
                min={1}
                max={10000}
                value={dailyRequestLimit}
                onChange={(event) => setDailyRequestLimit(event.target.value)}
              />
            </label>
            <label className="settings-form-row">
              <span>每日成本上限（USD，留空不限）</span>
              <Input
                type="number"
                min={0}
                step="0.5"
                value={dailyBudgetUsd}
                onChange={(event) => setDailyBudgetUsd(event.target.value)}
                placeholder="5"
              />
            </label>
            <label className="settings-form-row">
              <span>调试流量标识 (x-runprism-traffic)</span>
              <Input
                value={trafficTag}
                onChange={(event) => setTrafficTag(event.target.value)}
                placeholder="runprism_replay"
              />
            </label>
          </div>
          <div className="settings-card-footer">
            <span>仅项目管理员可添加或修改目标。</span>
            <Button
              type="button"
              size="sm"
              disabled={
                creating ||
                name.trim() === "" ||
                baseUrl.trim() === "" ||
                defaultModel.trim() === ""
              }
              onClick={() => void handleCreate()}
            >
              <Plus size={14} />
              {creating ? "保存中…" : "添加回放目标"}
            </Button>
          </div>
        </section>
      ) : (
        <p className="settings-help">需要项目管理员权限才能新增或修改回放目标。</p>
      )}
    </div>
  );
}
