import type { ProjectCapturePolicy } from "@runprism/contracts";
import {
  BellRing,
  Database,
  KeyRound,
  Play,
  Search,
  Siren,
  type LucideIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { ErrorAlert } from "@/components/ui/error-alert";
import { Input } from "@/components/ui/input";
import { SelectControl } from "@/components/ui/field";
import { Separator } from "@/components/ui/separator";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { AlertSettingsSection } from "../operations/OperationsPage.js";
import { ReplaySettingsSection } from "../replay/ReplaySettingsSection.js";
import { ProjectSettings } from "./ProjectSettings.js";
import { fetchCapturePolicy, updateCapturePolicy } from "./api.js";

export type SettingsSection =
  | "projects"
  | "capture"
  | "replay"
  | "notifications"
  | "alerts";

const SETTINGS_GROUPS: Array<{
  label: string;
  items: Array<{
    id: SettingsSection;
    label: string;
    description: string;
    icon: LucideIcon;
  }>;
}> = [
  {
    label: "工作区",
    items: [
      {
        id: "projects",
        label: "项目与凭证",
        description: "项目隔离与 API Token",
        icon: KeyRound,
      },
    ],
  },
  {
    label: "观测",
    items: [
      {
        id: "capture",
        label: "数据采集",
        description: "采样与内容捕获",
        icon: Database,
      },
      {
        id: "replay",
        label: "模型回放",
        description: "受控模型目标、预算与流量标识",
        icon: Play,
      },
    ],
  },
  {
    label: "告警",
    items: [
      {
        id: "notifications",
        label: "通知",
        description: "飞书通知渠道",
        icon: BellRing,
      },
      {
        id: "alerts",
        label: "告警规则",
        description: "阈值与触发条件",
        icon: Siren,
      },
    ],
  },
];

export function SettingsPanel({
  canManage,
  projectId,
  initialSection = "capture",
  onReplayTargetsChange,
}: {
  canManage: boolean;
  projectId: string;
  initialSection?: SettingsSection;
  onReplayTargetsChange?: () => void;
}) {
  const [section, setSection] = useState<SettingsSection>(initialSection);
  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visibleGroups = SETTINGS_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter(
      (item) =>
        normalizedQuery === "" ||
        `${item.label} ${item.description}`
          .toLocaleLowerCase()
          .includes(normalizedQuery),
    ),
  })).filter((group) => group.items.length > 0);

  return (
    <Tabs
      className="settings-layout"
      value={section}
      onValueChange={(value) => setSection(value as SettingsSection)}
      orientation="vertical"
    >
      <aside className="settings-nav" aria-label="设置项">
        <label className="settings-search">
          <Search size={15} />
          <Input
            aria-label="搜索设置"
            placeholder="搜索设置"
            value={query}
            onChange={(event) => {
              const nextQuery = event.target.value;
              setQuery(nextQuery);
              const normalized = nextQuery.trim().toLocaleLowerCase();
              const visibleItems = SETTINGS_GROUPS.flatMap(
                (group) => group.items,
              ).filter(
                (item) =>
                  normalized === "" ||
                  `${item.label} ${item.description}`
                    .toLocaleLowerCase()
                    .includes(normalized),
              );
              const firstItem = visibleItems[0];
              if (
                firstItem !== undefined &&
                !visibleItems.some((item) => item.id === section)
              ) {
                setSection(firstItem.id);
              }
            }}
          />
        </label>
        {visibleGroups.map((group, groupIndex) => (
          <div className="settings-nav-group" key={group.label}>
            <TabsList
              className="settings-nav-list"
              variant="default"
            >
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <TabsTrigger
                    className="settings-nav-item"
                    value={item.id}
                    key={item.id}
                    title={item.description}
                  >
                    <Icon size={16} />
                    <span>{item.label}</span>
                  </TabsTrigger>
                );
              })}
            </TabsList>
            {groupIndex < visibleGroups.length - 1 ? (
              <Separator className="settings-nav-separator" />
            ) : null}
          </div>
        ))}
        {visibleGroups.length === 0 ? (
          <p className="settings-nav-empty">没有匹配的设置</p>
        ) : null}
      </aside>

      <ScrollArea className="settings-pane">
        <TabsContent className="settings-tab-content" value="projects">
          <ProjectSettings
            canManage={canManage}
            projectId={projectId}
          />
        </TabsContent>
        <TabsContent
          className="settings-tab-content"
          value="capture"
        >
          <CaptureSettings canManage={canManage} projectId={projectId} />
        </TabsContent>
        <TabsContent
          className="settings-tab-content"
          value="replay"
        >
          <SettingsContent
            title="模型回放"
            description="配置允许用于单次模型回放的服务端点、模型白名单、每日预算与调试流量标识。"
          >
            <ReplaySettingsSection
              canManage={canManage}
              projectId={projectId}
              onChanged={onReplayTargetsChange}
            />
          </SettingsContent>
        </TabsContent>
        <TabsContent
          className="settings-tab-content"
          value="notifications"
        >
          <SettingsContent
            title="通知"
            description="配置告警触发后的外部通知渠道与发送方式。"
          >
            <AlertSettingsSection
              canManage={canManage}
              projectId={projectId}
              section="notifications"
            />
          </SettingsContent>
        </TabsContent>
        <TabsContent className="settings-tab-content" value="alerts">
          <SettingsContent
            title="告警规则"
            description="按指标、阈值和观察窗口定义异常触发条件。"
          >
            <AlertSettingsSection
              canManage={canManage}
              projectId={projectId}
              section="alerts"
            />
          </SettingsContent>
        </TabsContent>
      </ScrollArea>
    </Tabs>
  );
}

function CaptureSettings({
  canManage,
  projectId,
}: {
  canManage: boolean;
  projectId: string;
}) {
  const [environment, setEnvironment] =
    useState<ProjectCapturePolicy["environment"]>("prod");
  const [captureMode, setCaptureMode] =
    useState<ProjectCapturePolicy["captureMode"]>("metadata_only");
  const [sampleRate, setSampleRate] = useState("100");
  const [version, setVersion] = useState<number | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setSaved(false);
    fetchCapturePolicy(projectId, environment)
      .then((response) => {
        if (active) {
          setCaptureMode(response.policy.captureMode);
          setSampleRate(String(response.policy.sampleRate * 100));
          setVersion(response.policy.version);
          setUpdatedAt(response.policy.updatedAt);
          setError(null);
        }
      })
      .catch((loadError) => {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "无法加载采集策略",
          );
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
  }, [environment, projectId]);

  const save = async () => {
    const percent = Number(sampleRate);
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      setError("采样率必须在 0 到 100 之间。");
      return;
    }
    setSaving(true);
    setSaved(false);
    try {
      const response = await updateCapturePolicy({
        projectId,
        environment,
        captureMode,
        sampleRate: percent / 100,
      });
      setVersion(response.policy.version);
      setUpdatedAt(response.policy.updatedAt);
      setError(null);
      setSaved(true);
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : "无法保存采集策略",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsContent
      title="数据采集"
      description="控制 SDK 发送到 Runprism 的 Trace 与内容范围。"
    >
      {error === null ? null : <ErrorAlert message={error} />}
      {saved ? (
        <div className="settings-success">采集策略已保存并生成新版本。</div>
      ) : null}
      <section className="settings-section">
        <div className="settings-section-heading">
          <h3>采集策略</h3>
          <p>
            策略会按环境生成签名配置，SDK 使用它决定是否上报内容。
          </p>
        </div>
        <div className="settings-form-rows">
          <label className="settings-form-row">
            <span>环境</span>
            <SelectControl
              value={environment}
              ariaLabel="采集环境"
              onValueChange={(value) =>
                setEnvironment(
                  value as ProjectCapturePolicy["environment"],
                )
              }
              options={[
                { value: "prod", label: "Production" },
                { value: "staging", label: "Staging" },
                { value: "dev", label: "Development" },
                { value: "test", label: "Test" },
              ]}
            />
          </label>
          <label className="settings-form-row">
            <span>采集模式</span>
            <SelectControl
              value={captureMode}
              ariaLabel="采集模式"
              onValueChange={(value) =>
                setCaptureMode(
                  value as ProjectCapturePolicy["captureMode"],
                )
              }
              options={[
                { value: "metadata_only", label: "仅元数据" },
                { value: "full", label: "完整内容" },
              ]}
            />
          </label>
          <label className="settings-form-row">
            <span>采样率（%）</span>
            <Input
              value={sampleRate}
              inputMode="decimal"
              min="0"
              max="100"
              type="number"
              onChange={(event) => {
                setSampleRate(event.target.value);
                setSaved(false);
              }}
            />
          </label>
        </div>
        <p className="settings-help">
          “仅元数据”不保存 Prompt、Response 与工具返回内容；“完整内容”
          会保存经过访问控制与保留策略管理的调用内容。
        </p>
        <div className="settings-card-footer">
          <span>
            {version === null
              ? "暂无版本信息"
              : `版本 ${version}${
                  updatedAt === null
                    ? ""
                    : ` · ${new Date(updatedAt).toLocaleString()}`
                }`}
          </span>
          <Button
            size="sm"
            type="button"
            disabled={!canManage || loading || saving}
            onClick={() => void save()}
          >
            {saving ? "保存中…" : "保存采集策略"}
          </Button>
        </div>
        {!canManage ? (
          <p className="settings-help">需要管理员权限才能修改。</p>
        ) : null}
      </section>
    </SettingsContent>
  );
}

function SettingsContent({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="settings-content">
      <header className="settings-content-header">
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
      </header>
      <div className="settings-content-body">{children}</div>
    </div>
  );
}
