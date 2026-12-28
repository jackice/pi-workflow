# H7 v3.1.1 真实模型授权记录

- 候选提交：`a974fbb49b826e6bae199125e572c4b92d9e0c75`
- Bundle SHA-256：`c4c70d73be1cc03ac8064cf8dd21b2b491fc744ba3e58d0246c566b7b82dc497`
- 授权模型：用户通过授权表单选择 `opencode-go/deepseek-flash`；当前 Pi 配置中对应实际模型 ID 为 `opencode-go/deepseek-v4.1-flash`。
- 授权范围：仅 T19 真实模型验证与 H7 candidate 证据；使用隔离临时 `agentDir`/项目/session；不修改生产 agentDir、不发布、不切换生产。
- 请求约束与观察：
  - 首次完整 T19 运行：`--max-requests 200`，实际观察 122 个 assistant messages；7/9 场景通过。
  - `native-zh` 冒烟：1 个 assistant message。
  - 中断的 `feature-complex` 重试：临时 agentDir 计数 46 个 assistant messages，因 shell 超时中止。
  - 最终重试（`feature-complex` + `review`）：`--max-requests 120`，实际观察 70 个 assistant messages（feature-complex 51、review 19）；两场景均 PASS，并与初始 7 个通过场景合并为 9/9 PASS。
  - 记录的可观察总量：122 + 1 + 46 + 70 = 239 个 assistant messages（跨多次调用；用户仅明确模型，未给出数值预算，调用前设置了保护性硬上限并在此如实披露）。
- 证据：`probes/t19-real-model.json`（`allPassed=true`，9 个必需场景全部通过）、`probes/t19-real-model-initial.json`（初始失败证据与 provenance）。

## T20 复审补充归档与预算

- 真实模型 smoke 原始报告：`probes/t19-smoke-native-zh.json`。
- 中断重试现场：`probes/interrupted-feature-complex/`（含 workflow run state、session 与 subagent session）。
- 已归档的最终真实模型报告：`probes/t19-real-model.json`，其合并前报告以 `priorReport` 绑定 `probes/t19-real-model-initial.json`。
- 用户授权模型：`opencode-go/deepseek-v4.1-flash`；截至冻结的实际用量为 239 条 assistant messages（含 smoke、失败现场、重试、feature-complex 与最终 T19）。没有追加付费模型调用；后续如需扩大预算必须重新获得用户明确授权。

## 用户数值预算确认（2026-12-28）

- 用户已确认截至当前已发生的 **239 次** assistant messages 用量。
- 用户批准后续真实模型调用上限 **300 次**（即累计至多 539 次）；超过该上限前必须重新获得用户明确授权。
