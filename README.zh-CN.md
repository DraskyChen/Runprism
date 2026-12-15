<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./.github/assets/brand/readme-header-dark.svg" />
    <img src="./.github/assets/brand/readme-header-light.svg" width="100%" alt="Runprism——看清运行，验证改变" />
  </picture>
</div>

<h1 align="center">面向 AI Agent 的开源可观测与评测平台</h1>

<p align="center">
  追踪每次运行，定位失败步骤，沉淀为数据集，<br />
  在下一次发布前验证改动。
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#架构">架构</a> ·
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
  <img src="https://img.shields.io/badge/open%20source-FF8A5B" alt="开源" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="Apache-2.0 许可证" />
  </a>
</p>

Runprism 把一次完整的 Agent 运行呈现为一条 Trace：模型调用、工具调用、
检索、规划和子 Agent 都在同一棵执行树中。你可以从失败或低质量的运行出发，
定位具体步骤，将其整理为数据集，发起评测，并在发布前比较版本回归。

```text
观测  →  审查  →  沉淀数据  →  评测  →  对比  →  改进
```

## 为什么选择 Runprism

**看到完整执行树，而不是彼此割裂的日志。** 从根 Agent 一直追踪到每次
LLM 调用、Tool 调用、检索和子 Agent，在同一上下文中查看耗时、Token、
成本、状态和错误。

**应用凭证与人的身份边界分开。** SDK 使用独立的机器凭证；控制台使用
OIDC、角色权限、显式内容查看权限、访问审计和保留策略。

**从生产问题闭环到回归测试。** 负反馈、未解决 Review、运行失败和评测失败
都能成为候选数据。创建不可变数据集修订，运行规则或 LLM Judge，并在同一
修订上比较两次运行。

**基于开放标准，也能完全私有化。** 两个 SDK 都基于官方 OpenTelemetry SDK，
通过 OTLP/HTTP 上报。PostgreSQL 是系统记录，MinIO 或任意兼容 S3 的对象
存储保存完整内容。

<div align="center">
  <img src="./.github/assets/trace-detail.png" width="100%" alt="Runprism Trace 详情：父 Agent、LLM Span、失败工具调用、成本、Token 和输入内容" />
  <sub>失败的 Tool 调用仍然和父 Agent、成本、Token、输入内容保持关联。</sub>
</div>

## 快速开始

### 环境要求

- Node.js 24+ 和 pnpm 12+
- Docker 与 Compose
- 仅在开发 Python SDK 时需要 Python 3.11+

```bash
git clone https://github.com/DraskyChen/Runprism.git
cd Runprism
cp .env.example .env

pnpm install
pnpm contracts:build
pnpm infra:up
pnpm db:migrate
pnpm metrics:backfill
pnpm dev
```

打开 [http://localhost:3000/console](http://localhost:3000/console)。本地开发
默认使用 `RUNPRISM_AUTH_MODE=dev`，生产环境必须使用 OIDC。

如果 Docker 使用非默认 Context：

```bash
DOCKER_CONTEXT=orbstack pnpm infra:up
```

想立刻看到真实数据，先在 `.env` 中设置 `JUDGE_API_KEY`，然后运行内置示例：

```bash
pnpm examples:ts
# 或
pnpm examples:python
```

示例 Agent 的决策会调用真实 DeepSeek 模型；工具调用使用可重复的本地夹具。

## 接入第一条 Trace

安装 TypeScript SDK：

```bash
npm install runprism-otel-sdk@0.2.0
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
| TypeScript / Node.js 20+ | `npm install runprism-otel-sdk@0.2.0` | `runprism-otel-sdk` | [npm](https://www.npmjs.com/package/runprism-otel-sdk) |
| Python 3.11+ | `pip install runprism-otel-sdk==0.2.0` | `runprism` | [PyPI](https://pypi.org/project/runprism-otel-sdk/0.2.0/) |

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
| 迁移基础设施名称 | [基础设施迁移](docs/migrating-infrastructure.md) |
| 单团队部署 | [发布运行手册](docs/release-runbook.md) |
| 查看容量证据 | [容量基线](docs/capacity.md) |
| 备份与恢复 | [备份恢复演练](docs/backup-restore.md) |
| 模型价格 | [模型定价](docs/pricing.md) |
| 优化与交付计划 | [优化方案](docs/optimization-plan.zh-CN.md) |

## 许可证

Apache-2.0，见 [LICENSE](LICENSE)。
