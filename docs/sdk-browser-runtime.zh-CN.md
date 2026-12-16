# TypeScript SDK 浏览器 Runtime 设计

本文设计让同一个 `runprism-otel-sdk` 同时支持 Node.js 与浏览器，首个验证场景为 INKAPP AI Studio 的浏览器 Agent。浏览器直接向 Runprism 上报，应用侧初始化一次 SDK，并在实际执行处记录调用。

设计记录于 2026-12-15；2026-12-16 已开始按本文实施，当前工作区状态、验证证据与未完成验收见[实现与验收记录](sdk-browser-runtime-implementation.zh-CN.md)。下文保留目标设计，不能作为全部能力已通过验收的证明。`0.2.0` 只支持 Node.js；本轮实现按用户要求发布为 `0.3.0`，真机与试点未验收边界见实现记录。本轮按用户确认不接入 INKAPP 工作区。

## 目标与边界

统一保留包名、常用接口和遥测契约。根入口由构建工具按运行环境选择实现，提供显式子入口用于 SSR 或条件解析存在歧义的环境。

第一阶段覆盖现代桌面浏览器及移动浏览器中的 Agent 运行、LLM、工具、检索和子 Agent Span，支持文本内容采集、直接上报和用户反馈。Node.js 的既有调用保持兼容。Web Worker 支持显式上下文与手动 flush，页面生命周期由宿主协调。

第一阶段采用内存队列。页面或浏览器进程被终止后，队列可能丢失。IndexedDB 离线持久化、多标签页协调和框架自动插桩留给后续迭代。`runDataset` 继续在 Node.js 执行。

## 已核查的现状

Runprism 的检查对象为当前工作区 `packages/sdk-typescript`、采集路由和采集存储实现。INKAPP 的检查对象为 `/Users/draskychen/workspace/INKAPP AI STUDIO` 下的 Studio 与 Proxy 当前工作区，包含当时未提交的修改。Studio 基础提交为 `ec8f6069`，Proxy 为 `67fd1e8`，分支均为 `codex/evaluation-datasets`。这些是本地证据，不能据此确认线上部署状态。

| 位置 | 当前行为 | 设计影响 |
| --- | --- | --- |
| SDK `src/runtime.ts` | 初始化 `NodeSDK`，读取 `process.env` | 分离 Node 与浏览器 runtime |
| SDK `src/version.ts` | 导入 `node:fs` 读取包版本 | 构建时生成版本常量 |
| SDK `src/capture-policy.ts` | 使用 Node HMAC、`Buffer` 和环境变量 | Node 保留，浏览器从 Runprism 读取受限采集配置 |
| SDK `src/content.ts` | 使用 `Buffer.byteLength` | 共享实现改为 `TextEncoder`，支持显式采集上下文 |
| SDK `src/dataset.ts` | 使用 `node:crypto` | 不进入浏览器模块图 |
| Studio `src/studio/composables/useStudioAgent.js` | 创建运行，记录用户输入、回复、工具及结束事件 | 复用运行生命周期和业务 ID |
| Studio `src/xtapp/agent/agent.js` | 模型请求处拥有上下文、系统提示词和工具定义，工具回调拥有参数、结果和 `parentRequestId` | 在这些执行边界创建 Span |
| Studio `src/xtapp/run/runToolTrace.js` | 具备工具账本和大文本裁剪、上传逻辑 | 在裁剪前采集，原有 OSS key 不能直接充当 Runprism content ID |
| Studio `src/xtapp/agent/settledReply.js` | 断流认领回复使用空 `usage` | 缺失用量保持未知，需要后续补齐恢复协议 |
| Proxy `src/xtapp_ai_proxy/chat/service.py` 与 `chat/router.py` | SSE 终止事件携带 `durationMs`、`timeToFirstTokenMs` | 适配层保留已有指标，并区分服务端与浏览器计时 |
| Pi `streamProxy` | 将终止事件的 `usage` 复制到消息，但没有保留上述耗时字段 | 在事件转换前增加适配钩子 |
| Proxy `chat/translator.py` | 返回 Token，费用字段固定为零 | 不把零当成真实费用 |
| Runprism `src/http/routes/ingest.ts` | `POST /v1/traces`，protobuf，按凭证解析项目 | 继续复用协议和项目隔离 |
| Runprism `src/app.ts` | 当前未注册 CORS | 浏览器接收能力需要与 SDK 一起交付 |
| Runprism PostgreSQL `ingest-store.ts` | 同一 `(trace_id, span_id)` 重复插入被忽略 | 适用于相同数据重试，不支持结束后补写同一 Span |

## 接入体验

下面的接口为拟议 API。浏览器使用 Runprism 项目中创建的公开写入 Key，直接配置采集地址。

```ts
import {
  configureTracing,
  withAgentRun,
  forceFlushTracing,
} from "runprism-otel-sdk";

await configureTracing({
  serviceName: "inkapp-studio",
  serviceVersion: buildVersion,
  appName: "inkapp-ai-studio",
  environment: "prod",
  endpoint: "https://runprism.example.com/v1/traces",
  browserKey: "rp_browser_example",
  contentCapture: "metadata_only",
});

await withAgentRun(
  { runId, sessionId, taskType: "code_change" },
  async (run) => {
    const reply = await run.withLlmCall(
      {
        provider: "deepseek",
        requestModel: model.id,
        extractTelemetry: (reply) => ({
          inputTokens: reply.usage?.input,
          outputTokens: reply.usage?.output,
          cachedTokens: reply.usage?.cacheRead,
        }),
      },
      () => collectModelReply(),
    );

    await run.withToolCall(
      { name: "write_file", callId: reply.toolCall.id },
      () => executeTool(reply.toolCall),
    );
    run.complete("success", "final_answer");
  },
);

await forceFlushTracing();
```

`run.withLlmCall` 与 `run.withToolCall` 将父级固定为当前运行，适用于跨 `await` 的调用。LLM 与工具默认作为运行的同级子 Span，工具与触发它的模型请求通过业务 request ID 关联。需要更深层次的执行关系时，使用明确的父级上下文。

保持现有的顶层 `withLlmCall`、`withToolCall`、`withRetrieval`、`withSubAgent`、`traceTool` 和 `wrapOpenAI`。这些方法新增可选的 `parent` 参数，Node.js 的既有隐式上下文行为继续兼容。浏览器跨异步边界时使用绑定方法或显式 `parent`。

SDK 导入本身不发送请求，也不注册页面事件。`configureTracing` 才建立 runtime，`shutdownTracing` 解除 SDK 自己的监听并排空队列。生产环境配置错误、导出失败或内容失败通过 health 返回，不改变 Agent 业务返回值。重复初始化等编程错误维持明确诊断。

## 包入口与内部模块

### 条件导出

```json
{
  "exports": {
    ".": {
      "browser": {
        "types": "./dist/browser/index.d.ts",
        "import": "./dist/browser/index.js"
      },
      "node": {
        "types": "./dist/node/index.d.ts",
        "import": "./dist/node/index.js"
      },
      "types": "./dist/browser/index.d.ts",
      "import": "./dist/browser/index.js"
    },
    "./browser": {
      "types": "./dist/browser/index.d.ts",
      "import": "./dist/browser/index.js"
    },
    "./node": {
      "types": "./dist/node/index.d.ts",
      "import": "./dist/node/index.js"
    },
    "./adapters/pi": {
      "types": "./dist/adapters/pi/index.d.ts",
      "import": "./dist/adapters/pi/index.js"
    }
  }
}
```

ESM 与包名保持一致。Node 根入口保留 `runDataset` 导出，浏览器声明与运行时均不导出它。SSR 服务端选 `node`，客户端构建选 `browser`。显式入口与同 runtime 的根入口重导出同一模块，避免形成两份单例状态。

构建采用双目标入口与构建时 runtime 绑定。每个目标打包共享实现和相应 runtime，OTel 依赖按目标条件解析。浏览器入口的可达模块中不能出现 Node runtime、dataset、Node 内置模块或 Node 类型。双目标声明单独生成并验证。新增构建工具作为开发依赖，保持 OTel 版本与仓库锁文件一致，实施时核验其条件导出。

### 模块职责

```text
entries/node.ts ─────┐
                    ├── core/tracing、attributes、openai、content、health
entries/browser.ts ─┘                  │
                              RuntimeAdapter
                               │           │
                         runtime/node  runtime/browser
                               │           │
                            NodeSDK   TracerProvider + fetch
```

| 模块 | 职责 |
| --- | --- |
| `core` | Span 契约、句柄、显式父级、业务状态、脱敏和内容关联 |
| `runtime/node` | `NodeSDK`、Node 异步上下文、环境变量及 HMAC 配置 |
| `runtime/browser` | 浏览器 TracerProvider、内存队列、fetch、生命周期及配置加载 |
| `generated/version` | 构建时版本常量，与 npm 包版本校验一致 |
| `dataset` | Node 专用数据集执行，不被共享核心反向引用 |
| `adapters/pi` | 独立子入口，连接 Pi 流和事件，不进入通用 SDK 默认包体 |

公共基础类型不得引用 `NodeJS.ProcessEnv`。Node 专属配置类型放入 Node 声明，浏览器基础配置使用普通字符串和对象。`autoDetectResources` 等 Node 专属设置不进入浏览器资源探测。

浏览器实现使用已锁定版本 `@opentelemetry/sdk-trace` 的浏览器 TracerProvider 与 OTLP protobuf 序列化能力。增加 fetch transport 支持有界队列与生命周期 flush，不在浏览器初始化 `NodeSDK`。OTel 的浏览器集成仍标为实验性，因此浏览器矩阵和包产物测试是本方案的交付依据。[OpenTelemetry 浏览器指南](https://opentelemetry.io/docs/languages/js/getting-started/browser/)

浏览器 runtime 默认持有自己的 provider，直接获取 tracer，不覆盖宿主已经注册的全局 OTel provider 或 context manager。允许通过高级配置显式复用宿主 provider，复用模式的 shutdown 不关闭宿主资源。Pi 适配入口通过包的公共接口访问已选 runtime，不能再次构建一份核心状态。

## 异步上下文与事件型 API

### 显式上下文作为跨 runtime 的可靠接口

浏览器不能仅通过一个全局“当前运行”变量维护并发上下文。第一阶段不自动加载 Zone.js，也不承诺任意原生 `async/await` 后的隐式父级恢复。OTel 指南展示了上下文管理器的配置方法，本 SDK 的绑定句柄另行保存父级，避免将正确性依赖于应用的编译目标或 Promise 补丁。[OpenTelemetry Context](https://opentelemetry.io/docs/languages/js/context/)

新增 `TelemetryContext`，保存 OTel Context 与该运行的内容采样决定，由 SDK 创建，不包含上报凭证。`parent` 优先级高于同步活动上下文，绑定句柄始终提供自己的上下文。根运行默认创建独立 Trace，外部链路接续必须显式传入父级。

顶层 helper 未传 `parent` 时，只能使用实际存在的活动上下文。浏览器缺少活动上下文时创建独立 Trace，并提供可开启的开发诊断，不能偷用最近一次运行。文档和示例一律使用绑定句柄或显式上下文。`currentTraceId(context?)` 与 `currentSpanId(context?)` 增加显式读取形式，原有无参形式仍读取 OTel 当前上下文。

内容采样也使用 `TelemetryContext`。现有 `content.ts` 只从活动上下文读取采样的实现需要同步调整，防止两个并发运行互相影响。`wrapOpenAI` 可通过 `parent` 绑定运行，Span、流消费回调与内容采集均使用该上下文。全局共享客户端可在每次运行创建轻量 wrapper，避免将长期客户端永久绑定某个运行。

### 支持 INKAPP 的回调生命周期

INKAPP 的执行事件会跨 Vue 回调和流消费，补充下列低层句柄接口，并在 Node 入口一并提供。

```ts
interface SpanHandle {
  readonly context: TelemetryContext;
  readonly traceId: string;
  readonly spanId: string;
  end(result?: SpanEndOptions): void;
}

interface LlmSpanHandle extends SpanHandle {
  setTelemetry(value: LlmCallTelemetry): void;
}

// AgentRunSpanHandle 同时提供绑定的 with*/start* 方法。
const run = startAgentRun({ runId, sessionId, taskType: "code_change" });
const llm = run.startLlmCall({ provider, requestModel });
llm.setTelemetry({ inputTokens: 100, outputTokens: 20 });
llm.end();
const tool = run.startToolCall({ name: "write_file", callId: toolCallId });
tool.end();
run.end({ status: "success", stopReason: "final_answer" });
```

`SpanEndOptions` 定义错误、输出摘要与可选完整输出，根运行还接受业务状态和 stop reason。`AgentRunSpanHandle` 的 `end` 使用独立的根运行结束类型。`end()` 幂等，记录业务结束时间后将遥测交给队列，调用方不等待上传。之后的更改只增加诊断计数，不能修改已结束 Span。

既有 `withAgentRun` 中 `run.complete()` 仍只记录状态，待业务回调完成后结束根 Span。低层 `startAgentRun` 使用 `end()` 真正结束。未设置业务结果时沿用 `partial`，明确的业务异常使用 `failed`。采集失败不转换为业务异常。

句柄内部保留父级、时钟与采样决定。业务 ID 到句柄的 Map 由每个运行的适配器持有，不共用 `currentStreamRequestId` 这种全局变量。重复终止事件不能重复导出，同一业务任务的真实重试产生新的 LLM Span。

每个根运行维护其尚未结束的子句柄。正常结束先结束子调用，再结束根；运行被取消或中断时，将未结束子调用标为中断并收束，不能因退出未触发回调而永久占用内存。根结束后拒绝继续创建属于该次运行的子调用，并返回可诊断的 no-op 句柄。成功子调用不会因为后续根运行失败而被改成失败。

Worker 只传递可序列化的 W3C `traceparent`、`tracestate` 和允许的采集元数据，不能结构化克隆整个 OTel Context。接收端重建上下文，不同 realm 各有 runtime，明确指定哪一侧记录工具 Span，避免双报。

## 直接上报与浏览器凭证

```mermaid
flowchart LR
  Studio[INKAPP 浏览器 Agent] --> SDK[runprism-otel-sdk]
  SDK -->|OTLP HTTP protobuf| Ingest[Runprism /v1/traces]
  SDK -->|文本内容| Content[Runprism /api/v1/content]
  SDK -->|读取采集配置| Config[Runprism /api/v1/browser/config]
  SDK -->|用户反馈| Feedback[Runprism /api/v1/feedback]
```

上图中的 config 为拟新增接口。鉴权、CORS、限额和浏览器接入配置由 Runprism 提供。AI Studio 业务 Proxy 继续承担现有模型调用职责，无需承担遥测转发。

### 项目公开写入 Key

采用在 Runprism 项目中创建的浏览器公开写入 Key，作为默认无业务后端改造的接入方式。Key 本身允许出现在前端配置中。它用于识别项目与写入配额，浏览器数据明确标为客户端来源，不能将该 Key 视为用户身份或数据真实性证明。

新增独立 `browser_ingest_keys` 记录，包含 Key 哈希、项目、允许的完整 origin、绑定 app/environment、到期时间、撤销时间、内容开关和配额。创建时只返回一次原始 Key，支持轮换与撤销。Key 格式为 `rp_browser_...`，与现有 Project API Token 分开识别。浏览器 Key 的鉴权结果包含 credential kind，内部权限只允许受限的 Trace、内容和用户反馈写入，以及读取自身浏览器配置。

浏览器 Key 不继承现有 `ingest` Token 的全部路径访问权限。新增 authorizer 与 permission 检查同时覆盖现有写入路由，禁止它读取内容、数据集、Trace 或运行实验。项目、app/environment 与来源标记以服务端凭证记录为准，不能用请求 body 或项目 header 切换。

公开 Key 可能被复制，非浏览器客户端也可以伪造 Origin。origin 检查与 CORS 限制网页使用范围，真实的滥用边界来自项目/Key/IP 配额、请求体和属性限制、撤销及写入权限限制。公开来源的 `userId`、反馈和状态均为客户端声明，不能用于账单或权威人工审核。需要可信用户归属的部署可后续增加短期用户授权模式，该模式不会改变遥测直报路径。

端点逐项授权、限流、撤销，以及避免在 URL 携带 Key 的约束参考 [OWASP REST Security](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html#api-keys)。公开 Key 对应的内容写入同样按不可信输入处理，不能绕过内容存储的检查或触发未授权操作。

为避免客户端污染现有可信 Trace，采集存储在已有项目所有权之外记录 Trace 的 credential kind 与浏览器 Key ID，拒绝跨类别及不同浏览器 Key 的追加。该标记来自 authorizer，不接受客户端属性覆盖。客户端来源进入查询及评估筛选条件。

接收端必须在处理浏览器 Key 前落实按 Key、项目和 IP 的写入限额与存储预算，content 使用单独字节配额。HTTP body、解码后的 Span 数量、属性长度、解码负载也受限。拒绝请求不会产生部分未经授权的写入。服务端设置具体额度，SDK 获取有效额度并降低本地批次上限。

### CORS 与网络配置

仅对浏览器需要的采集、内容、配置与反馈路由启用 CORS，采用 origin 精确匹配。预检处理在业务鉴权前完成，且不写入数据。实际请求仍验证 Key、origin 和路由权限。

允许 `POST`、配置读取的 `GET` 和 `OPTIONS`。允许头最小化为 `Content-Type`、`Authorization`，需要 SDK 自定义头时逐个加入。暴露 `Retry-After` 供退避读取。返回匹配的 `Access-Control-Allow-Origin` 与 `Vary: Origin`，预检可作有限时间缓存。SDK 使用 `credentials: "omit"`，Key 放在 Authorization header，不能放在 URL 中。错误响应也带相应 CORS 头，方便浏览器区分 401、429 与服务故障。

预检不会携带实际上报 Key，使用服务端已配置的 origin 集合和路由信息判断是否允许预检，实际请求再按 Key 的 origin 限制检查。CORS 不能替代实际请求授权。[MDN CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS)

部署说明包含 Runprism HTTPS 地址、应用 CSP 的 `connect-src` 配置和项目允许的 origin。SDK 不自动采集完整页面 URL、查询参数、DOM 或登录 Token。

## 配置与内容采集

`configureTracing` 的公共身份配置继续复用，新增浏览器可选配置。

| 配置 | 设计默认值与行为 |
| --- | --- |
| `browserKey` | 与 Node `headers` 凭证形式分开，生产浏览器使用此字段 |
| `contentCapture` | `metadata_only`，请求 full 时必须同时得到项目策略允许 |
| `batch.maxSpans` | 32，仍受序列化字节上限约束 |
| `batch.maxBytes` | 正常请求 256 KiB，按服务端额度下调 |
| `batch.flushIntervalMs` | 2,000 ms |
| `queue.maxSpans` | 2,048 |
| `queue.maxBytes` | 4 MiB，覆盖 Span、序列化数据和待上传内容 |
| `contentMaxBytes` | 浏览器默认单项 256 KiB，按策略下调 |
| `lifecycle.flushOnHidden` | Window 中默认开启，Worker 手动协调 |
| `lifecycle.keepaliveBudgetBytes` | SDK 自有未完成请求合计最多 48 KiB |

这些数值是初始工程选择，真实浏览器压测后调整，不能视为已验证容量。

新增浏览器配置接口返回绑定项目、允许的环境、采集模式、采样率、内容上限、导出限额、策略版本和过期时间。使用 HTTPS 和公开 Key 读取，不向浏览器分发 Node HMAC 密钥。Node 继续使用既有签名环境变量配置。

浏览器内容采集是客户端请求与服务端策略的交集。配置读取失败或过期时降级为 `metadata_only`，Trace 元数据仍可上报。内容写入端再次检查浏览器 Key 的内容权限及服务端政策，不能仅信任客户端模式。SDK 在根运行做一次内容采样，子 Span 继承同一决定。

完整输入输出在执行边界采集，先按既有规则脱敏，再使用 `/api/v1/content` 上传，成功后附加 Runprism content ID。文本内容默认限制大小，第一阶段不上传原始图片、音频或文件二进制。摘要与完整内容分开限制，不能把大文本塞入属性。

内容上传使用独立的有界异步流水线，不计入业务耗时。Span 的业务结束时间固定后，SDK 最多等待配置的内容超时，再导出其最终快照。未成功的内容引用保持缺失并计数，不能标记为已成功 full。采集队列已满时放弃新内容，保留能够容纳的运行元数据。每次 serialization、脱敏或提取回调异常均隔离为遥测错误。

已结束 Span 不做延后补写。当前存储对相同 Span ID 的重试保留首次写入，设计不依赖更新已入库的内容引用或用量。后续若需要事后对账，必须另行设计专用修订协议。

## 导出、重试与页面生命周期

### 正常导出

采用 OTLP/HTTP protobuf，复用 `/v1/traces`。fetch 不启用 Cookie，不自动插桩遥测请求。正常请求使用有超时的普通 fetch，最多 2 个并发，按实际序列化后的字节数拆分完整 OTLP 消息。

队列按先到先服务处理。根运行结束与错误 Span 优先进入下一个可发送批次。满队列先丢新内容，再淘汰低优先级待导出 Span，并记录丢弃数量和原因，业务线程不等待容量。单个 Span 超出上限时执行属性、事件限制，仍超限则丢弃并诊断，不能截断 protobuf 字节。

`429` 尊重可读取的 `Retry-After`。网络故障、超时、`408` 和 `5xx` 使用带抖动的指数退避，每批最多 3 次重试，存活时间最多 60 秒。`401/403` 暂停该凭证导出并报告鉴权错误，`400` 停止重试该批，`413` 尝试按 Span 拆批。OTLP 成功响应中的 `partial_success` 单独记录拒收数量，不把整个批次当成完全成功，也不盲目重传已接收 Span。

重试使用相同 Trace/Span ID 和相同最终快照。Trace 存储的重复插入忽略能力用于去重，不能据此宣称端到端 exactly-once。内容上传也受重试预算限制，在服务端增加幂等机制前，响应丢失后重试可能产生未引用的内容对象，需要由既有内容清理策略覆盖。

`forceFlushTracing` 等待当前快照的内容任务和导出任务在限定时间内完成，新增可选 deadline/keepalive 配置及结果摘要，未指定参数时兼容原调用。失败通过结果与 health 展示。`shutdownTracing` 为终态，解除监听、排空或计数丢弃；返回后不会继续安排重试。

保留 `getTelemetryHealth()` 的四个现有计数，并新增当前排队 Span/字节数、按原因丢弃、部分拒收、重试、鉴权失败和缺失 usage 计数。health 不包含原始内容或凭证。flush 摘要区分服务端确认、拒收、仍待发送与本地丢弃，不能将 fetch 已发起计为确认接收。

### 页面隐藏与离开

`visibilitychange` 进入 hidden 时立即尝试 flush 已结束 Span。应用切后台不代表业务失败，不能结束正在运行的根 Span。BFCache 的 `pagehide.persisted` 同样只 flush，恢复后继续使用既有运行。

对确认离开的非 BFCache 页面，尝试将仍开放的 Span 收束为未完整执行。根运行为 `partial`，附加受限的客户端中断诊断，不将其写成模型错误或已确认的用户取消。只有业务主动取消才能使用 `cancelled/user_abort`。`pagehide` 触发后的收束可能丢失，不能保证一定执行。

离页使用 `fetch({ keepalive: true })` 保留 Authorization header。SDK 限制自己的所有在途 keepalive body 总和为 48 KiB，并在预算内优先发送根运行和错误摘要。浏览器的共享 keepalive 配额还可能被应用其他请求占用，单次缩小请求也无法保证成功。批次必须独立序列化，不能把大包切字节。大内容不在离页时开始上传，已成功上传的引用可以保留。[MDN keepalive](https://developer.mozilla.org/en-US/docs/Web/API/Request/keepalive)、[Fetch 标准](https://fetch.spec.whatwg.org/)

不依赖 `beforeunload`、同步 XHR 或 `sendBeacon` 携带自定义鉴权。切后台、移动系统杀进程、断网均可能造成丢失。第一阶段能确认的是正常执行和浏览器允许的离页上报，不承诺强制终止后的完整链路。

服务端对收到的缺根或缺子 Span Trace 保留 `sealed_partial` 语义，不能将客户端主动标记的 success 等同于数据已完整到达。若根和子 Span 全部未发送，服务端可能完全不知道该次运行。第一阶段不另行引入运行租约协议，产品说明明确此限制。

当前存储只能检查已经见到的结构，根已到达而某个完整子树从未到达时，不能自动知道该子树存在。新增根属性 `agent.run.expected_child_spans`，记录该运行创建的可记录后代 Span 数，不因本地丢弃而减少。服务端在既有等待窗口后比较实际去重数量，不一致时标为部分到达。该字段需要先加入共享契约，旧 SDK 未提供时继续沿用现有完整性判定，界面不可声称已验证全部子调用到达。

## INKAPP 接入映射

适配器通过独立入口 `runprism-otel-sdk/adapters/pi` 提供，接口采用结构化对象，Pi 作为可选 peer，默认 SDK 不依赖 Vue 或 Pi。通用 SDK 维护导出和句柄，应用适配器负责读取现有事件。

| INKAPP 边界 | Runprism 行为 |
| --- | --- |
| 一次用户驱动的 Agent 执行开始 | `startAgentRun`，保留现有 runId，任务类型映射到已有 `code_change` |
| 项目对话 | 默认 `xtapp-project:<projectId>` 作为 session ID，保留项目内多次运行关联 |
| `streamFn` 的一次实际模型请求 | 创建 LLM Span，读取请求模型、上下文和明确的 provider 配置 |
| SSE done/error | 结束 LLM Span，提取 usage、结束原因、服务端耗时与 TTFT |
| `beforeToolCall` / `afterToolCall` | 创建及结束工具 Span，读取参数、结果、错误与业务 request ID |
| 真实模型重试 | 独立 LLM Span，附加重试次数，与初始尝试共用运行父级 |
| 成功、失败、预算停止、取消 | 映射到契约中已有的 status 与 stop reason |
| 用户反馈 | SDK `reportFeedback` 写入现有反馈接口，保存 runId 到 traceId 的关联 |

SDK 不能只订阅当前 `model.response.completed`。该事件缺少 usage，且 `turn_start → turn_end` 包含工具执行。适配模型流边界时保留 SSE 终止事件中已有的 `timeToFirstTokenMs`，映射到 `agent.llm.ttft_ms`，其口径为服务端测量值。Span 的时间范围使用浏览器请求发起至流完成，包含网络延迟。服务端 `durationMs` 使用 `agent.x.inkapp.server_duration_ms` 扩展属性保存，避免覆盖不同口径的 Span duration。

`requestModel` 为浏览器请求模型，`provider` 应取明确配置；恢复消息中的 `xtapp-proxy` 标签不能当作真实模型供应商。服务端重写后的模型名称、供应商内部重试与排队阶段在当前浏览器协议中不一定可见，保持缺失，不推断为已知。

正常完成时，`usage.input` 映射输入 Token，`usage.output` 映射输出 Token，`cacheRead` 为缓存输入 Token，不再把缓存量叠加到总输入量。`reasoningOutputTokens` 在存在时单独映射，它属于输出 Token 子集。未返回用量时不填写零，记录 `usage_missing` 诊断，汇总与评估侧区分未知和真实零。

费用由 Runprism 按请求模型及其价格表计算。该值为观测成本估算，不能声称与 INKAPP 账单完全一致。若要求账单口径一致，后续在既有模型响应或恢复协议中增加明确币种与费用值。费用为零的当前 SSE 占位值不作为真实成本传入。

断流认领回复时，当前 `settledReply.js` 构造空 usage。基础接入仍可记录 recovered 输出和未知用量。补齐恢复场景需要调整 INKAPP 的结算查询响应与浏览器消息构造，这属于现有模型数据协议扩展，遥测依旧由浏览器直报。

接入后 Runprism 生成自己的 OTel Trace/Span ID，原有 `runId/requestId/toolCallId` 作为业务关联值保存。不能把带前缀的业务 ID 直接转换为 OTel ID。结束后的 runId/traceId 关联保存在现有项目运行引用中，以便稍后反馈。用户标识需要在应用端按明确策略去标识化，不能直接上报邮箱或手机号。

反馈需等待对应 Trace 的上报确认；遇到 Trace 尚不可见的 404 可在有限期限内重试。`eventId` 在同一次反馈重试中保持稳定，后续修改产生新事件，不能覆盖为旧反馈。浏览器 Key 的反馈标为客户端声明，与可信人工审核区分。

## 服务端与契约变更

| 变更 | 交付要求 |
| --- | --- |
| 浏览器 Key 管理 | 项目权限检查、哈希存储、origin、配额、撤销、到期与轮换 |
| 浏览器配置接口 | 返回当前 Key 的受限政策，不返回其他项目或任何秘密 |
| 写入鉴权 | 浏览器 Key 与现有 Project Token 分支处理，检查每个端点的能力 |
| CORS | 预检、成功和错误响应可在真实跨域浏览器读取 |
| 采集来源与 Trace 所有权 | 服务端写入来源和 Key ID，阻止跨凭证类别追加，支持筛选 |
| 资源与存储限制 | 按 Key/项目/IP 限额，限制请求和解码负载，内容有独立预算 |
| 缺失指标处理 | 未知 Token、费用、缺内容和部分 Trace 在聚合及评估中可区分，根预期后代数与实际去重数比较 |
| 反馈 | 保留幂等和项目校验，识别客户端来源 |

Span 类型、状态、任务类型沿用现有 `0.1` 契约。新增公共字段 `agent.sdk.runtime = node | browser | worker` 和根运行的 `agent.run.expected_child_spans`，先加入契约源并生成 TS/Python 常量，再由实现引用。版本兼容性遵循现有发布流程核验。INKAPP 特有的服务端耗时、业务 request ID 等使用已有扩展命名空间。浏览器凭证、来源与服务端限额是新增控制面能力，不伪装成已存在的 SDK 参数。

## 实施顺序与验收

| 阶段 | 交付物 | 完成依据 |
| --- | --- | --- |
| 1 共享核心 | 双目标入口、静态版本、显式上下文、句柄与 Node 兼容 | 现有 SDK 测试和真实 Node 打包消费通过，浏览器模块图无 Node 依赖 |
| 2 浏览器闭环 | fetch 导出、队列、内容、生命周期，以及浏览器 Key/CORS/配置 | 真实跨域浏览器能直报、读响应，并验证权限与配额 |
| 3 INKAPP 试点 | Pi 适配入口、运行/模型/工具/反馈映射、SSE 指标保留 | 一次真实任务在 Runprism 展示完整核心链路，业务 ID 可回查 |
| 4 异常与发布 | 并发、恢复、取消、移动端与包产物验证，更新接入文档 | 已知丢失边界有测试证据，恢复用量缺失得到补齐或明确展示 |

浏览器 runtime、接收端权限及 CORS 组成一个可用交付单元。版本号与发布日期在实施完成后确定，设计稿不提前承诺发布。

### 必须覆盖的验证

1. 发布 tarball 的浏览器入口通过 Vite 和直接 esbuild 构建，不依赖 Node polyfill；浏览器声明在不安装 `@types/node` 的消费项目中通过。SSR、显式入口和根入口选中同一 runtime，Node 原有导出和数据集功能不回归。
2. Chromium、Firefox、WebKit 真浏览器运行。至少手动验证一次目标 iOS Safari 和 Android Chrome 的切后台、恢复与离开，记录设备和版本。模拟 DOM 不能代替原生 async/await 与生命周期验证。
3. 两个运行在原生 await、Promise.all、定时回调和流消费中交错。绑定方法、显式 parent 和 Worker 传递均不串 Trace，内容采样相互隔离。
4. 运行包含连续模型与工具调用，LLM Span 时间范围不包含之后的工具执行。重试、错误、取消和恢复各自状态正确，重复 end 不重复入库。
5. 正常 Token、缓存、推理 Token 映射正确。缺失 usage 保持未知，零费用占位值被忽略，SSE TTFT 与服务端耗时保留且口径清晰。
6. 跨域 protobuf/JSON 请求的预检、鉴权、成功和错误响应可读。拒绝未授权 origin、被撤销 Key、跨项目、跨类别 Trace 追加，以及浏览器 Key 的所有读取/管理权限。
7. 429、503、超时、413、部分成功和响应丢失的重试有界，重复 Span 不重复累计，队列与内容内存受限。导出故障不能影响模型流和业务结果。
8. 内容权限被关闭、策略过期、内容超时、满队列与错误提取器均安全降级，Span 不携带失效引用，不误标完整采集。反馈在 Trace 入库前暂不可见时可有限重试，重复 eventId 幂等。
9. 页面 hidden 不结束运行，BFCache 恢复不生成重复根。非 BFCache 离开只做有界 keepalive，合计预算包含在途请求。强杀导致丢失的场景按部分或未知呈现，不报告保证送达。
10. Node、浏览器和 Worker 的 build/import 烟测，SDK release 检查及 npm tarball 消费测试纳入 CI。检查第三方依赖的许可证、包体和 Node engine 声明，以实际发布产物为准。

## 参考资料

外部资料核查于 2026-12-15。以上队列额度、API 和阶段拆分属于本项目的设计选择。

- [OpenTelemetry 浏览器集成指南](https://opentelemetry.io/docs/languages/js/getting-started/browser/)说明浏览器集成状态与 TracerProvider 配置。
- [OpenTelemetry JavaScript Context](https://opentelemetry.io/docs/languages/js/context/)说明 Context API 与活动上下文。
- [OpenTelemetry JavaScript Exporters](https://opentelemetry.io/docs/languages/js/exporters/)说明浏览器的 OTLP/HTTP 导出与接收端配置。
- [MDN CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS)说明预检及跨域响应头。
- [MDN Request.keepalive](https://developer.mozilla.org/en-US/docs/Web/API/Request/keepalive)说明离页 fetch 的使用方式。
- [Fetch Standard](https://fetch.spec.whatwg.org/)定义 keepalive 请求与在途请求体配额。
- [OWASP REST Security](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html)说明端点授权、API Key 限流与撤销、URL 凭证泄漏等边界。
