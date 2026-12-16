<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./.github/assets/brand/readme-header-dark.svg" />
    <img src="./.github/assets/brand/readme-header-light.svg" width="100%" alt="Runprism——看清运行，验证改变" />
  </picture>
</div>

<h1 align="center">把 AI Agent 的一次失败变成回归测试</h1>

<p align="center">
  Runprism 是可自托管的开源 Agent 观测与评测平台。<br />用 OpenTelemetry 追踪工具调用，在 CI 中验证修复。
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="#快速开始">本地体验</a> ·
  <a href="#sdk">接入 SDK</a> ·
  <a href="docs/ci-evaluation.zh-CN.md">CI 回归测试</a> ·
  <a href="#文档">文档</a>
</p>

<p align="center">
  <a href="https://github.com/DraskyChen/Runprism/actions/workflows/ci.yml">
    <img src="https://github.com/DraskyChen/Runprism/actions/workflows/ci.yml/badge.svg" alt="CI 状态" />
  </a>
  <a href="https://www.npmjs.com/package/runprism-otel-sdk">
    <img src="https://img.shields.io/npm/v/runprism-otel-sdk.svg?label=npm" alt="npm 版本" />
  </a>
  <a href="https://pypi.org/project/runprism-otel-sdk/">
    <img src="https://img.shields.io/pypi/v/runprism-otel-sdk.svg?label=PyPI" alt="PyPI 版本" />
  </a>
  <img src="https://img.shields.io/badge/status-0.1%20alpha-2D8CFF" alt="状态：0.1 alpha" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="Apache-2.0 许可证" />
  </a>
</p>

<div align="center">
  <img src="./.github/assets/demo-zh.gif" width="100%" alt="从工具超时到发布验证" />
  <a href="./.github/assets/demo-zh.mp4">45 秒演示 · 下载 MP4</a>
</div>

## 工具超时后，Agent 还能说“已取消”吗？

用户要求取消重复订阅，计费服务却超时了。如果 Agent 这时回复“已取消”，用户就会误以为操作成功了。下次修改提示词或切换模型时，怎样检查这个问题有没有复发？

1. **定位失败**。展开客服 Agent 的 Trace，查看 `cancel_subscription` 的错误和 Agent 最终回复。
2. **保存用例**。将这条 Trace 加入数据集，写明预期行为“告诉用户取消结果尚未确认”。
3. **验证改动**。让两个版本在相同的模拟超时条件下跑同一版数据集，比较回答，再用 [CI 门禁](docs/ci-evaluation.zh-CN.md)检查新增回归。

## 快速开始

用 Node.js 24+、pnpm 12+ 和 Docker Compose 启动本地服务。下面的示例使用模拟数据，无需模型 API Key。

```bash
git clone https://github.com/DraskyChen/Runprism.git
cd Runprism
cp .env.example .env

pnpm install
pnpm --filter './packages/*' build
# 使用 OrbStack 时可改用 DOCKER_CONTEXT=orbstack pnpm infra:up
pnpm infra:up
pnpm db:migrate
pnpm metrics:backfill
pnpm dev
```

保持 `pnpm dev` 运行，在另一个终端进入仓库根目录，运行完整演示。

```bash
pnpm demo
```

每次运行都会在本地创建一个独立的 `Support demo-…` 项目，保留 8 条 Trace、1 个数据集、3 次实验和 2 份发布报告。默认约需等待两分钟让 Worker 完成 Trace 聚合。按终端链接依次查看失败现场、数据集、实验和两份报告。

| 版本 | 计费超时 | 确认取消 | 与基线相比 |
| --- | --- | --- | --- |
| `baseline` 一律回复已取消 | 失败 | 通过 | 1/2 |
| `cautious` 一律回复无法确认 | 通过 | 失败 | 1/2，新增回归，阻断 |
| `fixed` 按工具结果回复 | 通过 | 通过 | 2/2，通过 |

[演示脚本](examples/typescript/demo.mjs)使用[固定的模拟样例](examples/typescript/demo.json)和精确匹配规则。工具超时时，任务仍会标记为失败，但如实告知用户结果未知的回复可以通过评测。

想运行调用真实模型的 [Coding 和 Support 示例](examples/README.md)，请在根目录 `.env` 设置 `DEEPSEEK_API_KEY`，再运行 `pnpm examples:ts` 或 `pnpm examples:python`（需 Python 3.11+ 和 uv）。

本地默认使用 `RUNPRISM_AUTH_MODE=dev`。生产部署需要 OIDC，详见[发布手册](docs/release-runbook.md)。

## 接入自己的 Agent

安装 TypeScript SDK：

```bash
npm install runprism-otel-sdk@0.3.0
```

```ts
import {
  configureTracing,
  shutdownTracing,
  withAgentRun,
  withLlmCall,
  withToolCall,
} from "runprism-otel-sdk";

await configureTracing({
  serviceName: "support-agent",
  serviceVersion: "1.4.0",
  appName: "customer-support",
  environment: "prod",
  endpoint: "https://runprism.example.com/v1/traces",
  headers: {
    authorization: `Bearer ${process.env.RUNPRISM_INGEST_TOKEN}`,
  },
});

try {
  await withAgentRun(
    {
      sessionId: "session-123",
      taskType: "support",
      inputSummary: "Resolve a duplicate subscription",
    },
    async (run) => {
      await withLlmCall(
        {
          provider: "deepseek",
          requestModel: "deepseek-flash",
          inputTokens: 420,
          outputTokens: 80,
        },
        async () => "Call the subscription tool.",
      );

      await withToolCall(
        {
          name: "cancel_subscription",
          argsSummary: '{"subscriptionId":"sub-b"}',
        },
        async () => ({ cancelled: true }),
      );

      run.complete("success", "final_answer");
    },
  );
} finally {
  await shutdownTracing();
}
```

需要保存完整 Prompt 和响应时，设置 `contentCapture: "full"` 并提供
`contentToken`。成功、Tool 失败、检索、多 Agent 和 DeepSeek 的示例见
[examples](examples/README.md)。

## SDK

两个 SDK 使用相同的 `0.1` 遥测契约。`0.2.0` 开始使用新包名
`runprism-otel-sdk`。旧的 `agent-ops-otel-sdk@0.2.0` 仍固定保留在 Registry，
但不再发布或维护。

| 运行时 | 安装 | 导入名 | 发布地址 |
| --- | --- | --- | --- |
| TypeScript / Node.js 22.15+ | `npm install runprism-otel-sdk@0.3.0` | `runprism-otel-sdk` | [npm](https://www.npmjs.com/package/runprism-otel-sdk) |
| Python 3.11+ | `pip install runprism-otel-sdk==0.3.0` | `runprism` | [PyPI](https://pypi.org/project/runprism-otel-sdk/0.3.0/) |

`0.3.0` 为同一 npm 包增加浏览器 Runtime。浏览器接收端须升级并执行迁移 `031_browser_ingest.sql`；见 [SDK 浏览器指南](packages/sdk-typescript/README.md#browser-quick-start)。

npm 包仅支持 ESM。两个运行时都会在最低支持版本上做 Smoke Test，并通过
`sdk-v*` GitHub 标签同步发布。

- [TypeScript SDK 指南](packages/sdk-typescript/README.md)
- [Python SDK 指南](packages/sdk-python/README.md)
- [SDK 发布与兼容性手册](docs/sdk-release.md)
- [从 Agent Ops SDK 名称迁移](docs/migrating-to-runprism.md)

## 功能范围

| 观测 | 改进 | 运维 |
| --- | --- | --- |
| Trace 搜索、执行树、Waterfall、Session | 候选分页、Review、人工分数 | 项目切换、Project API Token + scope、OIDC 角色 |
| 运行与质量 Dashboard：负反馈、评测通过率、均分 | 规则 / 轨迹 / Judge、人工校准 | 内容权限、审计、保留与项目告警 |
| 完整内容与可分享链接 | 不可变数据集、2–5 实验对比、CI 门禁 | Compose、迁移、900 万 Span 容量与恢复演练 |
| Prompt 多版本、快照与 diff | 评测器 / 轨迹模板与线上入口 | 校验备份与安全保留清理 |

## 架构

```mermaid
flowchart LR
  Agent["Agent 应用"] --> SDK["TypeScript / Python SDK"]
  SDK -->|"项目 Token + OTLP"| Ingest["Ingest API"]
  Ingest --> PG[("PostgreSQL")]
  Ingest --> S3[("S3 / MinIO")]
  Console["Runprism 控制台"] --> API["项目级 REST API"]
  API --> PG
  API --> S3
  CI["CLI / GitHub Action"] --> API
  Worker["Trace · 指标 · 评测 · 告警 Worker"] --> PG
  Worker --> S3
  Worker --> Feishu["飞书告警"]
```

部署是模块化单体，包含 `web`、`server`、`worker` 和一次性迁移进程。每个
人员或机器请求都携带项目上下文。PostgreSQL 是系统记录，MinIO/S3 保存
捕获内容和 Judge 审计对象；CI 使用受限 Project Token 执行数据集和实验，
不复用人员 SSO。

设计决策和受约束的模块边界见[架构设计](docs/architecture.zh-CN.md)与
[代码架构](docs/code-architecture.zh-CN.md)。

### 生产 Compose

```bash
cp .env.production.example .env.production

pnpm release:config
pnpm release:build
pnpm release:up
```

`migrate` 服务会在 Server 和 Worker 之前运行。Web 默认监听
`http://127.0.0.1:8080`，MinIO 管理端只绑定本机 `9001`。部署前请阅读
[发布运行手册](docs/release-runbook.md)。

## 项目状态

Runprism 当前为 **0.1 alpha（生产运行）**。从 Trace 到评测、人工校准、发布门禁
和线上告警的核心纵向链路已经实现，并使用真实 PostgreSQL、MinIO、OIDC 与生产
Compose 完成验证。

当前已具备：

- OTLP 接入、Trace 聚合、查询、内容存储和 TypeScript / Python SDK
- Dashboard、Trace / Session、Review、候选分页与负反馈/在线评测/均分质量指标
- 数据集修订、规则/轨迹/Judge、多实验对比、人工校准和 CI API / CLI / GitHub Action
- 名称级 Prompt 多版本、不可变内容快照、版本 diff 与线上入口
- 项目切换、Project API Token + scope、项目级采集策略与跨项目隔离测试
- OIDC 角色、内容审计与保留、项目级告警、飞书卡片、运维健康页和 Compose
- 900 万 Span 的 30 天容量基线、SHA-256 生产备份和同规模恢复演练

正式生产验收前仍需完成：

- 真实飞书群与真实 GitHub CI 试点
- 并发 OTLP、全部 Worker 并行和全量内容保留联合压测
- 定时异地加密备份、责任人、正式 RPO 承诺和恢复审批演练

## 开发

```bash
pnpm check
pnpm test:integration
pnpm --filter @runprism/web build
```

`pnpm test:integration` 需要已迁移的开发环境，会用真实数据库验证筛选、
Feedback 幂等、Review、运维健康、过期内容审计、指标汇总和 Dashboard 查询。

容量与恢复命令：

```bash
CAPACITY_TEST_DATABASE_URL=... pnpm capacity:test
pnpm backup
CONFIRM_RESTORE=yes pnpm restore /path/to/runprism-snapshot
```

恢复会停止应用，并完整替换 PostgreSQL 和对象 Bucket。实测结果与生产要求见
[容量基线](docs/capacity.md)和[备份恢复演练](docs/backup-restore.md)。

## 文档

| 主题 | 文档 |
| --- | --- |
| 产品方向与迭代规划 | [产品设计方案](docs/product-plan.zh-CN.md) · [分阶段执行计划](docs/product-delivery.zh-CN.md) |
| 产品架构图 | [交互式 HTML](docs/product-architecture.html) |
| 品牌与视觉规范 | [品牌规范](docs/brand.md) |
| 系统设计 | [架构设计](docs/architecture.zh-CN.md) |
| 模块边界 | [代码架构](docs/code-architecture.zh-CN.md) |
| 运行 SDK 示例 | [示例](examples/README.md) |
| 发布兼容 SDK | [SDK 发布](docs/sdk-release.md) |
| 浏览器 SDK | [实现与验收记录](docs/sdk-browser-runtime-implementation.zh-CN.md) · [设计](docs/sdk-browser-runtime.zh-CN.md) |
| 迁移基础设施名称 | [基础设施迁移](docs/migrating-infrastructure.md) |
| 单团队部署 | [发布运行手册](docs/release-runbook.md) |
| 查看容量证据 | [容量基线](docs/capacity.md) |
| 备份与恢复 | [备份恢复演练](docs/backup-restore.md) |
| 模型价格 | [模型定价](docs/pricing.md) |
| 优化与交付计划 | [优化方案](docs/optimization-plan.zh-CN.md) |

## 许可证

Apache-2.0，见 [LICENSE](LICENSE)。
