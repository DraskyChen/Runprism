# Runprism 告警与飞书通知

## 部署配置

服务端与 worker 必须使用同一个：

```bash
ALERT_CONFIG_ENCRYPTION_KEY=<至少 32 个随机字符>
RUNPRISM_PUBLIC_URL=https://runprism.example.com
```

`ALERT_CONFIG_ENCRYPTION_KEY` 用于加密飞书 Webhook URL 和签名密钥，生产环境缺失时服务会拒绝启动。轮换该密钥前必须先重新保存所有项目的通知配置，否则旧密文无法解密。

`RUNPRISM_PUBLIC_URL` 用于生成飞书卡片中的 Trace 和 Dashboard 链接。

## 支持的规则

| 指标 | 说明 | 常用比较方式 |
| --- | --- | --- |
| `failure_rate` | 窗口内 failed / timeout Trace 占比 | `gt` 或 `gte` |
| `p95_latency_ms` | 窗口内 Trace 延迟 P95 | `gt` 或 `gte` |
| `cost_micros_per_hour` | 窗口内总成本折算为每小时 | `gt` 或 `gte` |
| `online_eval_pass_rate` | 在线评测分数的通过率 | `lt` 或 `lte` |

规则归属于项目，可设置 5 分钟到 7 天的窗口，并按 `appName`、`environment`、`taskType` 过滤。没有样本时指标为未知，不会因此误报恢复。

## 去重与恢复

每条规则最多存在一个 `firing` 事件。条件持续满足时只保留原事件，不重复推送；条件恢复后，同一个事件转为 `resolved` 并进入通知队列。发送失败按 1、5、15、60 分钟退避，5 次后标记失败。

事件、通知状态和最近错误都可以在运维页查看。飞书返回非 2xx 或非零业务码时，错误会写入项目通知配置，便于发现签名或 Webhook 配置问题。

## 飞书安全

1. 在飞书群中添加“自定义机器人”，开启签名校验。
2. 在 Runprism 运维页保存 Webhook URL 和签名密钥。
3. API 只返回 Webhook 域名，不返回 URL 路径或签名密钥。
4. 不要在工单、日志或截图中粘贴完整 Webhook URL。

卡片只包含指标和 Trace 元数据，不包含用户输入、模型输出或其他捕获内容。打开 Trace 仍需要控制台登录权限。

## 当前边界

- 首版只支持飞书自定义机器人，不发送通用 Webhook。
- 告警指标从 PostgreSQL Trace 和在线评测分数计算，不新建独立流式管道。
- 真实飞书群限流、跨实例并发发送和长期去重仍需生产验收。
