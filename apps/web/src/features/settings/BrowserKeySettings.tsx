import { useEffect, useRef, useState } from "react";
import type {
  BrowserKeyInput,
  BrowserKeyIssueResponse,
  BrowserKeyRecord,
} from "@runprism/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { ErrorAlert } from "@/components/ui/error-alert";
import { Badge } from "@/components/ui/badge";
import {
  fetchBrowserKeys,
  issueBrowserKey,
  revokeBrowserKey,
} from "../projects/api.js";
export function BrowserKeySettings({ projectId }: { projectId: string }) {
  const [keys, setKeys] = useState<BrowserKeyRecord[]>([]);
  const [issued, setIssued] = useState<BrowserKeyIssueResponse | null>(null);
  const [name, setName] = useState("");
  const [appName, setAppName] = useState("");
  const [origins, setOrigins] = useState("");
  const [environment, setEnvironment] =
    useState<BrowserKeyInput["environment"]>("test");
  const [expiresAt, setExpiresAt] = useState(() =>
    new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10),
  );
  const [contentEnabled, setContentEnabled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const project = useRef(projectId);
  project.current = projectId;
  useEffect(() => {
    let cancelled = false;
    setIssued(null);
    setKeys([]);
    setError(null);
    void fetchBrowserKeys(projectId)
      .then((value) => {
        if (!cancelled) setKeys(value);
      })
      .catch((value: unknown) => {
        if (!cancelled) setError(String(value));
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);
  const refresh = async () => {
    const value = await fetchBrowserKeys(projectId);
    if (project.current === projectId) setKeys(value);
  };
  const submit = async () => {
    setSaving(true);
    setIssued(null);
    setError(null);
    try {
      const value = await issueBrowserKey(projectId, {
        name,
        appName,
        origins: origins.split(/[\s,]+/).filter(Boolean),
        environment,
        expiresAt: new Date(`${expiresAt}T23:59:59`).toISOString(),
        contentEnabled,
      });
      if (project.current === projectId) {
        setIssued(value);
        await refresh();
      }
    } catch (value) {
      if (project.current === projectId)
        setError(value instanceof Error ? value.message : "无法创建浏览器 Key");
    } finally {
      setSaving(false);
    }
  };
  const revoke = async (id: string) => {
    try {
      await revokeBrowserKey(projectId, id);
      if (project.current === projectId) {
        if (issued?.record.id === id) setIssued(null);
        await refresh();
      }
    } catch (value) {
      setError(value instanceof Error ? value.message : "无法撤销浏览器 Key");
    }
  };
  return (
    <section className="settings-section">
      <div className="settings-section-heading">
        <h3>浏览器公开写入 Key</h3>
        <p>用于前端直报，可放入浏览器配置。来源、状态与反馈均由客户端声明。</p>
      </div>
      {error === null ? null : <ErrorAlert message={error} />}
      <div className="settings-form-rows">
        <label className="settings-form-row">
          <span>Key 名称</span>
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="studio-test"
          />
        </label>
        <label className="settings-form-row">
          <span>绑定应用</span>
          <Input
            value={appName}
            onChange={(event) => setAppName(event.target.value)}
            placeholder="inkapp-ai-studio"
          />
        </label>
        <label className="settings-form-row">
          <span>允许的 Origin</span>
          <Input
            value={origins}
            onChange={(event) => setOrigins(event.target.value)}
            placeholder="https://studio.example.com，多个用空格分隔"
          />
        </label>
        <label className="settings-form-row">
          <span>环境</span>
          <select
            value={environment}
            onChange={(event) =>
              setEnvironment(
                event.target.value as BrowserKeyInput["environment"],
              )
            }
            aria-label="浏览器 Key 环境"
          >
            {["test", "dev", "staging", "prod"].map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label className="settings-form-row">
          <span>到期日期</span>
          <Input
            type="date"
            value={expiresAt}
            onChange={(event) => setExpiresAt(event.target.value)}
          />
        </label>
        <label className="settings-form-row">
          <span>允许文本内容</span>
          <span className="inline-flex items-center gap-2">
            <Checkbox
              checked={contentEnabled}
              onCheckedChange={(value) => setContentEnabled(value === true)}
            />{" "}
            同时受项目的内容采集策略限制
          </span>
        </label>
      </div>
      <div className="settings-card-footer">
        <span>
          默认每分钟 120 次请求，每天 50 MiB 写入、10 MiB 内容。原始 Key
          仅显示一次。
        </span>
        <Button
          size="sm"
          type="button"
          disabled={
            saving ||
            !name.trim() ||
            !appName.trim() ||
            !origins.trim() ||
            !expiresAt
          }
          onClick={() => void submit()}
        >
          创建浏览器 Key
        </Button>
      </div>
      {issued === null ? null : (
        <div className="issued-token">
          <div>
            <strong>浏览器 Key 已创建</strong>
            <small>
              复制后配置到应用；轮换时创建新 Key，切换应用后撤销旧 Key。
            </small>
          </div>
          <code>{issued.key}</code>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void navigator.clipboard
                .writeText(issued.key)
                .catch(() => setError("无法复制，请手动复制 Key"));
            }}
          >
            复制 Key
          </Button>
        </div>
      )}
      <div className="project-token-list">
        {keys.length === 0 ? (
          <p className="settings-nav-empty">尚未创建浏览器 Key。</p>
        ) : (
          keys.map((key) => (
            <div className="project-token-row" key={key.id}>
              <span>
                <strong>{key.name}</strong>
                <small>
                  {key.appName} · {key.environment} · 到期{" "}
                  {new Date(key.expiresAt).toLocaleDateString()}
                </small>
                <small>{key.origins.join(" · ")}</small>
              </span>
              {key.revokedAt !== null ? (
                <Badge variant="secondary">已撤销</Badge>
              ) : Date.parse(key.expiresAt) < Date.now() ? (
                <Badge variant="secondary">已过期</Badge>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void revoke(key.id)}
                >
                  撤销
                </Button>
              )}
            </div>
          ))
        )}
      </div>
    </section>
  );
}
