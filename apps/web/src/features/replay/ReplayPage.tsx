import {
  parseHistoricalLlmInput,
  type MeResponse,
  type ReplayConfigResponse,
  type ReplayExecuteResponse,
  type ReplayMessage,
  type ReplayTargetSummary,
} from "@runprism/contracts";
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  Clock3,
  Coins,
  ExternalLink,
  Lock,
  Play,
  Plus,
  RotateCcw,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { ErrorAlert } from "@/components/ui/error-alert";
import { SelectControl } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "../../i18n.js";
import {
  executeReplay,
  fetchReplayConfig,
  saveReplayPromptVariant,
} from "./api.js";

export interface ReplaySeed {
  traceId: string;
  spanId: string;
  spanName: string;
  runName: string;
  historicalModel: string;
  promptVersion: string;
  historicalLatencyMs: number;
  historicalInputTokens: number | null;
  historicalOutputTokens: number | null;
  historicalCostMicros: number | null;
  historicalInput: string;
  historicalOutput: string;
}

interface ReplayVariantResult {
  id: string;
  label: string;
  targetName: string;
  systemPrompt: string;
  messages: ReplayMessage[];
  temperature: number | null;
  maxTokens: number | null;
  topP: number | null;
  response: ReplayExecuteResponse;
  savedPromptVersion: string | null;
}

export function ReplayPage({
  me,
  seed,
  configVersion = 0,
  onClearSeed,
  onOpenSettings,
  onInspectTrace,
  onOpenPrompts,
}: {
  me: MeResponse;
  seed: ReplaySeed | null;
  configVersion?: number;
  onClearSeed: () => void;
  onOpenSettings: () => void;
  onInspectTrace: (traceId: string) => void;
  onOpenPrompts: () => void;
}) {
  const { t } = useI18n();
  const [config, setConfig] = useState<ReplayConfigResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const parsedSeed = useMemo(
    () =>
      seed === null ? null : parseHistoricalLlmInput(seed.historicalInput),
    [seed],
  );

  const [selectedTargetId, setSelectedTargetId] = useState<string>("");
  const [model, setModel] = useState<string>("");
  const [systemPrompt, setSystemPrompt] = useState<string>("");
  const [messages, setMessages] = useState<ReplayMessage[]>([
    { role: "user", content: "" },
  ]);
  const [temperatureText, setTemperatureText] = useState<string>("0.2");
  const [maxTokensText, setMaxTokensText] = useState<string>("1024");
  const [topPText, setTopPText] = useState<string>("");

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [variants, setVariants] = useState<ReplayVariantResult[]>([]);
  const [compareLeftId, setCompareLeftId] = useState<string>("historical");
  const [compareRightId, setCompareRightId] = useState<string>("");

  const [savingVariant, setSavingVariant] =
    useState<ReplayVariantResult | null>(null);
  const [savePromptVersion, setSavePromptVersion] = useState("");
  const [savePromptName, setSavePromptName] = useState("");
  const [savePromptDesc, setSavePromptDesc] = useState("");
  const [savePromptBusy, setSavePromptBusy] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  const loadConfig = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!options?.silent) {
        setLoading(true);
      }
      setError(null);
      try {
        const next = await fetchReplayConfig();
        setConfig(next);
        const firstEnabled = next.targets.find((item) => item.enabled) ?? null;
        setSelectedTargetId((current) => {
          if (
            current !== "" &&
            next.targets.some((item) => item.id === current && item.enabled)
          ) {
            return current;
          }
          return firstEnabled?.id ?? "";
        });
      } catch (loadError) {
        setError(
          loadError instanceof Error
            ? loadError.message
            : t("replay.loadError"),
        );
      } finally {
        if (!options?.silent) {
          setLoading(false);
        }
      }
    },
    [t],
  );

  useEffect(() => {
    void loadConfig({ silent: configVersion > 0 });
  }, [loadConfig, configVersion]);

  const applySeedToEditor = useCallback(
    (nextSeed: ReplaySeed | null) => {
      if (nextSeed === null) {
        setSystemPrompt("");
        setMessages([{ role: "user", content: "" }]);
        setTemperatureText("0.2");
        setMaxTokensText("1024");
        setTopPText("");
        return;
      }
      const parsed = parseHistoricalLlmInput(nextSeed.historicalInput);
      setSystemPrompt(parsed.systemPrompt);
      setMessages(
        parsed.messages.length > 0
          ? parsed.messages
          : [{ role: "user", content: "" }],
      );
      setTemperatureText(
        parsed.temperature === null ? "" : String(parsed.temperature),
      );
      setMaxTokensText(
        parsed.maxTokens === null ? "" : String(parsed.maxTokens),
      );
      setTopPText(parsed.topP === null ? "" : String(parsed.topP));
    },
    [],
  );

  useEffect(() => {
    applySeedToEditor(seed);
    setVariants([]);
    setCompareLeftId("historical");
    setCompareRightId("");
    setSaveSuccess(null);
  }, [seed, applySeedToEditor]);

  const enabledTargets = useMemo(
    () => (config?.targets ?? []).filter((item) => item.enabled),
    [config],
  );

  const activeTarget: ReplayTargetSummary | null = useMemo(
    () =>
      enabledTargets.find((item) => item.id === selectedTargetId) ??
      enabledTargets[0] ??
      null,
    [enabledTargets, selectedTargetId],
  );

  useEffect(() => {
    if (activeTarget === null) {
      setModel("");
      return;
    }
    setModel((current) => {
      if (
        seed !== null &&
        current === "" &&
        seed.historicalModel !== "" &&
        (activeTarget.allowedModels.length === 0 ||
          activeTarget.allowedModels.includes(seed.historicalModel))
      ) {
        return seed.historicalModel;
      }
      if (
        current !== "" &&
        (activeTarget.allowedModels.length === 0 ||
          activeTarget.allowedModels.includes(current))
      ) {
        return current;
      }
      return activeTarget.defaultModel;
    });
  }, [activeTarget, seed]);

  const composedMessages = useMemo<ReplayMessage[]>(() => {
    const list: ReplayMessage[] = [];
    if (systemPrompt.trim() !== "") {
      list.push({ role: "system", content: systemPrompt });
    }
    for (const msg of messages) {
      if (msg.content.trim() !== "") {
        list.push({ role: msg.role, content: msg.content });
      }
    }
    return list;
  }, [systemPrompt, messages]);

  const parsedTemperature = parseOptionalNumber(temperatureText);
  const parsedMaxTokens = parseOptionalInt(maxTokensText);
  const parsedTopP = parseOptionalNumber(topPText);

  const canSend =
    me.canViewContent &&
    (config?.canReplay ?? false) &&
    activeTarget !== null &&
    model.trim() !== "" &&
    composedMessages.length > 0 &&
    !executing;

  const handleConfirmExecute = async () => {
    if (activeTarget === null) {
      return;
    }
    setExecuting(true);
    setError(null);
    setSaveSuccess(null);
    try {
      const response = await executeReplay({
        targetId: activeTarget.id,
        model: model.trim(),
        messages: composedMessages,
        temperature: parsedTemperature,
        maxTokens: parsedMaxTokens,
        topP: parsedTopP,
        sourceTraceId: seed?.traceId ?? null,
        sourceSpanId: seed?.spanId ?? null,
      });
      const nextIndex = variants.length + 1;
      const variant: ReplayVariantResult = {
        id: response.run.id,
        label: `变体 #${nextIndex} · ${response.modelUsed}`,
        targetName: activeTarget.name,
        systemPrompt,
        messages: [...messages],
        temperature: parsedTemperature,
        maxTokens: parsedMaxTokens,
        topP: parsedTopP,
        response,
        savedPromptVersion: null,
      };
      setVariants((prev) => [variant, ...prev]);
      setCompareRightId(variant.id);
      if (variants.length >= 1 && seed === null) {
        setCompareLeftId(variants[0]!.id);
      }
      setConfirmOpen(false);
      await loadConfig();
    } catch (execError) {
      setError(
        execError instanceof Error
          ? execError.message
          : t("replay.executeFailed"),
      );
      setConfirmOpen(false);
    } finally {
      setExecuting(false);
    }
  };

  const openSaveDialog = (variant: ReplayVariantResult) => {
    const baseSlug = sanitizeVersionBase(
      seed?.promptVersion && seed.promptVersion !== "unversioned"
        ? seed.promptVersion
        : "replay-prompt",
    );
    const suffix = `${Date.now().toString(36).slice(-4)}`;
    setSavingVariant(variant);
    setSavePromptVersion(`${baseSlug}-replay-${suffix}`);
    setSavePromptName(`${variant.label} Prompt`);
    setSavePromptDesc(
      [
        seed !== null ? `源自 Trace ${seed.traceId} / Span ${seed.spanName}` : "来自单次模型回放工作区",
        `模型: ${variant.response.modelUsed}`,
        `耗时: ${variant.response.latencyMs}ms`,
        variant.response.costMicros !== null
          ? `成本: ${formatCostMicros(variant.response.costMicros)}`
          : null,
      ]
        .filter((item): item is string => item !== null)
        .join(" · "),
    );
  };

  const handleSavePromptVariant = async () => {
    if (savingVariant === null) {
      return;
    }
    setSavePromptBusy(true);
    setError(null);
    try {
      const contentToSave =
        savingVariant.systemPrompt.trim() !== ""
          ? savingVariant.systemPrompt
          : savingVariant.messages
              .map((m) => `[${m.role}]\n${m.content}`)
              .join("\n\n");
      const created = await saveReplayPromptVariant({
        promptVersion: savePromptVersion.trim(),
        name: savePromptName.trim() || savePromptVersion.trim(),
        description: savePromptDesc.trim() || undefined,
        status: "active",
        content: contentToSave,
      });
      setVariants((prev) =>
        prev.map((item) =>
          item.id === savingVariant.id
            ? { ...item, savedPromptVersion: created.promptVersion }
            : item,
        ),
      );
      setSaveSuccess(
        `已显式保存为新 Prompt 版本「${created.promptVersion}」（原 Trace、生产指标和当前线上生效 Prompt 均未变更）。`,
      );
      setSavingVariant(null);
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : "保存 Prompt 变体失败",
      );
    } finally {
      setSavePromptBusy(false);
    }
  };

  const leftComparison = useMemo(() => {
    if (compareLeftId === "historical" && seed !== null) {
      return {
        title: `历史锁定结果 · ${seed.historicalModel || "未知模型"}`,
        output: seed.historicalOutput,
        latencyMs: seed.historicalLatencyMs,
        inputTokens: seed.historicalInputTokens,
        outputTokens: seed.historicalOutputTokens,
        costMicros: seed.historicalCostMicros,
        locked: true,
      };
    }
    const found = variants.find((v) => v.id === compareLeftId);
    if (found !== undefined) {
      return {
        title: found.label,
        output: found.response.outputText,
        latencyMs: found.response.latencyMs,
        inputTokens: found.response.usage.inputTokens,
        outputTokens: found.response.usage.outputTokens,
        costMicros: found.response.costMicros,
        locked: false,
      };
    }
    return null;
  }, [compareLeftId, seed, variants]);

  const rightComparison = useMemo(() => {
    const found = variants.find((v) => v.id === compareRightId) ?? variants[0];
    if (found === undefined) {
      return null;
    }
    return found;
  }, [compareRightId, variants]);

  return (
    <div className="space-y-5 p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight">
              {t("replay.title")}
            </h1>
            <Badge variant="outline">Single-Turn</Badge>
            <Badge variant="secondary">Tools Disabled</Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            {t("replay.subtitle")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {seed !== null ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onClearSeed}
            >
              <X size={14} />
              清除历史上下文
            </Button>
          ) : null}
          {config?.canManageTargets ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onOpenSettings}
            >
              <Settings size={14} />
              配置模型目标与预算
            </Button>
          ) : null}
        </div>
      </header>

      {/* Safety & Isolation Guard Strip */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border border-border/80 bg-muted/30 px-4 py-2.5 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <ShieldCheck size={14} className="text-emerald-600" />
          受控单次模型回放
        </span>
        <span>禁止执行真实工具</span>
        <span>
          调试流量独立隔离（
          <code>{activeTarget?.trafficTag ?? "runprism_replay"}</code>
          ），排除生产统计及告警
        </span>
        <span>原 Trace 与线上生效 Prompt 保持不变</span>
      </div>

      {error !== null ? <ErrorAlert message={error} /> : null}
      {saveSuccess !== null ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-700 dark:text-emerald-300">
          <span className="inline-flex items-center gap-2">
            <Check size={15} />
            {saveSuccess}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onOpenPrompts}
          >
            前往 Prompt 注册表
          </Button>
        </div>
      ) : null}

      {/* Permission / Target Configuration Gate */}
      {!me.canViewContent ? (
        <div className="flex items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
          <ShieldAlert size={18} className="mt-0.5 shrink-0 text-amber-600" />
          <div>
            <strong className="block font-medium">
              当前角色无内容回放权限（仅只读查看）
            </strong>
            <p className="mt-1 text-muted-foreground">
              单次模型回放需要 <code>reviewer</code> 或 <code>admin</code>{" "}
              内容访问权限。你可以查看历史元数据，但发送按钮已禁用。
            </p>
          </div>
        </div>
      ) : !loading && enabledTargets.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
          <div className="flex items-start gap-3">
            <AlertTriangle
              size={18}
              className="mt-0.5 shrink-0 text-amber-600"
            />
            <div>
              <strong className="block font-medium">
                当前项目尚未配置可用的回放模型目标，已禁用发送
              </strong>
              <p className="mt-1 text-muted-foreground">
                请项目管理员在「项目设置 → 模型回放」中配置允许的模型服务、每日请求额度与调试预算。在配置完成前，你仍可查看历史结果并做本地编辑预览。
              </p>
            </div>
          </div>
          {config?.canManageTargets ? (
            <Button type="button" size="sm" onClick={onOpenSettings}>
              <Settings size={14} />
              前往配置回放目标
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* Dual-Column Workspace */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* LEFT COLUMN: Locked Historical Reference */}
        <section className="flex flex-col gap-4 rounded-xl border border-border/80 bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
            <div className="flex items-center gap-2">
              <Lock size={15} className="text-muted-foreground" />
              <h2 className="text-base font-semibold">
                {seed !== null ? "历史调用（只读锁定）" : "历史基线参考"}
              </h2>
            </div>
            {seed !== null ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onInspectTrace(seed.traceId)}
              >
                <ExternalLink size={13} />
                查看原 Trace
              </Button>
            ) : null}
          </div>

          {seed === null ? (
            <div className="space-y-4">
              <div className="rounded-lg border border-dashed border-border/80 bg-muted/20 p-4 text-sm text-muted-foreground">
                当前为自由单次调试模式（未锁定历史 Span）。你也可以在任意{" "}
                <strong>Trace 详情 → 执行树</strong> 中选中一条{" "}
                <code>llm.call</code> Span，点击「回放此调用」自动载入历史请求与响应。
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  最近回放审计记录（与生产指标隔离）
                </h3>
                {loading ? (
                  <p className="text-xs text-muted-foreground">加载中…</p>
                ) : (config?.recentRuns.length ?? 0) === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    当前项目暂无回放执行记录。
                  </p>
                ) : (
                  <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
                    {config?.recentRuns.map((run) => (
                      <div
                        key={run.id}
                        className="rounded-lg border border-border/70 bg-muted/20 p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Badge
                              variant={
                                run.status === "completed"
                                  ? "default"
                                  : "destructive"
                              }
                            >
                              {run.status === "completed" ? "成功" : "失败"}
                            </Badge>
                            <strong className="font-mono">{run.model}</strong>
                            <span className="text-muted-foreground">
                              · {run.targetName}
                            </span>
                          </div>
                          <span className="text-muted-foreground">
                            {new Date(run.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-3 text-muted-foreground">
                          <span>耗时 {run.latencyMs}ms</span>
                          <span>
                            Tokens{" "}
                            {run.inputTokens ?? "—"} / {run.outputTokens ?? "—"}
                          </span>
                          <span>成本 {formatCostMicros(run.costMicros)}</span>
                          <span>操作人 {run.actorName}</span>
                          {run.sourceTraceId !== null ? (
                            <button
                              type="button"
                              className="underline hover:text-foreground"
                              onClick={() => onInspectTrace(run.sourceTraceId!)}
                            >
                              来源 Trace
                            </button>
                          ) : null}
                        </div>
                        {run.errorMessage !== null ? (
                          <p className="mt-1.5 text-destructive">
                            {run.errorMessage}
                          </p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2.5 rounded-lg bg-muted/30 p-3 text-xs sm:grid-cols-4">
                <div>
                  <span className="block text-muted-foreground">模型</span>
                  <strong className="font-mono">
                    {seed.historicalModel || "—"}
                  </strong>
                </div>
                <div>
                  <span className="block text-muted-foreground">耗时</span>
                  <strong>{seed.historicalLatencyMs} ms</strong>
                </div>
                <div>
                  <span className="block text-muted-foreground">Tokens</span>
                  <strong>
                    {seed.historicalInputTokens ?? "—"} /{" "}
                    {seed.historicalOutputTokens ?? "—"}
                  </strong>
                </div>
                <div>
                  <span className="block text-muted-foreground">历史成本</span>
                  <strong>{formatCostMicros(seed.historicalCostMicros)}</strong>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>Span:</span>
                <code>{seed.spanName}</code>
                <span>·</span>
                <span>Prompt:</span>
                <code>{seed.promptVersion || "unversioned"}</code>
              </div>

              {parsedSeed?.missingInput ? (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
                  该历史 Span 缺少可用输入内容（可能未采集或已过期）。右侧编辑器已就绪，请手动补充或粘贴输入内容后运行回放。
                </div>
              ) : null}

              {parsedSeed?.strippedTools ? (
                <div className="rounded-lg border border-border/80 bg-muted/30 p-3 text-xs text-muted-foreground">
                  检测到历史请求包含工具定义或 <code>tool</code>{" "}
                  角色消息，载入右侧编辑器时已自动剥离。首版回放严格禁用真实工具执行。
                </div>
              ) : null}

              <div className="space-y-1.5">
                <span className="text-xs font-medium text-muted-foreground">
                  历史请求（锁定）
                </span>
                <pre className="max-h-56 overflow-auto rounded-lg border border-border/70 bg-muted/20 p-3 font-mono text-xs whitespace-pre-wrap break-words">
                  {seed.historicalInput}
                </pre>
              </div>

              <div className="space-y-1.5">
                <span className="text-xs font-medium text-muted-foreground">
                  历史响应（锁定）
                </span>
                <pre className="max-h-72 overflow-auto rounded-lg border border-border/70 bg-muted/20 p-3 font-mono text-xs whitespace-pre-wrap break-words">
                  {seed.historicalOutput}
                </pre>
              </div>
            </div>
          )}
        </section>

        {/* RIGHT COLUMN: Editable Candidate Variant */}
        <section className="flex flex-col gap-4 rounded-xl border border-border/80 bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
            <div className="flex items-center gap-2">
              <Play size={15} className="text-primary" />
              <h2 className="text-base font-semibold">
                候选变体（可编辑单次调用）
              </h2>
            </div>
            {seed !== null ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => applySeedToEditor(seed)}
              >
                <RotateCcw size={13} />
                重置为历史输入
              </Button>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                发送目标服务
              </label>
              {enabledTargets.length > 0 ? (
                <SelectControl
                  value={activeTarget?.id ?? ""}
                  onValueChange={setSelectedTargetId}
                  options={enabledTargets.map((target) => ({
                    value: target.id,
                    label: `${target.name} (${target.provider})`,
                  }))}
                />
              ) : (
                <div className="flex h-9 items-center rounded-md border border-dashed border-border px-3 text-xs text-muted-foreground">
                  未配置启用目标
                </div>
              )}
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                模型
              </label>
              {activeTarget !== null && activeTarget.allowedModels.length > 0 ? (
                <SelectControl
                  value={model}
                  onValueChange={setModel}
                  options={activeTarget.allowedModels.map((item) => ({
                    value: item,
                    label: item,
                  }))}
                />
              ) : (
                <Input
                  value={model}
                  onChange={(event) => setModel(event.target.value)}
                  placeholder="选择目标后输入模型名"
                  disabled={activeTarget === null}
                />
              )}
            </div>
          </div>

          {activeTarget !== null ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              <span className="font-mono truncate">{activeTarget.baseUrl}</span>
              <span>
                今日额度 {activeTarget.todayRequestCount} /{" "}
                {activeTarget.dailyRequestLimit}
                {activeTarget.dailyBudgetMicros !== null
                  ? ` · 成本 ${formatCostMicros(activeTarget.todayCostMicros)} / ${formatCostMicros(activeTarget.dailyBudgetMicros)}`
                  : ""}
              </span>
            </div>
          ) : null}

          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                Temperature (0–2)
              </label>
              <Input
                type="number"
                min={0}
                max={2}
                step="0.1"
                value={temperatureText}
                onChange={(event) => setTemperatureText(event.target.value)}
                placeholder="默认"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                Max Tokens
              </label>
              <Input
                type="number"
                min={1}
                max={16384}
                step="64"
                value={maxTokensText}
                onChange={(event) => setMaxTokensText(event.target.value)}
                placeholder="默认"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                Top P (0–1)
              </label>
              <Input
                type="number"
                min={0}
                max={1}
                step="0.05"
                value={topPText}
                onChange={(event) => setTopPText(event.target.value)}
                placeholder="默认"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              System Prompt（可改写并显式保存为新版本）
            </label>
            <Textarea
              rows={4}
              value={systemPrompt}
              onChange={(event) => setSystemPrompt(event.target.value)}
              placeholder="输入或修改系统提示词…"
              className="font-mono text-xs"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">
                对话输入（仅支持 user / assistant，禁用 tool）
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setMessages((prev) => [...prev, { role: "user", content: "" }])
                }
              >
                <Plus size={12} />
                添加消息
              </Button>
            </div>
            <div className="space-y-2">
              {messages.map((msg, index) => (
                <div
                  key={index}
                  className="space-y-1.5 rounded-lg border border-border/70 p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <SelectControl
                      value={msg.role}
                      onValueChange={(nextRole) =>
                        setMessages((prev) =>
                          prev.map((item, idx) =>
                            idx === index
                              ? {
                                  ...item,
                                  role: nextRole as "user" | "assistant",
                                }
                              : item,
                          ),
                        )
                      }
                      options={[
                        { value: "user", label: "user" },
                        { value: "assistant", label: "assistant" },
                      ]}
                    />
                    {messages.length > 1 ? (
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label="删除消息"
                        onClick={() =>
                          setMessages((prev) =>
                            prev.filter((_, idx) => idx !== index),
                          )
                        }
                      >
                        <Trash2 size={13} />
                      </Button>
                    ) : null}
                  </div>
                  <Textarea
                    rows={3}
                    value={msg.content}
                    onChange={(event) =>
                      setMessages((prev) =>
                        prev.map((item, idx) =>
                          idx === index
                            ? { ...item, content: event.target.value }
                            : item,
                        ),
                      )
                    }
                    placeholder="输入用户或助手历史文本…"
                    className="font-mono text-xs"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3">
            <span className="text-xs text-muted-foreground">
              点击运行后先预览发送目标与完整内容，取消不会发出任何请求。
            </span>
            <Button
              type="button"
              disabled={!canSend}
              onClick={() => setConfirmOpen(true)}
            >
              <Send size={14} />
              预览并运行回放
            </Button>
          </div>
        </section>
      </div>

      {/* Multi-variant Comparison Panel (RP-08d) */}
      {variants.length > 0 ? (
        <section className="space-y-4 rounded-xl border border-border/80 bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-3">
            <div>
              <h2 className="text-base font-semibold">
                变体输出对比（已运行 {variants.length} 次）
              </h2>
              <p className="text-xs text-muted-foreground">
                可自由切换左侧（历史锁定结果或任意变体）与右侧变体对比输出、耗时、Token 与成本，仅在显式点击保存后注册为新 Prompt 版本。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SelectControl
                value={compareLeftId}
                onValueChange={setCompareLeftId}
                options={[
                  ...(seed !== null
                    ? [{ value: "historical", label: "历史锁定结果" }]
                    : []),
                  ...variants.map((v) => ({ value: v.id, label: v.label })),
                ]}
              />
              <span className="text-xs text-muted-foreground">vs</span>
              <SelectControl
                value={rightComparison?.id ?? ""}
                onValueChange={setCompareRightId}
                options={variants.map((v) => ({ value: v.id, label: v.label }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {leftComparison !== null ? (
              <div className="space-y-2.5 rounded-lg border border-border/70 bg-muted/15 p-4">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-sm">{leftComparison.title}</strong>
                  {leftComparison.locked ? (
                    <Badge variant="secondary">只读锁定</Badge>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <Clock3 size={12} /> {leftComparison.latencyMs} ms
                  </span>
                  <span>
                    Tokens {leftComparison.inputTokens ?? "—"} /{" "}
                    {leftComparison.outputTokens ?? "—"}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Coins size={12} />{" "}
                    {formatCostMicros(leftComparison.costMicros)}
                  </span>
                </div>
                <pre className="max-h-80 overflow-auto rounded-md border border-border/60 bg-background p-3 font-mono text-xs whitespace-pre-wrap break-words">
                  {leftComparison.output}
                </pre>
              </div>
            ) : (
              <div className="flex items-center justify-center rounded-lg border border-dashed border-border/70 p-6 text-xs text-muted-foreground">
                再运行一个变体，即可与当前变体并排对比。
              </div>
            )}

            {rightComparison !== null ? (
              <div className="space-y-2.5 rounded-lg border border-primary/40 bg-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-sm">{rightComparison.label}</strong>
                  <div className="flex items-center gap-2">
                    {rightComparison.savedPromptVersion !== null ? (
                      <Badge variant="default">
                        已保存 {rightComparison.savedPromptVersion}
                      </Badge>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => openSaveDialog(rightComparison)}
                      >
                        <BookmarkPlus size={13} />
                        保存为新 Prompt 变体
                      </Button>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <Clock3 size={12} /> {rightComparison.response.latencyMs} ms
                    {leftComparison !== null
                      ? ` (${formatSignedMs(rightComparison.response.latencyMs - leftComparison.latencyMs)})`
                      : ""}
                  </span>
                  <span>
                    Tokens {rightComparison.response.usage.inputTokens ?? "—"} /{" "}
                    {rightComparison.response.usage.outputTokens ?? "—"}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Coins size={12} />{" "}
                    {formatCostMicros(rightComparison.response.costMicros)}
                  </span>
                  <Badge variant="outline">
                    {rightComparison.response.trafficTag}
                  </Badge>
                </div>
                <pre className="max-h-80 overflow-auto rounded-md border border-border/60 bg-background p-3 font-mono text-xs whitespace-pre-wrap break-words">
                  {rightComparison.response.outputText}
                </pre>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* Pre-flight Send Confirmation Dialog (RP-08b) */}
      <Dialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (!executing) {
            setConfirmOpen(open);
          }
        }}
      >
        <DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-[680px]">
          <DialogTitle>确认发送单次模型回放</DialogTitle>
          <DialogDescription>
            请核对发送目标与消息内容。取消不会产生任何网络请求或费用。
          </DialogDescription>

          {activeTarget !== null ? (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-1 gap-2 rounded-lg border border-border/80 bg-muted/30 p-3 sm:grid-cols-2">
                <div>
                  <span className="text-muted-foreground">目标服务：</span>
                  <strong>
                    {activeTarget.name} ({activeTarget.provider})
                  </strong>
                </div>
                <div>
                  <span className="text-muted-foreground">模型：</span>
                  <strong className="font-mono">{model}</strong>
                </div>
                <div className="sm:col-span-2">
                  <span className="text-muted-foreground">请求地址：</span>
                  <code className="break-all">
                    POST {activeTarget.baseUrl}/chat/completions
                  </code>
                </div>
                <div>
                  <span className="text-muted-foreground">流量隔离头：</span>
                  <code>x-runprism-traffic: {activeTarget.trafficTag}</code>
                </div>
                <div>
                  <span className="text-muted-foreground">真实工具执行：</span>
                  <strong className="text-emerald-600">已禁用（仅单次调用）</strong>
                </div>
                <div className="sm:col-span-2">
                  <span className="text-muted-foreground">采样参数：</span>
                  <code>
                    temperature={parsedTemperature ?? "default"}, max_tokens=
                    {parsedMaxTokens ?? "default"}, top_p=
                    {parsedTopP ?? "default"}
                  </code>
                </div>
              </div>

              <div className="space-y-1">
                <span className="font-medium text-muted-foreground">
                  即将发送的 Messages（{composedMessages.length} 条）：
                </span>
                <pre className="max-h-64 overflow-auto rounded-lg border border-border/70 bg-muted/20 p-3 font-mono text-xs whitespace-pre-wrap break-words">
                  {JSON.stringify(composedMessages, null, 2)}
                </pre>
              </div>
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2 pt-2">
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={executing}>
                取消（不发送）
              </Button>
            </DialogClose>
            <Button
              type="button"
              disabled={executing || !canSend}
              onClick={() => void handleConfirmExecute()}
            >
              <Send size={14} />
              {executing ? "调用模型中…" : "确认发送单次调用"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Explicit Save Variant Dialog (RP-08d) */}
      <Dialog
        open={savingVariant !== null}
        onOpenChange={(open) => {
          if (!open && !savePromptBusy) {
            setSavingVariant(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-[560px]">
          <DialogTitle>显式保存为新 Prompt 版本</DialogTitle>
          <DialogDescription>
            此操作仅向 Prompt 注册表新增一条版本记录，原 Trace、生产指标及当前线上生效的 Prompt 均保持不变。
          </DialogDescription>
          <div className="space-y-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                新版本号 (promptVersion)
              </label>
              <Input
                value={savePromptVersion}
                onChange={(event) => setSavePromptVersion(event.target.value)}
                placeholder="support-v2-replay-1"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                显示名称
              </label>
              <Input
                value={savePromptName}
                onChange={(event) => setSavePromptName(event.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                变体说明（自动附带来源与调试指标）
              </label>
              <Textarea
                rows={3}
                value={savePromptDesc}
                onChange={(event) => setSavePromptDesc(event.target.value)}
              />
            </div>
          </div>
          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={savePromptBusy}
              onClick={() => setSavingVariant(null)}
            >
              取消
            </Button>
            <Button
              type="button"
              disabled={savePromptBusy || savePromptVersion.trim() === ""}
              onClick={() => void handleSavePromptVariant()}
            >
              <BookmarkPlus size={14} />
              {savePromptBusy ? "保存中…" : "确认保存新版本"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return null;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

function parseOptionalInt(raw: string): number | null {
  const value = parseOptionalNumber(raw);
  return value === null ? null : Math.trunc(value);
}

function formatCostMicros(costMicros: number | null): string {
  if (costMicros === null) {
    return "未定价";
  }
  return `$${(costMicros / 1_000_000).toFixed(5)}`;
}

function formatSignedMs(delta: number): string {
  return delta >= 0 ? `+${delta}ms` : `${delta}ms`;
}

function sanitizeVersionBase(value: string): string {
  const cleaned = value
    .trim()
    .replace(/[^A-Za-z0-9._:-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned === "" ? "replay-prompt" : cleaned.slice(0, 64);
}
