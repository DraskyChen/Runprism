# Runprism 优化方案（团队内部使用）

日期：2026-12-10
基线：`main` @ `c14f9d7`
定位：服务团队自己的 Agent 研发，优先级以"每周真实在用、能拦住回归"为准，不以对标 Langfuse 功能为准。

## 1. 目标与衡量标准

Runprism 已经具备从 Trace 到评测的完整功能面，下一阶段的问题不是功能少，而是团队能不能低成本地接入、每天用起来，并且在发布前真正拦住回归。方案围绕三个可衡量目标展开：

| 目标 | 衡量标准 |
| --- | --- |
| 接入快 | 一个新 Agent 从零到看到第一条完整 Trace（含 Token 和成本）不超过 30 分钟，业务代码改动不超过 10 行 |
| 发布前能拦回归 | 每个主力 Agent 都有至少一个回归数据集，在 CI 中自动跑评测，指标低于基线时阻断合并 |
| 线上问题主动找人 | 失败率、P95 延迟、成本、在线评测通过率异常时，5 分钟内推送到团队 IM |

## 2. 现状判断

值得保留并继续投入的部分：基于 OpenTelemetry 的 SDK 和 OTLP 接入边界、PostgreSQL + 对象存储的存储方案、不可变数据集修订、规则评测与 LLM Judge、在线评测自动化（`evaluation_automations`），以及内容权限与审计。这些是内部平台的骨架，设计质量很好，不需要推倒。

当前阻碍内部使用的主要缺口如下。

**回归评测没法进 CI。** 评测运行通过 `agent.eval.case_id` 把候选 Trace 和数据集用例匹配起来（`apps/server/migrations/006_evaluation_runs.sql`），但"拿数据集逐条跑 Agent 并打上 case_id"这一步完全留给用户手工完成。SDK 只暴露了 `evalCaseId` 字段（`packages/sdk-typescript/src/tracing.ts:42`），没有提供执行器；机器凭证只能写 `/v1/traces`，读取数据集、创建评测运行等 `/api/v1/*` 接口都要求人员登录。所以"发布前验证"目前只能在控制台里手动点。

**接入全靠手工包装。** SDK 只提供 `withAgentRun`、`withLlmCall`、`withToolCall` 等手动包装函数，Token 用量需要调用方自己传入，`runtime.ts` 中 `instrumentations: []` 为空。每接一个 Agent 都要在每个模型调用点改代码，这是内部推广最大的摩擦。

**没有告警。** server 和 worker 中没有告警、Webhook 或通知相关代码。在线评测已经能打分，但分数下降不会有人知道，只能靠人每天打开 Dashboard。

**模型价格维护成本高。** 价格存放在 `price_versions` 表里，但只能通过 SQL 迁移写入（`002_deepseek_pricing.sql`）。团队每引入一个新模型或遇到一次调价，就要写一个迁移。Judge 配置虽然支持任意 OpenAI 兼容端点，变量名却叫 `DEEPSEEK_*`，容易误导。

**不同 Agent 的数据混在一起。** Trace 和指标上有 `app_name`，但它由 SDK 自报，服务端不校验；整个部署只有一个 `RUNPRISM_INGEST_TOKEN`。数据集、评测器、Prompt 和在线评测自动化都是全局的，控制台里的"workspace"只是文案。Agent 一多，Dashboard、候选数据和评测器列表都会互相干扰，凭证泄露或某个 Agent 需要停用时也无法单独吊销。

**生产验收未完成。** README 列出的目标环境构建验收、30 天热数据压测、RPO/RTO 和异地备份都还没做。内部平台一旦成为发布流程的一部分，它挂掉就会阻塞发布。

**已有能力的设计问题。** 除了上面的缺口，已经实现的能力也有几处设计会在实际使用中断掉或变得低效：默认只记录元数据，导致 Trace 无法入集、无法用 Judge 评测；一次评测运行只能用一个评测器，对比只能两两进行；LLM Judge 只看最终输出，不看执行轨迹；人工 Review 没有判定结果，无法校准 Judge；候选池硬上限 500 条且计数不准；延迟分桶上限 60 秒；Prompt Registry 只存元数据。具体分析和方案见第 3 节 P0-5、P0-6 和 P1-5 至 P1-8。

各优化项标注了来源：【主流】表示 Langfuse 或 Phoenix 已有对应做法（2026-12-10 查证）；【自有】表示基于本项目代码和场景的判断，没有直接参照。

## 3. 优化项

### P0-1 回归评测接入 CI

这是让平台从"可以看"变成"必须用"的关键一步。

方案分三部分。第一，为项目凭证（见 P0-4A）开放一组受限的只读和触发接口：读取指定数据集修订的用例、创建实验、查询实验结果，用独立的 scope 控制（`datasets:read`、`datasets:content:read`、`experiments:run`，定义见 P0-4A），不复用人员会话。第二，在 TS 和 Python SDK 中提供数据集执行器，例如 `runDataset({ datasetId, revision, run: async (item) => agent(item.input) })`。执行器负责拉取用例、并发执行、自动注入 `evalCaseId` 和 `serviceVersion`、flush Trace、创建实验（P0-5A）并等待结果。执行器支持 Prompt 变体实验：调用方可以传入 `prompt: { name, content }`，内容可以来自文件、分支或未提交的草稿；首版只按内容哈希生成版本号写入每条 Trace 的 `promptVersion`（`promptVersion = contentHash`），不依赖 Prompt 快照接口；P0-5B 提供最小快照存储后，执行器再同时登记内容快照。同一数据集对多个变体各跑一次即得到可对比的多个实验。第三，提供一个 CLI（`runprism eval run --baseline-experiment <experimentId> --fail-on-regression`），参数从一开始就以实验为单位，避免 P0-5 之后改接口；返回码和逐用例差值摘要可以直接用于 CI。

门禁阈值要考虑模型输出的随机性【自有】：同一版本跑两次，LLM Judge 分数也会波动。阈值不能设成"任何下降都失败"，而应基于试点中同一基线重复运行测得的波动范围设定（例如分数下降超过波动范围、或出现指定数量的"通过变失败"用例才阻断），否则门禁会频繁误报、很快被团队绕过。团队 CI 以 GitHub Actions 为主（2026-12-10 确认），因此同时提供一个 GitHub Action（例如 `runprism/eval-action`）：项目 Token 通过仓库 Secret 传入，执行完成后用 `GITHUB_TOKEN` 在 PR 上发表或更新一条评论，包含各分数相对基线的差值、退化用例列表和 Trace 链接，并写入 Job Summary。CLI 保持与 CI 平台无关，其他 CI 直接调用 CLI 即可。

CI 中的数据安全：数据集用例的输入和期望输出属于敏感内容，读取需要 `datasets:content:read` scope，并按 P0-4A 写入访问审计。CLI 和 GitHub Action 默认不把用例输入、期望输出和模型输出打印到 CI 日志、Job Summary 或 PR 评论，只输出用例 ID、分数、通过状态和需要登录才能打开的 Trace 链接；需要调试时由本地运行或显式开关输出，且开关不建议在 CI 中开启。CI Token 存为仓库或 Environment Secret，只在可信分支的工作流中使用：允许 `push` 到受保护分支和来自同仓库分支的 `pull_request`；不在 `pull_request_target` 中执行 PR 代码，不向 fork 的 PR 暴露 Secret；建议用 GitHub Environment 加保护规则限制可使用该 Secret 的分支。

依赖：P0-4A（项目 Token 与 scope）和 P0-5A（实验记录与多评测器运行），不依赖 P0-4B 和 P0-5B。在 P0-4B 完成前，CI 门禁只在试点项目中使用。

验收标准：试点 Agent 在 GitHub Actions 中跑完一个 20 条用例的数据集，指标相对基线实验的下降超过设定阈值时 job 失败，PR 评论里能看到退化的用例和对应 Trace 链接；同一基线连续运行两次不会误报失败。

### P0-2 降低接入成本：OpenAI 兼容包装器 + 接入端兼容社区语义约定【主流】

团队的 Agent 框架不限，主要模型是 DeepSeek（2026-12-10 确认）。因此不为每个框架单独写适配器，而是分两部分。

第一，OpenAI 兼容客户端包装器：TS 侧为 `wrapOpenAI(client)`，Python 侧为 `wrap_openai(client)`。包装后自动创建 LLM Span，从响应的 `usage` 字段读取输入、输出和缓存 Token（DeepSeek 的缓存命中 Token 要单独映射，价格表已区分缓存命中与未命中），并支持流式响应（在流结束时补齐用量）。DeepSeek 走 OpenAI 兼容协议，这一个包装器就能覆盖团队主力模型；通义、Kimi 等其他兼容模型也能直接使用。工具调用提供装饰器形式（`@trace_tool`），减少嵌套回调。

第二，接入端兼容社区语义约定。契约文件已经把 `otel_genai`、`openinference`、`openllmetry` 列为互通来源，但状态是 `planned`（`packages/contracts/schema/runprism.schema.yaml:406`）；目前接入只识别 Runprism 自己的 Span 类型，其他 Span 会被归为 `custom`。方案是在 Ingest 归一化阶段增加映射：把 OpenInference 的 `openinference.span.kind`（LLM、TOOL、AGENT、CHAIN、RETRIEVER）和 `llm.token_count.*`、`input.value` / `output.value`，以及 OTel GenAI 的 `gen_ai.operation.name`、`gen_ai.usage.*`、`gen_ai.request.model` 映射为 Runprism 的 Span 类型、Token 和内容；Trace 没有 `agent.run` 根 Span 时，以实际根 Span 作为本次运行；无法识别的属性保留到元数据中，不丢弃。这样使用 LangChain、LlamaIndex、CrewAI、OpenAI Agents SDK 等框架的团队，可以直接用 OpenInference 或 OpenLLMetry 的现成插桩接入，只需把 OTLP endpoint 和 Token 指向 Runprism。

参照：Langfuse 的 OTLP 端点会把 `gen_ai.*`、OpenInference 和 MLflow 属性映射到自己的数据模型，无法识别的属性放入 metadata，并要求 Trace 有根 Span。注意 OTel GenAI 约定目前仍处于 Development 状态，属性名可能变化，映射表需要版本化并有测试样例覆盖。

验收标准：现有示例 Agent 改用包装器后，业务代码中不再出现手动传入的 Token 数，Trace 中的 Token（含 DeepSeek 缓存命中）和成本与手动版本一致；一个使用 OpenInference 插桩的 LangChain 示例不改 Runprism SDK 即可上报，Trace 详情中能正确显示 LLM、工具和检索步骤及 Token。

### P0-3 告警与通知

在 worker 中新增告警评估任务，复用已有的指标汇总（`metrics-rollup`）和在线评测结果，不新建数据管道。首版支持四类规则：失败率、P95 延迟、单位时间成本、在线评测通过率，规则归属于项目，并可以按应用、环境、任务类型过滤，并设置窗口和阈值。通知渠道首版只做飞书（2026-12-10 确认）：使用飞书群自定义机器人 Webhook，开启签名校验，Webhook 地址和签名密钥按项目配置并加密存储；消息使用卡片格式，包含规则名、项目与环境、当前值与阈值、触发窗口，以及"查看样例 Trace"和"打开 Dashboard"按钮。通用 Webhook 作为第二渠道，接口留好即可，不在首版实现。告警消息里必须带上触发窗口内的样例 Trace 链接，点进去能直接排障。需要做去重和恢复通知，避免刷屏。

验收标准：人为注入一批失败的工具调用后，5 分钟内飞书群收到包含 Trace 链接的告警卡片；恢复后收到恢复卡片；同一事件在窗口内只推送一次；签名密钥错误时发送失败会在运维页显示。

### P0-4 轻量项目隔离

结论：引入"项目"（Project），不做 Workspace 或组织层，暂不做按项目授权。数据归属参考 Langfuse，由服务端根据项目凭证决定，数据集、评测器、Prompt 按项目归属；权限参考 Phoenix，沿用现有的全局 viewer / reviewer / admin 角色。Langfuse 也把按项目授权作为进阶的付费能力，"先隔离数据、后隔离权限"是被验证过的顺序。

分两个可独立验收的阶段交付：P0-4A 完成数据模型与 Token，保证写入可靠归属到项目；P0-4B 让所有查询和界面强制带项目上下文，并通过跨项目越权测试。P0-4B 完成前，只允许 default 项目和一个试点项目使用，不接入第二个正式项目。

数据模型（P0-4A）。新增 `projects` 表（id、slug、名称），创建 default 项目并把现有数据全部迁移进去。需要直接增加 `project_id` 的表分四类：

| 类别 | 表 | 说明 |
| --- | --- | --- |
| 观测与反馈 | `sessions`、`traces`、`feedback`、`trace_reviews`、`trace_candidate_dismissals` | Trace 归属由上报 Token 决定 |
| 接入、内容与审计 | `ingest_batches`、`ingest_rejects`、`content_objects`、`content_access_log` | 现在 `ingest_batches` 和 `content_objects` 只有自报的 `owner_app`（`content_objects` 的 `ownerApp` 直接取自请求体，`apps/server/src/http/routes/content.ts:49`），`ingest_rejects` 可能没有 `trace_id`，都无法从 Trace 可信推导；配额、运维统计、内容保留和访问审计都按项目进行 |
| 资源与评测 | `datasets`、`evaluator_versions`、`evaluation_runs`、`evaluation_automations`、`evaluation_deep_review_rules`、`prompt_registry` | 资源归属于创建它的项目 |
| 指标与任务 | `trace_metrics_hourly`、`trace_metric_rollup_jobs`，以及 `trace_aggregation_jobs`、`evaluation_jobs`、`evaluation_automation_executions`、`judge_calls` | 指标表主键需加入 `project_id` 重建；汇总任务目前以 `bucket_start` 为主键，需改为按项目和时间桶；其他 worker 任务冗余 `project_id`，便于按项目统计积压、失败和 Judge 成本 |

`spans`、`span_events`、`dataset_revisions`、`dataset_items`、`evaluation_cases` 等纯子表通过父表归属，不冗余存储；`price_versions` 保持全局。`owner_app` 保留为展示字段，不再作为归属依据。

Session 使用项目内复合主键：`sessions` 目前以全局 `session_id` 为主键（`001_initial.sql:4`），而 Session ID 由业务自行生成（README 示例即为 `"session-123"`），不同项目同名是正常情况而非攻击。因此主键改为 `(project_id, session_id)`，`traces` 上的 Session 关联和 `traces_session_idx` 同步改为带 `project_id`，所有按 Session 查询都带项目条件。`trace_id` 则不同：它由 OTel 随机生成，跨项目重复基本只可能是恶意写入，因此保留全局主键并在写入时拒绝（见下文）。

项目级表的统一规则：P0-4 之后新建的任何项目级表（包括 P0-5 的分数配置、实验、实验与评测器关联、Prompt 快照，以及 P0-3 的告警规则与通知配置）一律在建表时带 `project_id`，资源名称类唯一约束一律以 `project_id` 开头，仓储查询从第一版起强制项目条件，并纳入 P0-4B 的跨项目越权测试集。

唯一约束改为项目内唯一：`datasets_name_unique_idx` 从 `lower(name)` 改为 `(project_id, lower(name))`，`evaluator_versions` 从 `(name, version)` 改为 `(project_id, name, version)`，`prompt_registry` 的主键从全局 `prompt_version` 改为项目内唯一（与 P1-7 的（名称，版本）建模一起调整）。否则两个项目不能同时拥有同名资源。

上报凭证（P0-4A）。新增 `project_ingest_tokens`（对外称 Project API Token），只存哈希，支持吊销、scope 和最近使用时间。scope 分为：`ingest`（上报 Trace 和反馈）、`datasets:read`（只读数据集与修订的元数据，如名称、用例 ID、标签）、`datasets:content:read`（读取用例的输入、期望输出与期望行为，属于敏感内容）、`experiments:run`（创建实验并读取实验汇总）。Agent 运行时使用的 Token 只给 `ingest`；CI 使用单独签发的 Token，按需授予 `datasets:read`、`datasets:content:read` 和 `experiments:run`，两类 Token 不混用。上报时由服务端根据 Token 确定项目，`app_name` 降级为项目内的展示与筛选字段，和 environment 并列。现有全局 `RUNPRISM_INGEST_TOKEN` 自动绑定到 default 项目且只有 `ingest` scope，已接入的 Agent 无需改动。

数据集内容访问审计（P0-4A）：目前只有 Span 内容的查看会写入 `content_access_log`（`apps/server/src/infrastructure/postgres/content-repository.ts`），数据集内容读取没有审计，且审计表只有 `actor_subject`，无法区分人员与 Token。需要为审计表增加 `project_id`、`actor_type`（human / token）和 `token_id`，并让数据集用例内容的读取（无论来自控制台还是 Token）都写入审计，记录读取的数据集修订和用例数量。

写入方向的越权【自有】：`traces` 以全局 `trace_id` 为主键。Ingest 必须拒绝"Span 的 `trace_id` 已属于其他项目"的写入，记入该 Token 所属项目的 `ingest_rejects`，否则 A 项目的 Token 可以把 Span 写进 B 项目的 Trace。反馈接口按 `trace_id` 写入时同样校验项目归属。

Token 管理。两位数的 Agent 意味着会有几十个 Token，管理页需要支持按项目和 Agent 搜索、显示最近使用时间，便于发现和吊销不再使用的 Token。

接入流程。新 Agent 接入共享或生产环境前，由 admin 在所属项目下为它单独签发 Token（新项目则先建项目），不同 Agent 不共用 Token，以便单独吊销和审计。签发后控制台直接展示可复制的 endpoint 与环境变量片段。本地开发模式（`RUNPRISM_AUTH_MODE=dev`）继续自动使用 default 项目，开发调试不需要申请凭证。不采用 Phoenix"客户端报新项目名即自动建项目"的做法，因为那样数据归属不可信。

查询与界面（P0-4B）。`/api/v1/*` 全部带项目上下文，仓储层强制项目条件，并在 `scripts/check-architecture.mjs` 中增加规则拦截未带项目条件的查询。控制台顶部增加项目切换器并写入 URL，保证分享的 Trace 链接打开到正确项目；左下角"workspace"文案改为当前项目名；admin 设置页可创建项目、签发和吊销 Token。

明确不做：组织层、按项目授权、跨项目共享数据集。将来出现第二个有保密需求的团队时，增加 `project_memberships`，按"项目角色优先，否则继承全局角色"的规则解析权限，现有设计不需要推翻。

P0-4A 验收标准：两个示例 Agent 分别用两个项目的 Token 上报，Trace、接入批次、内容对象和拒绝记录都归属到正确项目；两个项目使用相同的 `session_id` 时各自形成独立 Session，互不合并；用 A 项目 Token 写入 B 项目已有 `trace_id` 的 Span 被拒绝；两个项目可以各自创建同名数据集和同名评测器；只有 `ingest` scope 的 Token 读取数据集被拒绝，只有 `datasets:read` 的 Token 读不到用例内容；每次数据集内容读取都在审计中记录 Token ID；吊销其中一个 Token 后该 Agent 上报被拒绝，另一个不受影响；升级前已接入的 Agent 数据完整出现在 default 项目中。

P0-4B 验收标准：控制台切换项目后 Dashboard、Trace、候选数据、数据集、评测器和 Prompt 互不可见；跨项目越权集成测试全部通过，至少覆盖以下场景：

- 使用 A 项目 Token 读取、修改或删除 B 项目的数据集、实验、分数配置、Prompt 快照、Trace、Session 和内容；
- 在 A 项目中创建实验、数据集或分数配置时引用 B 项目的数据集修订、Trace、评测器、分数配置或 Prompt 快照；
- 人员会话在 URL 中直接填入其他项目资源 ID 时，返回与"不存在"一致的结果，不泄露资源是否存在；
- 切换项目后刷新页面、打开分享的 Trace 链接，仍落在资源所属项目；
- 架构检查脚本能拦截未带项目条件的仓储查询。

### P0-5 统一分数模型与多评测器实验【主流】

问题：`EvaluationCreateRequest` 只接受一个 `evaluator`，对比只能在两次运行之间进行。判断一次发布通常要同时看正确性、工具错误、成本、延迟，现在需要手动建 N 个运行、看 N 次对比。

参照：Langfuse 的 `run_experiment` 接受一组评测器，控制台可以勾选多次运行并排对比，顶部显示每个分数的均值和差值。人工标注、LLM Judge 和代码规则写入同一个"分数"模型（名称 + 类型：数值、分类、布尔），因此可以放在一起对比和校准。

分两个阶段交付。

P0-5A：统一分数与多评测器运行。扩展现有 `scores` 表（已有 name、value、source、evaluator_version，评测 worker 已在写入），增加 `data_type` 和 `score_config_id`，并新增 `score_configs`（名称、类型、取值范围或分类选项、通过阈值）。人工判定、Judge、规则评测都写成分数。同时建立最小的实验记录：一个实验 = 一个数据集修订 + 一批候选 Trace（按选择器或 `evalCaseId` 匹配）+ 一组评测器版本，记录所用的 Prompt 版本和应用版本；一次创建即对同一批候选 Trace 跑多个评测器。现有 `evaluation_runs` 变成实验下的子运行，保留历史数据。提供按实验查询汇总结果的接口，供 P0-1 的 CLI 判断是否阻断。

P0-5B：多实验对比与 Prompt 最小快照。对比在实验层面进行，支持 2 至 5 个实验并排，展示每个分数的均值与差值、延迟和成本，以及逐用例变化，默认把"变差的用例"排在最前。同时提供最小的 Prompt 快照存储：按（项目，名称，内容哈希）保存只读模板内容，`runDataset` 自此同时登记快照；当对比的实验只有 Prompt 不同时，对比页展示 Prompt 文本差异，便于把分数变化归因到具体改动。完整的 Prompt Registry 升级（分组、元数据、版本详情页、关联线上指标）仍在 P1-7。

P0-5A 排在 P0-1（CI）之前，因为 `runDataset` 和 CLI 每次执行都应该产出一个实验；P0-5B 可以在 CI 门禁上线之后交付。

项目归属：本项新建的表都在 P0-4A 之后产生，按 P0-4 的"项目级表统一规则"在建表时带 `project_id`。具体为 `score_configs`（唯一约束 `(project_id, name)`）、实验主表、实验与评测器版本关联表、Prompt 最小快照（唯一约束 `(project_id, name, content_hash)`）。创建实验时校验所引用的数据集修订、评测器版本、分数配置和候选 Trace 都属于同一项目，任何一项跨项目即拒绝。这些表的仓储查询从第一版起强制项目条件，并纳入 P0-4B 的越权测试；P0-5B 晚于 P0-4B 交付的部分，在 P0-5B 验收时补跑同一测试集。

P0-5A 验收标准：一次创建包含 3 个评测器的实验，三个分数都写入统一分数模型；实验汇总接口返回各分数均值和通过率；两个项目可以各自创建同名分数配置；引用其他项目评测器或数据集修订的实验创建请求被拒绝；历史评测运行在新模型下仍可查看。

P0-5B 验收标准：对同一数据集修订选择两个实验，对比页一次显示 3 个分数的差值和逐用例变化；两个实验只有 Prompt 不同时，能看到 Prompt 文本差异。

### P0-6 内容捕获策略可见化【主流默认相反，Runprism 有意保留】

问题：SDK 默认 `metadata_only`（`packages/sdk-typescript/src/runtime.ts:85`），但入集要求根 Span 有输入和输出内容（`candidate-repository.ts` 中的 `dataset_eligible`），LLM Judge 也依赖内容。按默认配置接入的 Agent 在"沉淀"这一步就断了，用户要到入集失败时才发现。

参照：OpenInference 默认捕获全部输入输出，通过 `HIDE_*` 开关屏蔽。Runprism 默认不捕获是架构文档中有意的隐私优先选择，予以保留。

方案：不改默认值，改为让影响可见、让策略可配置。项目设置中按环境配置捕获策略（例如 staging 全量、prod 在根 Span 开始时按比例抽样全量，符合架构文档"运行开始时决定"的约束）。签发 Token 时的接入片段说明捕获策略的影响。Trace 列表和详情页标出"未捕获内容"，入集和 Judge 入口直接说明原因，而不是操作失败后才报错。

配置下发边界：SDK 启动和运行都不依赖 Runprism 控制面，不在启动时请求平台。服务端为每个项目生成带版本号和签名的配置（捕获策略、抽样比例等），由 CI 或部署系统写入环境变量或配置文件；SDK 只做本地读取并校验签名，读取失败或签名无效时使用内置的隐私优先默认值（`metadata_only`）；代码中的显式设置优先于配置。这样 Runprism 不可用时，业务 Agent 的启动延迟和行为都不受影响。

SDK 降级测试随本项一起交付，不再等到后续迭代：配置缺失或无效时回退默认值；OTLP 导出超时、Runprism 不可达、导出队列满时静默丢弃并在本地计数，不阻塞也不明显拖慢业务调用。

验收标准：在 metadata_only 项目中，候选页和 Trace 详情明确提示无法入集的原因；把 staging 配置改为全量并重新部署后，新上报的 Trace 可以直接入集；关闭 Runprism 服务时，示例 Agent 启动和运行正常，延迟增加不超过设定上限，SDK 本地丢弃计数正确。

### P1-1 模型与价格可配置

在运维页增加价格管理（仅 admin 可写，变更进入审计），或者支持启动时从 `pricing.yaml` 同步到 `price_versions`，二选一即可。内部使用更推荐 YAML 方案，因为改动可以走代码评审。初始内容以 DeepSeek 为主，把现有迁移中的 `deepseek-flash`、`deepseek-v4-pro` 分时段价格迁入 YAML；其他模型在团队实际使用时再补。同时把 Judge 的配置更名为 `JUDGE_BASE_URL`、`JUDGE_API_KEY`、`JUDGE_MODEL`，旧的 `DEEPSEEK_*` 变量保留一个版本作为回退，然后删除。

对于找不到价格的模型，Dashboard 应该明确标出"未定价"，而不是把成本显示为 0，否则会误导成本判断。

### P1-2 版本对比视图补充质量指标【主流】

修正：按 Prompt 版本和应用版本分组的 breakdown 已经存在（`apps/web/src/features/metrics/model.ts` 中的 `DASHBOARD_DIMENSIONS`，`trace_metrics_hourly` 也有这两个维度），本项范围缩小为两点。一是 Dashboard 目前只有运行指标，需要加入质量指标：负反馈率、在线评测通过率和分数均值（依赖 P0-5 的统一分数模型）。二是支持选两个版本并排对比，回答"这次发布之后变好还是变坏"。Langfuse 的 Prompt Metrics 标签页按版本汇总延迟、Token、成本和分数中位数，可作为参照。这一项和 P0-1 互补：P0-1 管发布前，P1-2 管发布后。

### P1-3 完成生产验收

团队规模（2026-12-10 确认）：Agent 数量为两位数，日均约 10 万 Span。按 3 倍余量确定压测目标：

| 项目 | 实际规模 | 压测目标（3 倍） |
| --- | --- | --- |
| 日均 Span | 约 10 万 | 30 万 |
| 30 天热数据 | 约 300 万 Span | 900 万 Span |
| OTLP 写入 | 平均约 1.2 Span/s，峰值按平均 10 倍估约 12 Span/s | 持续 40 Span/s，突发 500 Span/s，50 个并发 Exporter |
| 数据库体积（按 `docs/capacity.md` 线性估算） | 约 2.6 GB | 约 8 GB（不含内容对象、WAL 与备份） |

容量本身不是主要风险。现有基线已按每日 100 万 Span 验证（Trace 列表 P95 约 78 ms，直接写入约 13.8 万 Span/s），实际规模只有其十分之一，ClickHouse 迁移继续留在 P2。因此 P1-3 的重点从"性能能不能扛住"转向"稳定性和可恢复性"：在 900 万 Span 的 30 天预热数据集上验证列表、搜索、详情和 Dashboard 查询 P95 低于 500 ms；聚合、指标汇总、在线评测和告警 worker 同时运行时，ingest 积压不持续增长；开启全量内容捕获的项目下，内容对象体积与保留清理按预期运行（需用真实 Trace 测出单 Span 平均内容大小，替换估算）；记录该数据量下的备份耗时与恢复耗时，作为 RPO/RTO 的依据；完成目标环境构建与启动验收和异地备份。

SDK 降级的功能测试已随 P0-6 交付，本项在上述压测负载下复验：Runprism 过载或不可用期间，业务 Agent 的延迟不受明显影响。

### P1-4 降低日常维护成本

内部平台的维护者通常就是使用者本人，维护成本必须压低。建议收敛到一套部署方式（生产 Compose），把升级流程写成一条命令加回滚说明，并在运维页展示 ingest 积压、worker 任务失败数和存储用量，出现异常时走 P0-3 的告警通道。

### P1-5 Agent 执行轨迹评测【主流，规则部分为自有】

问题：LLM Judge 的提示词只包含输入、期望输出、期望行为和候选输出（`apps/worker/src/domain/llm-judge.ts`），规则评测中与执行过程相关的只有 `max_tool_errors`。工具选错、绕路、重复调用、陷入循环等 Agent 特有问题无法被评测。通过线固定为 0.5。

参照：Phoenix 内置 `ToolSelectionEvaluator`（工具是否选对）和 `ToolInvocationEvaluator`（调用格式是否正确），Arize 提供把整条工具调用序列交给 Judge 的轨迹评测，Langfuse 也有轨迹与工具调用评测指南。

方案：LLM Judge 增加"包含执行轨迹"选项，把按时间排序的精简轨迹（工具名、参数摘要、结果状态、错误）放入提示词，并提供工具选择和轨迹正确性两个内置模板。新增规则评测器【自有】：必须调用某工具、禁止调用某工具、步骤数上限、相同参数重复调用检测，这些不需要模型调用，成本低、结果确定。通过阈值改为在 `score_configs` 中配置。

### P1-6 人工判定与 Judge 校准【主流】

问题：Review 只有状态、问题归类和评论，没有人工判定，无法知道 Judge 的 rubric 是否可靠。

参照：Langfuse 的标注队列让人工写入与 Judge 相同的评分维度，Score Analytics 用 Cohen's Kappa 和混淆矩阵展示一致率，据此迭代 rubric。

方案：Review 增加人工判定，写入与对应 Judge 相同的 `score_config`（依赖 P0-5）。在评测器详情页展示人工与 Judge 在同一批 Trace 上的一致率和分歧样例，分歧样例可以一键进入 Review 或数据集。Judge 结果与人工分歧较大的 rubric 在列表中标出提醒。

### P1-7 Prompt Registry 升级【主流】

问题：`prompt_registry` 以全局 `prompt_version` 为主键，只存名称、负责人、描述和状态（`009_prompt_registry.sql`），不存模板内容，同一 Prompt 的多个版本没有分组，也不能对比版本差异。

参照：Langfuse 每次保存都生成不可变新版本，支持版本差异对比，Trace 关联版本后按版本汇总指标；另外用 production、staging 等标签指向版本，移动标签即可发布或回滚。

方案：在 P0-5B 最小快照存储（按项目、名称、内容哈希保存只读内容）的基础上，补齐按（项目，名称，版本）的分组和元数据，迁移现有 `prompt_registry` 记录；快照由 SDK 或 CI 注册，不做在线编辑器，符合架构文档约束。版本详情页展示内容差异，并直接链接到该版本的线上指标（P1-2）和评测结果（P0-5）。

已决定（2026-12-10）：暂不采用"标签 + 运行时拉取"的发布方式，线上使用哪个 Prompt 版本仍由代码决定，Prompt 变更随代码走 PR 和 CI 回归评测。理由：使用者以工程师为主，改 Prompt 走 PR 成本不高；Prompt 随代码走才能被 CI 回归评测覆盖，运行时切换标签会绕过这道关卡；运行时拉取会让 Runprism 进入业务调用的关键路径，而平台尚未完成生产验收。

测试不同 Prompt 的效果不依赖运行时拉取：离线用 `runDataset` 传入 Prompt 变体，每个变体产出一个实验并在 P0-5B 的多实验对比中查看（见 P0-1）；线上 A/B 在代码中按开关或 Session 哈希分流两个版本，各自上报 `promptVersion`，在 P1-2 的版本对比视图中查看。

重新评估的触发条件：出现非工程师需要频繁自行调整 Prompt 的场景，或 Prompt 迭代频率明显高于代码发布频率、发版成为瓶颈；且 Runprism 已完成 P1-3 生产验收。届时需要配套本地缓存、拉取超时与失败回退，以及"移动 production 标签前强制跑回归评测"的发布关卡。

### P1-8 小型修复

候选池【自有】：取消 500 条硬上限，改为分页并在数据库中计算真实计数（当前计数在内存中基于最多 500 条计算，`candidate-repository.ts:119`）；Trace 入集或 Review 标记为已解决后自动移出候选池。延迟分桶【自有】：`trace_metrics_hourly` 最高只到 60 秒，超过 1 分钟的 Agent 运行全部落在同一区间，P95 失真；增加 2、5、10、30 分钟分桶并回填。

### P2 视需求再做

以下事项只在出现明确需求时再启动：按项目授权与组织层（当第二个有保密需求的团队要接入时，见 P0-4）、ClickHouse 迁移（当前规模约每日 10 万 Span，远低于已验证的每日 100 万 Span 基线；只有 P1-3 压测不达标或规模增长一个数量级时再考虑，架构文档已经预留了接口）、在控制台里重放单条 Trace 或做 Prompt Playground（当评测试跑功能不够用时）、候选池按"失败 Span 名 + 错误类型"聚合成问题组【自有，借鉴 Sentry 等错误追踪工具，不是 LLM 可观测产品的通行做法，可作为差异化设计】。

## 4. 建议暂停的事

为了把精力集中到上面的事项，建议暂停以下工作。对标 Langfuse 的功能补齐：内部使用不需要功能对等，`.audit` 中的对比截图可以作为参考，但不应该驱动路线图。品牌和命名迁移：Runprism 改名的兼容工作已经基本收尾，剩余的 `agent-ops` 内部命名（如根 `package.json` 的 `name`）在有空时顺手改掉即可，不再单独排期。落地页和视觉细节：Dashboard 配色已经通过 QA，Landing 页对内部用户价值很低。多租户计费：架构文档已经明确不做，保持不变。

## 5. 路线图

假设一名主力开发，按两周一个迭代，从 2026-12-14 开始。P0-4 和 P0-5 各自拆成两个可独立验收的阶段，单项不再压在一个迭代里；同时从第一个迭代开始安排一个单 Agent 的端到端试点。

| 迭代 | 时间 | 平台开发 | 试点 Agent | 交付标志 |
| --- | --- | --- | --- | --- |
| 1 | 12-14 至 12-27 | P0-2 OpenAI 兼容包装器（TS 和 Python，含 DeepSeek 缓存 Token）、Ingest 映射 OpenInference 与 OTel GenAI 属性；P1-1 价格 YAML 与 Judge 变量更名 | 选定一个主力 Agent；在 staging 用代码显式开启全量捕获；从真实 Trace 整理 20 条用例的回归数据集 | 示例 Agent 去掉手动 Token 传参；OpenInference 插桩的 LangChain 示例可直接上报；试点数据集就绪 |
| 2 | 12-28 至 01-10 | P0-4A 项目数据模型、项目 Token 与 scope、写入越权拦截；P0-6 签名配置本地读取与 SDK 降级测试 | 用现有能力手动跑通回归：带 `evalCaseId` 运行、在控制台创建评测运行；同一基线重复运行，测出分数波动范围 | 两个项目写入可靠隔离；关闭 Runprism 时示例 Agent 正常运行；得到试点门禁阈值 |
| 3 | 01-11 至 01-24 | P0-5A 统一分数模型、最小实验记录、多评测器运行、实验汇总接口 | 迁入试点项目，切换为项目 Token | 一个实验同时跑 3 个评测器 |
| 4 | 01-25 至 02-07 | P0-1 数据集执行器（`promptVersion = contentHash`）、CLI（`--baseline-experiment`）、GitHub Action 与 PR 评论 | 在试点仓库启用 CI 门禁 | **试点 Agent 的 PR 被 CI 门禁拦截或放行（第 8 周）** |
| 5 | 02-08 至 02-21 | P0-4B 查询与界面强制项目上下文、跨项目越权集成测试；P0-5B 多实验对比与 Prompt 最小快照 | 用 Prompt 变体跑一次对比实验 | 越权测试全部通过，可以接入第二个正式项目 |
| 6 | 02-22 至 03-07 | P0-3 告警规则与飞书机器人卡片通知 | 为试点项目配置告警 | 注入故障后 5 分钟内飞书群收到告警卡片 |
| 7 | 03-08 至 03-21 | P1-5 轨迹评测；P1-6 人工判定与 Judge 校准；P1-2 质量指标与版本对比；P1-8 延迟分桶 | 为试点加入轨迹评测器，人工标注一批样本 | 评测器详情页展示人工与 Judge 一致率 |
| 8 | 03-22 至 04-04 | P1-7 Prompt Registry 升级；P1-3 压测与异地备份；P1-4 升级手册；P1-8 候选池修复 | 总结试点，制定其他 Agent 的接入顺序 | 平台完成生产验收，开始推广到其他 Agent |

排序理由。迭代 1 先做插桩而不是 CI，因为 CI 回归依赖足够多的真实 Trace 来沉淀数据集，接入越早，数据积累越早。CI 门禁依赖 P0-4A 的项目 Token 和 P0-5A 的实验记录，这两项必须排在 P0-1 之前，否则 CI 要建在全局 Token 和单评测器运行上，之后再迁移。P0-4B 和 P0-5B 不阻塞门禁，因此放在门禁上线之后；代价是在迭代 5 结束前只能有 default 和试点两个项目。

为什么门禁仍在第 8 周。拆分之后，若保持原来的顺序，门禁会推迟到第 10 周；把 P0-4B、P0-5B 挪到门禁之后，才保住了第 8 周。再提前就需要在旧模型上先做一版 CI，与"避免返工"冲突。试点从第 2 周起用现有能力手动跑回归，作用是提前验证数据集质量和评测器是否可靠，并测出门禁阈值；门禁上线时，数据集和阈值已经过试点检验，而不是第一次使用。

风险。迭代 5 同时包含 P0-4B 和 P0-5B，是排期最紧的一段；如果超期，优先保证 P0-4B（它决定能否接入第二个项目），P0-5B 顺延到迭代 6，与告警并行。整体结束时间从原来的 03-21 顺延到 04-04。

## 6. 已确认信息

已确认（2026-12-10）：Agent 框架不限，因此 P0-2 采用"OpenAI 兼容包装器 + 接入端兼容社区语义约定"，不为单个框架写适配器；模型以 DeepSeek 为主，价格表初始内容以 DeepSeek 为准；CI 以 GitHub Actions 为主，P0-1 提供 GitHub Action 和 PR 评论，CLI 保持平台无关；IM 为飞书，P0-3 首版只做飞书机器人卡片；Prompt 暂不采用"标签 + 运行时拉取"，变体实验通过 `runDataset` 传参实现（见 P1-7）。Agent 数量为两位数、日均约 10 万 Span，据此确定 P1-3 压测目标为日均 30 万、30 天 900 万 Span。

所有影响路线图的问题均已确认。

2026-12-10 方案评审采纳的修订：项目隔离补齐接入、内容、审计、指标与 worker 任务表，唯一约束改为项目内唯一，并增加跨项目越权测试（P0-4）；CI 首版只写内容哈希版本号，CLI 以实验为单位（P0-1）；SDK 不在启动时依赖控制面，降级测试提前到 P0-6；P0-4、P0-5 各拆为两个可验收阶段，并增加单 Agent 端到端试点（第 5 节）。评审之外补充了写入方向的越权拦截（同一 `trace_id` 不能跨项目写入）和门禁阈值需考虑 LLM 输出波动两点。

第二轮评审补充的实现边界：`sessions` 改为 `(project_id, session_id)` 复合主键；Project API Token 拆出 `datasets:content:read` scope，数据集内容读取纳入访问审计，CI 默认不输出敏感内容并只在可信分支工作流中使用；P0-4 之后新建的项目级表（含 P0-5 的分数配置、实验、实验与评测器关联、Prompt 快照）统一带 `project_id`、项目内唯一约束并纳入越权测试。

2026-12-10 实施进度：P0-2 的 TS/Python OpenAI 兼容包装器、工具包装器和 OpenInference / OTel GenAI Ingest 映射已完成，并通过全仓检查、SDK 打包与 smoke；P1-1 的 pricing.yaml 启动同步、JUDGE_* 配置与旧变量回退已完成。迭代 1 核心能力已部署生产并通过健康检查。真实 staging Agent、LangChain OpenInference 端到端接入和模型成本对账仍属于迭代 1 验收项。

迭代 2 生产进度（2026-12-10）：P0-4A 已部署，包含 `projects`、`trace_ownership`、Project API Token、项目级写入归属、复合 Session 主键和项目内资源唯一约束；Ingest、Content、Feedback、Trace 聚合、指标汇总及评测 worker 的关键写入路径已携带 `project_id`。P0-6 已部署项目级捕获策略、HMAC 签名配置、SDK 本地校验、根运行采样、安全回退和本地健康计数。迁移 `018_projects.sql`、legacy Token 绑定、50 条历史 Trace 所有权回填、Release smoke 和真实生产 SDK Trace 均验证通过。人类查询/UI 项目切换、按项目内容权限和跨项目越权测试仍属于 P0-4B。

迭代 3 工作区进度（2026-12-10）：P0-5A 已加入统一 `score_configs`、旧评测器分数配置回填、实验主表与评测器关联、`evaluation_runs.experiment_id`、多评测器实验创建、实验汇总接口和 Experiments 向导里的多选 UI。现有单评测器 API 保持兼容。本地真实数据集已通过新接口一次创建包含 3 个 evaluator 的实验，6 个子用例运行由 worker 完成；score 写入已携带 `score_config_id` 和 `data_type`。P0-5B 已加入按项目、名称和 SHA-256 内容哈希保存的只读 Prompt 快照，支持 2–5 个同修订实验并排对比、3 个分数的均值/通过率/差值、逐用例结果和 Prompt 文本差异；对比接口已限制无效 ID、重复 ID 和跨修订组合。新增回归测试覆盖 Prompt 哈希与字段映射、对比分值/用例/快照、输入边界及跨修订校验。

P0-5B 本地验收（2026-12-10）：本地数据库创建了基线和一个仅 Prompt 不同的变体实验，两个快照哈希不同；对比 API 返回 3 个分数及差值、2 个用例的逐评测器结果，页面可显示逐用例变化和 Prompt 增删行。全仓 `check`、`build` 和服务端类型检查通过。当前本地 MinIO 未向宿主机暴露 S3 内容端口，因此本地 worker 无法读取候选输出内容；本轮页面/API 验收使用了明确标记的确定性分数样本。迭代 3 已部署生产，迁移 `019_experiments_and_scores.sql` 与 `020_prompt_snapshots.sql` 已应用。

迭代 4 工作区进度（2026-12-10）：P0-1 已加入项目 Token 专用的数据集修订、实验创建、实验查询和实验对比接口；CI 读取数据集只开放同项目资源，内容读取继续走 `datasets:content:read` scope 并写访问审计。TS `runDataset` 和 Python `run_dataset` 支持并发读取用例、注入 `evalCaseId`、`promptVersion = SHA-256(prompt)` 与 `serviceVersion`、flush Trace、创建实验并轮询完成。新增 `runprism eval run` CLI，可按均值下降、通过率下降和“通过转失败”用例数设置门禁，输出仅包含用例 ID、分数、状态和 Trace 链接的 Markdown/JSON，自动写 `GITHUB_STEP_SUMMARY`。仓库内 GitHub Action 会创建或更新固定标记的 PR 评论，并在 fork PR 中跳过评论。

P0-1 本地验收（2026-12-10）：使用新签发的 Project API Token 成功读取本项目数据集修订，并通过 CI 接口对比两个同修订实验；CLI 输出 3 个分数的均值、通过率和差值，门禁返回码符合阈值。迭代 4 的服务端 CI 通道、CLI 与仓库内 Action 已进入生产镜像。当前尚未执行真实 20 条用例试点、真实 GitHub PR 评论和一次完整的企业内 CI Job；`runDataset` 的真实打分仍需在内容访问正常的环境复验。

迭代 5 工作区进度（2026-12-10）：P0-3 已加入项目级 `alert_rules`、加密的 `alert_notification_configs` 和 `alert_events` 数据模型；规则支持失败率、P95 延迟、每小时成本和在线评测通过率，并可按应用、环境、任务类型过滤。worker 到期评估规则，以 firing/resolved 状态和唯一活动事件去重，恢复后重新进入通知队列；飞书卡片包含规则、项目、环境、指标、窗口、样例 Trace 和 Dashboard 按钮，Webhook URL 与签名密钥使用 AES-256-GCM 加密。运维页可以创建、暂停、删除规则，配置 Webhook，并查看最近触发/恢复事件及发送错误。

P0-3 生产发布（2026-12-10）：迁移 `021_alerts.sql` 已应用生产；备份 `runprism-20261210T095742Z` 的数据库、对象清单与 manifest 校验通过。生产 server、worker、web 已切换到新镜像，`release:smoke` 和健康检查通过，运维页已显示 Feishu 配置、告警规则和最近事件。本地模拟飞书验证了触发去重、恢复通知和错误签名展示；真实飞书群、5 分钟时限与长期去重仍需在试点项目验收。

P0-4B 工作区进度（2026-12-11）：人类会话通过 `x-runprism-project-id` 携带项目上下文，控制台增加项目切换器并写入 URL；Trace、Session、指标、运维健康、候选池、数据集、评测、自动化、Prompt、Review 和内容读取均按项目过滤，告警与采集策略使用当前项目。设置弹窗增加项目创建、项目 Token 签发与吊销界面；Trace、Session、Prompt 与飞书告警链接保留项目上下文。Route 级测试覆盖项目头透传和非法项目 ID 拒绝。独立临时数据库上的双项目集成测试已验证：同名 Trace Session 不合并、跨项目 Trace 详情返回 404、同名数据集/评测器/Prompt/告警规则互不干扰、项目 Token 无法读取其他项目数据集、Token 吊销后立即失效。生产目前仍只有 Default 项目，第二个正式项目建立后可复用该集成测试作为上线验收。

P1-8 生产进度（2026-12-11）：延迟分桶迁移 `022_extended_latency_buckets.sql` 已应用生产，新增 2、5、10、30 分钟桶；历史 236 个小时桶已回填，现有生产 Trace 均短于 60 秒，因此新增长任务桶当前为零。候选池取消 500 条截断，改为数据库真实聚合计数和 `start_time + trace_id` 稳定游标分页；筛选与搜索在服务端执行，页面按 50 条懒加载并保留表格分页。Trace 进入任一项目数据集或最新 Review 为 resolved 后自动退出活跃候选池，忽略项进入归档。生产备份 `runprism-20261211T065723Z` 的数据库、对象镜像、manifest 和校验文件已生成；server、worker、web 已部署，健康检查、release smoke 和候选池三页页面验收通过。独立临时数据库集成测试覆盖超过单页时计数准确、第二页无重复、入集/解决 Review/忽略后的自动移出。

P1-5 生产进度（2026-12-11）：LLM Judge 新增“包含工具调用轨迹”，会把按时间排序的工具名、参数摘要、结果状态、错误和耗时加入 Prompt，并识别相同参数的重复调用。新增确定性规则：最大步骤数、必须调用工具、禁止调用工具、相同参数工具调用上限；未捕获参数摘要的调用不参与重复判定，避免误报。Judge 的通过判断改为读取 `score_configs.pass_threshold`，默认仍为 0.5。评估器编辑器提供 `tool-selection` 与 `trajectory-correctness` 两个内置模板。迁移 `023_evaluator_trajectory_rules.sql` 已应用生产；独立临时数据库验证了轨迹顺序、参数摘要、错误状态和 0.8 阈值进入 worker。全仓类型检查、单元测试、架构检查、SDK 检查和生产 release smoke 均通过。

P1-6 生产进度（2026-12-11）：Trace Review 可选择同一项目中的 LLM 评估器并记录 0–1 人工分数；后端使用对应 `score_configs.pass_threshold` 生成通过结论，写入 `source=human` 的 Score，并通过 `trace_reviews.score_id` 与本次 Review 绑定。评测器概览新增人工校准面板，按同一评估器版本和 Trace 对比最新人工/自动分数，展示一致率、四格混淆矩阵与最近 20 条通过/失败分歧样本，可直接打开对应 Trace 继续 Review 或入集。迁移 `024_review_human_scores.sql` 已应用生产；独立临时数据库验证了人工 Score 写入、阈值判定、校准查询和生产页面空状态。首个真实人工标注批次及实际 Judge 一致率基线仍需团队在试点 Trace 上产出。

P1-2 生产进度（2026-12-11）：Dashboard 在原有运行指标之外增加负反馈率、在线评测通过率、平均分数及对应时间序列。负反馈覆盖 `thumbs_down`、`retry`、`abandon`；在线通过率与平均分只统计 `online` / `backfill` 的已完成评测，排除深度评审造成的重复计数。应用、模型、任务、Prompt 版本和服务版本列表现在并排展示成功率、负反馈率、评测通过率与均分，可直接用于版本质量比较。迁移 `025_dashboard_quality_indexes.sql` 已应用生产，质量查询索引与独立数据库聚合验收通过；全仓类型检查、单元测试、架构检查、release smoke 和生产页面验收均通过。

P1-7 生产进度（2026-12-11）：Prompt Registry 已按名称返回版本分组，保留每个版本独立的状态、负责人、Trace/数据集/评测关联和最后出现时间；登记时可同时保存 50k 字符以内的不可变内容快照，并复用 `prompt_snapshots` 的 SHA-256 去重。详情页展示已登记内容，可选择同名下另一个版本生成逐行差异，并可直接跳转到带该版本筛选的线上指标、Trace 和实验页；接口会拒绝缺少内容快照、同版本自比较和跨项目版本。迁移 `026_prompt_registry_versions.sql` 已应用生产并回填可通过名称 + Prompt 版本哈希匹配到的历史快照。独立数据库集成测试验证了同名多版本分组、内容保存和增删行 diff，生产页面内容登记入口已验收。按既定决策仍不提供在线 Prompt 编辑或运行时标签拉取，版本发布继续随代码和 CI 走。

P1-3 生产验收进度（2026-12-11）：在干净临时 PostgreSQL 16 上加载 900,000 条 Trace / 9,000,000 Span 的 30 天数据，预热后列表、搜索、详情 P95 分别为 6.2ms、13.8ms、50.2ms，均低于 500ms；数据库 7.33GB，直接装载约 4.8 万 Span/s。首次实测发现列表 1.31s、搜索 0.90s 不达标，随后把根 Span 改为 `(trace_id, root_span_id)` 直连并为 Trace 文本及根摘要增加 trigram GIN 索引，迁移 `027_trace_search_indexes.sql` 已应用生产。同规模数据库导出 269MB、耗时 54.8s，恢复到第二个临时 PostgreSQL 耗时 149.4s，恢复后 900,000 Trace / 9,000,000 Span、6.93GB，扩展和索引完整。新增 `infra/backup/prune.sh`，默认拒绝删除，只有 `CONFIRM_PRUNE=yes` 才按 `KEEP_LATEST` 清理完整快照，并保留不完整快照。仍需外部运维完成：备份定时与保留值班、异地加密复制、真实并发 OTLP、全 worker 并行、全量内容保留和恢复演练审批；因此当前不能宣称完整 RPO/RTO 或生产验收闭环。

## 7. 参考资料

以下为标注【主流】时查证的资料（2026-12-10）：

- [Langfuse：Experiments via UI](https://langfuse.com/docs/evaluation/experiments/experiments-via-ui)、[Dataset Run Comparison View](https://langfuse.com/changelog/2024-11-18-dataset-runs-comparison-view)
- [Langfuse：Annotation Queues](https://langfuse.com/docs/evaluation/evaluation-methods/annotation-queues)、[LLM-as-a-Judge](https://langfuse.com/docs/evaluation/evaluation-methods/llm-as-a-judge)
- [Langfuse：AI Agent Evaluation: Trajectory and Tool Calls](https://langfuse.com/resources/engineering/ai-agent-evaluation)
- [Langfuse：Prompt Link to Traces](https://langfuse.com/docs/prompt-management/features/link-to-traces)、[Prompt management at scale](https://langfuse.com/resources/engineering/prompt-management-at-scale)
- [Langfuse：Access Control (RBAC)](https://langfuse.com/docs/administration/rbac)、[Run Langfuse as an internal platform](https://langfuse.com/guides/run-langfuse-as-a-platform)
- [Phoenix：Tool Selection](https://docs.arize.com/phoenix/evaluation/how-to-evals/running-pre-tested-evals/tool-calling-eval)、[Arize：Agent Trajectory Evaluations](https://arize.com/docs/ax/evaluate/evaluators/trace-and-session-evals/trace-level-evaluations/agent-trajectory-evaluations)
- [OpenInference Configuration](https://github.com/Arize-ai/openinference/blob/main/spec/configuration.md)
- [Langfuse：OpenTelemetry integration（属性映射）](https://langfuse.com/integrations/native/opentelemetry)
