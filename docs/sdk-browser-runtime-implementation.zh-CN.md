# 浏览器 Runtime 实现与验收记录

记录于 2026-12-16。本轮范围由用户确认为 Runprism；INKAPP 工作区接入与真实任务试点后续执行。本轮实现已合入 main，并按用户要求准备发布 TS/Python SDK `0.3.0`。发布产物与结果以 [sdk-v0.3.0](https://github.com/DraskyChen/Runprism/releases/tag/sdk-v0.3.0) 为准；本轮不执行接收端线上迁移或部署。`0.2.0` 为 Node 版本，浏览器能力从 `0.3.0` 提供。

设计来源：[浏览器 Runtime 设计](sdk-browser-runtime.zh-CN.md)。本文区分已实现能力和尚未通过的验收，不替代原设计中的目标。

## 本轮交付

- 同一个包提供根入口、`/node`、`/browser` 和独立 `/adapters/pi`。根入口按环境选择实现，显式入口重用对应模块，浏览器导出与声明均不包含 `runDataset`。静态版本由构建脚本从 package.json 生成。
- 共享显式 `TelemetryContext`，以及 `startAgentRun`、`startLlmCall`、`startToolCall`、`startRetrieval`、`startSubAgent`。运行提供绑定的 `with*`、`start*` 方法；浏览器不替换宿主的全局 provider/context manager。保留原 Node helper、OpenAI wrapper 和数据集能力。
- Span 结束幂等，结束后修改只计入诊断；业务结束时间先固定，内容完成后导出最终快照。提取器和序列化错误隔离，未结束子调用由根运行收束，根结束后创建子调用返回 no-op。
- 浏览器使用私有 TracerProvider、OTLP protobuf 和 fetch。默认 32 Span / 256 KiB 批次、2 秒间隔、2,048 Span / 4 MiB 队列，最多两个并发请求；根与错误优先，有界淘汰、按 Span 拆批、413 降低批次、429 Retry-After、最多三次重试、60 秒存活时间、401/403 暂停、partial_success 计数。
- 文本内容脱敏后写入现有内容接口。默认单项 256 KiB，最多两个并发上传，与待发送 Span 共用保守的内存预留预算；超限或并发容量不足时放弃新内容并计数。内容失败不会阻塞业务，也不会产生成功引用。该预算约束 SDK 保留的数据，不是对浏览器进程总堆内存的测量保证。
- 浏览器配置每分钟刷新，有效期最多五分钟，过期或读取失败立即降级为 metadata only。根运行采样决定由显式上下文继承；Worker 可传递 W3C 字段与采样决定。宿主使用 `addExpectedChildSpans(n)` 计入其他 realm 创建的后代，协调 Worker flush 后再结束根运行。
- hidden/BFCache 事件只 flush；非 BFCache 离开尝试收束为 partial。keepalive 请求体合计预算 48 KiB。shutdown 移除监听与策略刷新，终止后不安排导出重试。浏览器 flush 返回确认、拒收、待发送及本地丢弃摘要；Node 无参 flush 保留原有调用形式。
- 结构化 Pi 适配器记录模型尝试、工具、SSE usage/TTFT、服务端耗时及业务 ID。缓存输入不重复叠加，缺失 usage 不补零，不把费用零占位值作为真实费用。适配器已验证，尚未接入 INKAPP 的实际事件链。
- `reportFeedback` 先 flush，再在有限期限内重试暂时不可见的 Trace；同一 eventId 保持幂等，浏览器反馈注明客户端声明。

## 服务端与项目管理

迁移为 `apps/server/migrations/031_browser_ingest.sql`。部署此版本前必须先在目标环境执行迁移；本轮仅在新建的隔离测试数据库中执行，测试数据库随后删除。

浏览器 Key 独立存放于 `browser_ingest_keys`，保存 SHA-256 哈希、项目、完整 Origin、app/environment、内容权限、到期/撤销时间与配额。管理员可在项目设置创建、查看记录、撤销 Key；原始 Key 只在创建响应和当前页面中出现一次。轮换通过创建新 Key、更新应用、撤销旧 Key 完成。

| 接口 | 权限 |
| --- | --- |
| `POST /api/v1/projects/:projectId/browser-keys` | 管理员创建 |
| `GET /api/v1/projects/:projectId/browser-keys` | 管理员查看记录，不返回原始 Key 或哈希 |
| `DELETE /api/v1/projects/:projectId/browser-keys/:id` | 管理员撤销 |
| `GET /api/v1/browser/config` | 当前浏览器 Key 的受限策略 |
| `POST /v1/traces` | 浏览器受限 Trace 写入 |
| `POST /api/v1/content` | Key 和项目策略同时允许的文本内容 |
| `POST /api/v1/feedback` | 同项目、同浏览器 Key 所有的 Trace |

浏览器 Key 不能读取内容、Trace、数据集或管理/运行评测；即使服务端使用开发身份模式，也会在业务路由前阻止这些访问。项目和 app/environment 由凭证绑定，客户端项目 header 不改变写入归属。内容引用同时检查项目、Key、状态和到期时间。Trace 所有权区分类别与 Key，浏览器批次遇到跨所有权追加时整体回滚。

CORS 只覆盖上述四个浏览器端点，预检无需凭证，使用有效 Key 中配置的精确 Origin 集合；实际请求再按该 Key 核验 Origin。允许 Content-Type、Authorization，暴露 Retry-After，成功/错误响应均设置相应 CORS 头。Key 不放在 URL，SDK fetch 使用 `credentials: "omit"`。

额度在 PostgreSQL 中按稳定顺序加锁、原子预留，跨服务实例共享。默认 Key 每分钟 120 次请求、每天 50 MiB 总字节和 10 MiB 内容。服务端另设项目每分钟 1,200 次 / 每天 256 MiB 总字节及 50 MiB 内容，IP 每分钟 300 次 / 每天 128 MiB 总字节及 25 MiB 内容；这些属于本轮工程初始值。Key API 可在服务端上限内调整自身额度。HTTP body、解码 Span/事件/属性数量与长度也有限制；单批解码后的存储快照上限 1 MiB，HTTP 与解码存储字节都预留日额度，避免共享资源属性在多个 Span 中展开后绕过存储预算。IP 使用连接对端，不信任任意客户端转发头；部署代理时应评估共享出口配额。

查询与离线/自动评测 selector 支持 `credentialKind: browser | project_token`，筛选使用服务端所有权记录。Trace 详情标识浏览器来源与客户端反馈。缺失 usage 单独计数，Trace Token/费用显示未知，费用规则不将未知成本当作零；总览返回缺失调用数量并提示仅包含已知用量。价格缺失同样保留未知成本。根预期后代数与已到达数量不符时，在等待窗口后标记 sealed_partial。

## 验证记录

| 检查 | 结果与范围 |
| --- | --- |
| 仓库类型检查、架构检查、SDK 元数据、既有 JS 测试 | 通过 `pnpm check`；Python 使用可写 UV 缓存目录运行 |
| SDK 单元测试 | 24 项通过：并发 await/定时器/流消费、绑定 wrapper、采样隔离、结束时间、重复 end、取消收束、错误提取、部分成功、429、413、60 秒 TTL、鉴权暂停和 keepalive 预算 |
| 服务端单元测试 | 129 项通过，其中新增浏览器鉴权、CORS、内容策略、写入归属、过量负载与只写权限验证 |
| Worker 单元测试 | 31 项通过，新增缺失后代、浏览器缺根和未知/零 usage 区分 |
| PostgreSQL/MinIO 集成 | 6 个文件、16 项全部通过；包含新增 Key 哈希/到期/撤销、跨 Key/类别追加原子回滚、内容引用归属、反馈来源与幂等、并发额度及独立内容预算 |
| npm 安装包 | Node 成功/失败烟测、根与显式 Node 入口单例、dataset 导出通过 |
| 浏览器安装包 | esbuild、Vite 构建通过；不安装 Node 类型的消费项目声明检查通过，浏览器模块图无 Node runtime/内置模块 |
| Chromium | 160.0.8195.19：原生 async/await、跨域 protobuf/内容/反馈、Worker、真实导航离开通过 |
| Firefox | 162.0：Linux CI 上原生 async/await、跨域 protobuf/内容/反馈、Worker、真实导航离开通过 |
| WebKit | 27.2：同上通过 |
| Python | Ruff、mypy、10 项测试，以及 wheel/sdist 成功/失败安装烟测通过；契约快照同步生成 |
| Key 管理界面 | 本地模拟 API 下创建、原始值展示、撤销流程通过；截图保存在 `.audit/browser-runtime/browser-key-settings.png` |
| Web 构建 | 通过；修复本机缺失的 tslib 安装目录后重新验证，未改变该依赖版本 |
| 许可证与包体 | 浏览器产物约 123 kB（gzip 约 29 kB）；构建核查所绑定 OTel 依赖均为 Apache-2.0，并生成第三方声明。Node engine 修正为依赖实际要求的 >=22.15.0 |

安装包证据在本地 `artifacts/sdk`；[PR #26 首轮 CI](https://github.com/DraskyChen/Runprism/actions/runs/49757798379) 的九项检查全部通过，包括三浏览器、Node 22.15、Python 3.11/3.12/3.13 和容器构建。首轮数据库任务有三组历史测试因缺少 `RUNPRISM_TEST_DATABASE_URL` 被跳过；本轮补上该变量，要求后续 CI 执行全部 16 项集成测试。CI 和 SDK 发布工作流默认执行 Chromium/Firefox/WebKit 三种引擎以及安装包检查；本地可通过 `SDK_BROWSER_ENGINES` 明确选择实际可运行的引擎，不能将选跑称为全矩阵通过。

## 尚未通过的验收与发布限制

- iOS Safari、Android Chrome 真机后台、恢复、离开及强杀测试尚未执行。单元测试中的 hidden/BFCache 事件分支验证不能替代真机验收，桌面 WebKit 也不能替代 iOS Safari。
- 队列与内存额度是初始工程值，未完成目标移动设备上的持续负载和内存压测。内存队列无法保证断网、系统终止或浏览器共享 keepalive 配额不足时送达。
- INKAPP 实际 `streamFn`、SSE 转换、结算恢复 usage、runId/traceId 持久化与真实任务回查留到下一轮试点；本轮不修改业务协议，不宣称已展示真实 INKAPP 链路。
- 本轮按用户明确要求发布 `0.3.0`，并保留上述真机和试点未验收边界。生产接收端须单独升级并执行迁移 031；SDK 包发布不执行该部署。

接入示例见 [SDK README](../packages/sdk-typescript/README.md)。
