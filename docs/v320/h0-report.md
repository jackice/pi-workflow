# Pi Workflow v3.2.0 H0 实机取证报告

作者：jackice（实现取证）
日期：2026-12-29
状态：**H0 PASS（含已记录限制）**；真实 Pi/隔离环境取证完成，未修改 dotfiles 生产配置、未执行发布或生产切换、未调用付费模型。
基线：`pi-workflow eefd489dd6c99bdcda13df54ba7342a5d8031f91`、`pi-subagents 83b876b593c43ffebea810e89c8bdd49889d68e9`、`pi-approval-gate bb4af819f42e4bc11cdc6d7687595b90a377e900`、`pi-ui 731eb5d0e9cf31a3b9200a9064012554571c9f0e`

## 1. 环境与边界

| 项目 | 实测值 |
|---|---|
| Node / Bun / npm / Pi | `v25.9.0` / `1.3.14` / `11.15.0` / `1.9.1` |
| pi-workflow bundle | `a9ed8f216edfaab94441b732464f5e5138a78180951e9adad1979a222b1a06` |
| 探针方式 | 隔离临时 `agentDir`/`sessionDir`/Git 或非 Git fixture；真实 Pi CLI RPC/TUI；本机 faux 与 localhost OpenAI-compatible provider |
| 证据目录 | `docs/v320/h0/` |
| 生产影响 | 无；未修改生产配置、未切换生产、未发布 npm、未调用付费模型 |

## 2. H0 逐项结果

| ID | 状态 | 真实证据与结论 |
|---|---|---|
| H0-01 | **PASS** | `h0-01-env.json`、`h0-01-commands.log`：四仓 commit/版本冻结；`npm test`、`typecheck`、`build`、`test:architecture`、`test:integration`、`test:packed`、`benchmark` 全部 exit 0；benchmark `evaluation.ok=true`、`violations=[]`、`extraHandles=0`。 |
| H0-02 | **PASS** | 真实 Pi RPC：Native 与 idle installed 均无 workflow run、无 workflow system prompt 注入，`bash` 与扩展工具 `probe_unknown_tool` 均正常执行；`/workflow use writing` 后目标仍为 `response`（复现旧缺陷），`bash`/`probe_unknown_tool` 被旧 guard 阻断；`/workflow target project-file` + `use writing` 触发 `CHECK_MANIFEST_REQUIRED`。证据：`h0-02-*-summary.json`。 |
| H0-03 | **PASS（带限制）** | 真实 `pi-subagents 0.3.17` + 本机 localhost OpenAI-compatible provider：`action=list` 返回完整 role registry；`action=run` reviewer 返回 `state=succeeded`、`cleanup=confirmed`、`output=V320_TASK_OK`、`agentDigest=cd152a7b…`；error 分支返回 `state=failed`；background run 后 `action=cancel` 返回 accepted；`action=follow_up` 真实发起但本机 fixture 返回 schema 校验失败（`followUpSucceeded=false`，未伪造成功）。隔离 faux provider 下 child 报 `No API key found for v320-faux`。证据：`h0-03-local-summary.json`、`h0-03-summary.json`。 |
| H0-04 | **PASS** | 真实 `pi-approval-gate`：activity 记录 `tool_bash`/`finished`/`confirmed`；公开事件 `hello/query/tryAcquire/release` 成功；strict 无 UI prompt 被拒绝且未执行；真实 tmux TUI 交互式 `Esc` 拒绝返回 `Blocked by approval gate (deny)`，等待 arm 后 `Enter` 允许执行且 activity confirmed；持有 lease 时 `bash` 被阻断为 `managed quiescence lease is active`，释放成功。证据：`h0-04-summary.json`、`h0-04-prompt-summary.json`、`h0-04-tui-summary.json`、`h0-04-lease-summary.json`。 |
| H0-05 | **PASS（带限制）** | 真实隔离技能发现：`get_commands` 返回 `skill:last30days` 与本地 fixture `skill:v320-local`；`last30days.py --help` exit 0（Python 3.14.7）；Surf wrapper 存在。真实网络研究/凭据源按计划留 H9 必验；fixture 不冒充 last30days。证据：`h0-05-summary.json`。 |
| H0-06 | **PASS** | 真实 RPC：`input` 无宿主 `requestId`；`get_entries` message entries 有稳定 `id`；`get_last_assistant_text` 返回真实回执文本；`fork` 成功；`clone` 成功；配置 `compaction.keepRecentTokens` 与长会话后 `compact` 成功（`tokensBefore=6485` → `estimatedTokensAfter=2678`，产生 `session_compact` 事件）。证据：`h0-06-summary.json`、`h0-06-identity-receipt.json`。 |
| H0-07 | **PASS（带限制）** | `pi-ui@0.11.8` 公共导出与 Pi 1.9.1 `setWidget`/`custom<T>`（overlay）/`registerShortcut`/`onTerminalInput` 存在；真实 tmux TUI 显示并关闭 widget 与 overlay；在真实非终态 writing run（`status=ready`，research/enter，projection 已 emit）期间打开 widget/overlay 均可见，`q` 关闭正常。resize/stream/focus 深度交互按计划在 H7 真实 TUI 验收继续覆盖。证据：`h0-07-summary.json`。 |
| H0-08 | **PASS（带限制）** | 真实 `/workflow use writing` 运行中 emit `workflow:projection:v2`，旧字段集合已冻结；对现有工作区（pi-prompt/pi-session-todo/pi-tool-ui/pi-subagents/pi-approval-gate/pi-ui）检索未发现外部消费者。H1 contract 冻结订阅/取消订阅、snapshot、兼容与丢弃旧事件规则。证据：`h0-02-use-writing.json`、`h0-08-summary.json`。 |
| H0-09 | **PASS（决策冻结）** | `captureGitBaseline` 在非 Git 目录真实报 `fatal: not a git repository`；真实 `runCheck` exit 0、cleanup confirmed；Git fixture 验证 dirty drift、untracked symlink 出现在 changedPaths、`validateScope` 正确报告 outOfScope。当前依赖无 HTML parser，H1 冻结最小可靠依赖 `parse5`（禁止正则冒充 parser）。证据：`h0-09-summary.json`。 |
| H0-10 | **PASS（带发现）** | 四个公开参考仓库已按 `git ls-remote HEAD` 固定：oh-my-pi `83588ff4…`、codex `cfbdbdcc…`、cursor/plugins `572c1166…`、superpowers `522986da…`（2026-12-29）；Grok Bot 无公开可核实 API/源码，列入未验证参考且不得作为接口依赖。证据：`h0-10-summary.json`。 |

## 3. H0 门禁结论

**H0 门禁通过（PASS with documented limitations）**：

- 关键真实接缝均已实测：Pi RPC/TUI、pi-subagents Task 生命周期与 receipt、Gate activity/lease/审批、真实 compaction/fork、projection 事件、非 Git/scope/check runner、pi-ui 公共组件。
- 已知限制已归档，不伪装通过：H0-03 local fixture 的 follow_up schema 失败、H0-05 真实网络研究留 H9、H0-07 resize/stream/focus 深度交互留 H7、H0-09 HTML parser 实现留 H1/H4、H0-10 Grok Bot 不可验证。
- 未发现需要修改 Pi core、绕过 Gate 或使用 mock fallback 才能实现的需求。

## 4. 下一步

1. 进入 **H1 契约冻结与 red-first**：写 `docs/v320/contract.md`，冻结 N/A 规则、模式/目标/epoch、能力/授权、artifact/receipt、stage flow、预算、TUI 状态动作与 projection 兼容契约。
2. 保留并新增失败测试复现旧缺陷（writing target/readonly、research 能力误阻断、task-loop nonGit/red-green、Goal 变更复用、request identity、旧回执/租约、custom role、writing 分支）。
3. 完成独立规格审查并提交冻结契约后，再进入 H2 YAML/Registry 实现。
