# Runprism CI 回归门禁

## 1. 签发 Project API Token

在 Runprism 控制台为试点项目签发一个专用 Token，scopes 至少包含：

- `datasets:read`
- `datasets:content:read`
- `experiments:run`

Token 只能保存为 GitHub Environment Secret，例如 `RUNPRISM_PROJECT_TOKEN`。不要在 `pull_request_target` 中执行 PR 代码，也不要向 fork PR 暴露 Secret。

## 2. 在测试代码中运行数据集

TypeScript：

```ts
import { runDataset } from "runprism-otel-sdk";

const result = await runDataset({
  datasetId: process.env.RUNPRISM_DATASET_ID!,
  revisionId: process.env.RUNPRISM_DATASET_REVISION_ID!,
  token: process.env.RUNPRISM_PROJECT_TOKEN!,
  evaluatorIds: [process.env.RUNPRISM_EVALUATOR_ID!],
  prompt: {
    name: "support-agent",
    content: await readFile("prompts/support-agent.txt", "utf8"),
  },
  run: async (item) => agent(item.input),
});

console.log(result.experiment.experimentId);
```

`runDataset` 会为每条用例创建独立的 `agent.run` 根 Span，写入 `evalCaseId`、`promptVersion = SHA-256(prompt)` 和当前 `serviceVersion`，等待 Trace 导出完成后创建实验并轮询到完成。

Python：

```python
from pathlib import Path
from runprism import run_dataset

result = run_dataset(
    dataset_id=os.environ["RUNPRISM_DATASET_ID"],
    revision_id=os.environ["RUNPRISM_DATASET_REVISION_ID"],
    token=os.environ["RUNPRISM_PROJECT_TOKEN"],
    evaluator_ids=[os.environ["RUNPRISM_EVALUATOR_ID"]],
    prompt={
        "name": "support-agent",
        "content": Path("prompts/support-agent.txt").read_text(),
    },
    run=lambda item, context: agent(item.input),
)
```

运行数据集的进程必须启用全量内容捕获，否则候选 Trace 缺少输入输出，不能打分。

## 3. 调用 CLI 门禁

候选实验创建完成后：

```bash
node packages/cli/dist/cli.js eval run \
  --api-url "$RUNPRISM_API_URL" \
  --baseline-experiment "$RUNPRISM_BASELINE_EXPERIMENT" \
  --experiment "$RUNPRISM_CANDIDATE_EXPERIMENT" \
  --max-score-drop 0.05 \
  --max-pass-rate-drop 0.05 \
  --max-regressions 0
```

退出码：`0` 通过，`1` 门禁失败，`2` 参数或服务错误。CLI 默认输出 GitHub Job Summary 兼容的 Markdown，并自动追加到 `$GITHUB_STEP_SUMMARY`。

建议先让同一基线连续运行两次，用两次结果确定分数和通过率的允许波动，再设置阈值。模型 Judge 有随机性时，不应使用“任何下降都失败”。

## 4. GitHub Action

仓库内 Action 位于 `.github/actions/runprism-eval`。工作流先运行 Agent 数据集并得到候选实验 ID，再调用门禁：

```yaml
name: Agent regression

on:
  pull_request:
    branches: [main]

permissions:
  contents: read
  pull-requests: write

jobs:
  evaluate:
    runs-on: ubuntu-latest
    environment: runprism-ci
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 24
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm build
      - name: Run dataset experiment
        env:
          RUNPRISM_API_URL: ${{ vars.RUNPRISM_API_URL }}
          RUNPRISM_PROJECT_TOKEN: ${{ secrets.RUNPRISM_PROJECT_TOKEN }}
          RUNPRISM_DATASET_ID: ${{ vars.RUNPRISM_DATASET_ID }}
          RUNPRISM_DATASET_REVISION_ID: ${{ vars.RUNPRISM_DATASET_REVISION_ID }}
          RUNPRISM_EVALUATOR_ID: ${{ vars.RUNPRISM_EVALUATOR_ID }}
        run: pnpm agent:evaluate
      - name: Run Runprism gate
        uses: ./.github/actions/runprism-eval
        with:
          project-token: ${{ secrets.RUNPRISM_PROJECT_TOKEN }}
          api-url: ${{ vars.RUNPRISM_API_URL }}
          baseline-experiment: ${{ vars.RUNPRISM_BASELINE_EXPERIMENT }}
          experiment: ${{ vars.RUNPRISM_CANDIDATE_EXPERIMENT }}
          max-score-drop: "0.05"
          max-pass-rate-drop: "0.05"
          max-regressions: "0"
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

Action 会用固定的 `<!-- runprism-eval -->` 标记创建或更新同一条 PR 评论。评论和 Job Summary 只包含用例 ID、分数、状态和 Trace 链接，不包含用例输入、期望输出或模型输出。
