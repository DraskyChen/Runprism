import { BrowserKeySettings } from "./BrowserKeySettings.js";
import type {
  ProjectSummary,
  ProjectTokenIssueResponse,
  ProjectTokenScope,
  ProjectTokenSummary,
} from "@runprism/contracts";
import { Check, Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ErrorAlert } from "@/components/ui/error-alert";
import { Input } from "@/components/ui/input";
import {
  createProject,
  fetchProjects,
  fetchProjectTokens,
  issueProjectToken,
  revokeProjectToken,
} from "../projects/api.js";

const TOKEN_SCOPES: Array<{
  value: ProjectTokenScope;
  label: string;
}> = [
  { value: "ingest", label: "上报 Trace" },
  { value: "datasets:read", label: "读取数据集元数据" },
  { value: "datasets:content:read", label: "读取数据集内容" },
  { value: "experiments:run", label: "创建与查询实验" },
];

export function ProjectSettings({
  projectId,
  canManage,
}: {
  projectId: string;
  canManage: boolean;
}) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [tokens, setTokens] = useState<ProjectTokenSummary[]>([]);
  const [projectName, setProjectName] = useState("");
  const [projectSlug, setProjectSlug] = useState("");
  const [tokenName, setTokenName] = useState("");
  const [scopes, setScopes] = useState<ProjectTokenScope[]>(["ingest"]);
  const [issuedToken, setIssuedToken] =
    useState<ProjectTokenIssueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [nextProjects, nextTokens] = await Promise.all([
        fetchProjects(),
        canManage ? fetchProjectTokens(projectId) : Promise.resolve([]),
      ]);
      setProjects(nextProjects);
      setTokens(nextTokens);
      setError(null);
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : "无法加载项目配置",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [canManage, projectId]);

  const currentProject =
    projects.find((project) => project.projectId === projectId) ?? null;

  const submitProject = async () => {
    setSaving(true);
    try {
      const created = await createProject({
        name: projectName.trim(),
        slug: projectSlug.trim(),
      });
      const url = new URL(window.location.href);
      url.searchParams.set("projectId", created.projectId);
      window.location.assign(url.toString());
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : "无法创建项目",
      );
      setSaving(false);
    }
  };

  const submitToken = async () => {
    setSaving(true);
    setIssuedToken(null);
    try {
      const issued = await issueProjectToken(projectId, {
        name: tokenName.trim(),
        scopes,
      });
      setIssuedToken(issued);
      setTokenName("");
      await load();
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : "无法签发 Token",
      );
    } finally {
      setSaving(false);
    }
  };

  const revokeToken = async (tokenId: string) => {
    try {
      await revokeProjectToken(projectId, tokenId);
      await load();
    } catch (revokeError) {
      setError(
        revokeError instanceof Error ? revokeError.message : "无法吊销 Token",
      );
    }
  };

  return (
    <div className="settings-content">
      <header className="settings-content-header">
        <div>
          <h2>项目与凭证</h2>
          <p>创建隔离项目，并为 Agent 与 CI 分别签发最小权限 Token。</p>
        </div>
      </header>
      <div className="settings-content-body">
        {error === null ? null : <ErrorAlert message={error} />}

        <section className="settings-section">
          <div className="settings-section-heading">
            <h3>当前项目</h3>
            <p>{currentProject?.name ?? projectId}</p>
          </div>
          <div className="settings-form-rows">
            <div className="settings-form-row">
              <span>Project ID</span>
              <code className="settings-value-code">{projectId}</code>
            </div>
            <div className="settings-form-row">
              <span>项目标识</span>
              <code className="settings-value-code">
                {currentProject?.slug ?? "—"}
              </code>
            </div>
          </div>
        </section>

        {canManage ? (
          <>
            <BrowserKeySettings projectId={projectId} />
            <section className="settings-section">
              <div className="settings-section-heading">
                <h3>创建项目</h3>
                <p>项目间数据、数据集、评测与配置互相隔离。</p>
              </div>
              <div className="settings-form-rows">
                <label className="settings-form-row">
                  <span>项目名称</span>
                  <Input
                    value={projectName}
                    onChange={(event) => setProjectName(event.target.value)}
                    placeholder="例如：客服 Agent"
                  />
                </label>
                <label className="settings-form-row">
                  <span>项目标识</span>
                  <Input
                    value={projectSlug}
                    onChange={(event) => setProjectSlug(event.target.value)}
                    placeholder="support-agent"
                  />
                </label>
              </div>
              <div className="settings-card-footer">
                <span>项目标识只能包含小写字母、数字和连字符。</span>
                <Button
                  size="sm"
                  type="button"
                  disabled={
                    saving ||
                    projectName.trim() === "" ||
                    projectSlug.trim() === ""
                  }
                  onClick={() => void submitProject()}
                >
                  <Plus size={14} />
                  创建项目
                </Button>
              </div>
            </section>

            <section className="settings-section">
              <div className="settings-section-heading">
                <h3>项目 Token</h3>
                <p>运行时 Token 与 CI Token 应分开签发并限制权限。</p>
              </div>
              <div className="settings-form-rows">
                <label className="settings-form-row">
                  <span>Token 名称</span>
                  <Input
                    value={tokenName}
                    onChange={(event) => setTokenName(event.target.value)}
                    placeholder="例如：support-prod-ingest"
                  />
                </label>
                <div className="settings-form-row token-scope-row">
                  <span>权限范围</span>
                  <div className="token-scope-options">
                    {TOKEN_SCOPES.map((scope) => {
                      const checked = scopes.includes(scope.value);
                      return (
                        <label key={scope.value}>
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(next) =>
                              setScopes((current) =>
                                next === true
                                  ? [...new Set([...current, scope.value])]
                                  : current.filter(
                                      (value) => value !== scope.value,
                                    ),
                              )
                            }
                          />
                          <span>{scope.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>
              <div className="settings-card-footer">
                <span>新 Token 只会显示一次。</span>
                <Button
                  size="sm"
                  type="button"
                  disabled={
                    saving || tokenName.trim() === "" || scopes.length === 0
                  }
                  onClick={() => void submitToken()}
                >
                  <KeyRound size={14} />
                  签发 Token
                </Button>
              </div>

              {issuedToken === null ? null : (
                <div className="issued-token">
                  <div>
                    <strong>Token 已签发</strong>
                    <small>离开页面后无法再次查看完整值。</small>
                  </div>
                  <code>{issuedToken.token}</code>
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(issuedToken.token);
                      setCopied(true);
                    }}
                  >
                    {copied ? <Check size={14} /> : <Copy size={14} />}
                    {copied ? "已复制" : "复制"}
                  </Button>
                </div>
              )}

              <div className="project-token-list">
                {loading ? (
                  <p className="settings-nav-empty">加载 Token…</p>
                ) : tokens.length === 0 ? (
                  <p className="settings-nav-empty">尚未签发 Token。</p>
                ) : (
                  tokens.map((token) => (
                    <div className="project-token-row" key={token.tokenId}>
                      <span>
                        <strong>{token.name}</strong>
                        <small>
                          {token.lastUsedAt === null
                            ? "从未使用"
                            : `最近使用 ${new Date(token.lastUsedAt).toLocaleString()}`}
                        </small>
                      </span>
                      <span className="project-token-scopes">
                        {token.scopes.map((scope) => (
                          <Badge variant="outline" key={scope}>
                            {scope}
                          </Badge>
                        ))}
                      </span>
                      {token.revokedAt === null ? (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          type="button"
                          aria-label={`吊销 Token ${token.name}`}
                          onClick={() => void revokeToken(token.tokenId)}
                        >
                          <Trash2 size={14} />
                        </Button>
                      ) : (
                        <Badge variant="secondary">已吊销</Badge>
                      )}
                    </div>
                  ))
                )}
              </div>
            </section>
          </>
        ) : (
          <p className="settings-nav-empty">需要管理员权限管理项目和 Token。</p>
        )}
      </div>
    </div>
  );
}
