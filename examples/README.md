# Runprism SDK 示例

这些示例演示已有 Agent 如何接入 Runprism SDK。主目录只包含 Coding
和 Support 两类 Agent；`capabilities/` 存放可复用的单项能力夹具。
Coding 和 Support 主示例的决策都通过 `DEEPSEEK_API_KEY` 调用真实 DeepSeek 模型。
搜索、文件、订单和账单等工具仍然使用可重复的本地夹具，方便稳定复现
Trace；模型、Token 和费用数据来自真实响应。

## 无需模型密钥的演示

按[快速开始](../README.zh-CN.md#快速开始)启动本地开发服务，在仓库根目录执行 `pnpm demo`。脚本使用默认开发管理员，在本地 API（127.0.0.1:4318）新建项目，签发临时上报令牌并在结束时撤销。每次运行保留项目和演示数据，便于打开终端链接复查。

[两条样例](typescript/demo.json)分别模拟计费超时和成功取消。脚本先生成两条来源 Trace，再为三个版本各生成两条评测 Trace。真实 Worker 负责聚合和评分。打开第一份报告，检查 `billing-confirmed` 从通过变为失败的原因，再对照第二份报告查看修复效果。发布检查在本地完成，无需连接 GitHub Actions。

如果只想上报单条 Trace，在启动前为根目录 `.env` 设置非空的本地 `RUNPRISM_INGEST_TOKEN`，然后执行 `node --env-file=.env examples/typescript/first-trace.mjs`。在默认项目的 Traces 页面查看 `support-agent`。

## 启动依赖

在仓库根目录的 `.env` 配置：

```dotenv
DEEPSEEK_API_KEY=your-key
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-flash
```

```bash
pnpm infra:up
pnpm db:migrate
pnpm dev
```

如果本机 Docker 使用非默认 Context：

```bash
DOCKER_CONTEXT=orbstack pnpm infra:up
```

默认 OTLP 地址：

```text
http://127.0.0.1:4318/v1/traces
```

可以通过 `OTEL_EXPORTER_OTLP_ENDPOINT` 覆盖。

## TypeScript

运行全部主 Agent：

```bash
pnpm examples:ts
```

只运行一个 Agent：

```bash
pnpm --filter @runprism/example-typescript start:coding-agent
pnpm --filter @runprism/example-typescript start:support-agent
```

| Agent | 内容 |
| --- | --- |
| `coding-agent` | 端到端修复失败测试：ReAct、仓库检索、工具失败恢复、测试和子 Agent 审查 |
| `support-agent` | 端到端客服处理：客户查询、订阅检查、退款政策、失败重试和合规审查 |

入口：[typescript/src/cli.ts](typescript/src/cli.ts)

ReAct 是共享执行循环，不是示例分类。TypeScript 使用
[react-loop.ts](typescript/src/react-loop.ts)，Python 使用
[react_loop.py](python/react_loop.py)。

底层能力夹具位于 [typescript/src/capabilities](typescript/src/capabilities)：

```bash
pnpm examples:ts:capabilities
pnpm --filter @runprism/example-typescript capability:tool-failure
pnpm --filter @runprism/example-typescript capability:deepseek
```

## Python

同步环境：

```bash
uv sync --project examples/python
```

运行全部主 Agent：

```bash
pnpm examples:python
```

也可以直接运行单个文件：

```bash
uv run --project examples/python python examples/python/coding_agent.py
uv run --project examples/python python examples/python/support_agent.py
```

| Agent | 内容 |
| --- | --- |
| `coding_agent.py` | 仓库检索、文件读取、patch 重试、测试和审查 |
| `support_agent.py` | 客户、订阅、退款政策、失败重试和合规审查 |

底层能力夹具位于 [python/capabilities](python/capabilities)：

```bash
pnpm examples:python:capabilities
```

## DeepSeek 遥测样例

运行 TypeScript 的独立 DeepSeek 完成调用样例：

```bash
pnpm --filter @runprism/example-typescript capability:deepseek
```

运行 Python：

```bash
uv run --directory examples/python python -m capabilities.deepseek
```

DeepSeek 当前官方 OpenAI-compatible 模型名包括 `deepseek-flash` 和
`deepseek-v4-pro`。示例默认使用 `deepseek-flash`，可通过
`DEEPSEEK_MODEL` 覆盖。

价格与高峰/低峰规则见 [../docs/pricing.md](../docs/pricing.md)。

## 查看结果

打开：

```text
http://localhost:3000/console
```

点击 Refresh 后，可以看到新 Trace、执行树、token、费用、耗时、工具错误和已记录的输入输出摘要。

