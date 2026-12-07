# H0-03 / H0-04 / H0-05 宿主能力契约矩阵（feasibility）

环境与版本见 `manifest.json`；原始事件、stdout/stderr 与结果在 `probes/<scenario>/`。
所有探针均在隔离 agentDir（临时目录，settings 为空或最小）与真实 Pi 1.8.0 中运行，使用 `@earendil-works/pi-ai` 的 `fauxProvider`，不调用真实模型。

## 1. 探针总表（16/16 通过）

| 场景 | 证据目录 | 结论 |
|---|---|---|
| 工具阶段拦截 | `probes/guard-block-edit-write-bash/` | `tool_call` 可阻断 write/bash；被阻断工具零副作用；自定义工具照常执行 |
| 并行 sibling | `probes/parallel-siblings/` | 同一 assistant 消息的两个调用逐个预检后并发执行；快任务在慢任务结束前完成 |
| settle 边界续跑 | `probes/settle-continue/` | `agent_before_settle` 必须同时返回 `entries`（custom_message）+`continue:true` 才产生下一次请求；仅 `continue:true` 会报 “without runnable model context” |
| settled 后自动唤醒 | `probes/auto-continue-after-settled/` | `agent_settled` 内 `pi.sendMessage(...,{triggerTurn:true})` 在处理器结束后启动一次新 run（provider 调用 2 次） |
| settle 负例 | `probes/settle-continue-invalid/` | 仅返回 `continue:true` 被宿主拒绝：`agent_before_settle requested continuation without runnable model context`；provider 调用 1 次 |
| settled 后不唤醒 | `probes/no-turn-after-settled/` | `triggerTurn:false` 只存储消息，不产生模型请求（provider 调用 1 次） |
| 输入闸门 | `probes/input-block/` | `input` 返回 `{action:'handled'}` 后零模型请求、零 `before_agent_start` |
| 命令等待空闲 | `probes/command-waitforidle/` | 命令上下文 `waitForIdle()` 可用；命令内可使用 `pi.sendMessage` |
| 用户独立 Bash 回退 | `probes/user-bash-fallthrough/` | RPC `bash` 触发 `user_bash` 且命令由宿主执行、marker 落盘；无 Gate 活动登记。结合 Gate 源码 `index.ts:236-238`（guard 缺失且无需审批返回 `undefined`）判定为 Gate 回退，属代码+行为推断，TUI `!` 未单独实测 |
| 用户独立 Bash 接管 | `probes/user-bash-operations-intercept/` | 返回自建 `operations.exec` 可完全接管执行；spawn/cleanup 可观测 |
| 模型 Bash + Gate 放行 | `probes/tool-bash-gate-allow/` | Gate 注册的 bash 工具实际执行并落盘 marker |
| 模型 Bash + Gate 拒绝 | `probes/tool-bash-gate-deny/` | 非 TUI 下危险命令被 Gate 拒绝（`isError:true`），零执行 |
| 命令驱动 Plan 零主模型回合 | `probes/plan-command-zero-main-turn/` | 命令内仅执行本地逻辑并 `sendMessage(triggerTurn:false)`：provider 调用 0、`before_agent_start` 0 |
| 会话替换 | `probes/session-new/` | `new_session` 触发 `session_shutdown(reason=new)` + 新 `session_start`；扩展运行时重建 |
| 会话克隆 | `probes/session-clone/` | `clone` 触发 `session_before_fork` + `session_shutdown(reason=fork)` + 新 `session_start` |
| 扩展重载 | `probes/extension-reload/` | 命令内 `ctx.reload()` 触发 `session_shutdown(reason=reload)` 并重新加载扩展运行时 |

### 关键事件顺序事实

- `tool_execution_start` 可先于 `tool_call` 记录，但 `tool_call` 仍在真实 `execute()` 之前；阻断后工具不执行。设计不得把 `tool_execution_start` 当权限点。
- `agent_end` 后仍可能出现自动重试/压缩/排队；最终静止点用 `agent_settled`（`agent_before_settle` 仅在其前）。
- 并行 sibling 的 `tool_call` 预检逐个发生，随后并发执行；不得在 `verify` 工具回调内假设同批写入已结束。

## 2. SDK 端到端可行性（H0-04）

证据：`probes/sdk-e2e/result.json`、`steps.json`。脚本 `scripts/h0-sdk-probe.mjs`。

- 同一进程创建两个独立 SDK Session（不同 sessionId，同 cwd），实现者用原生 `write` 工具修复 fixture，真实 `node calc.test.js` 检查通过。
- 全新 reviewer Session 读取实际文件并返回结构化 JSON verdict；不共享实现者上下文。
- 手动 `git worktree add --detach` 后第三个 Session 在 worktree 内原生 `write`：worktree 内容变更、父树不变（`parentUnchanged:true`）。
- 结论：不新增执行平台即可实现“原生实现→真实检查→独立审查→隔离工作树”。

## 3. Bash 入口支持矩阵（H0-03 冻结草案）

| 入口 | 实际提供方 | 登记点 | 无需审批/无 guard 行为 | H0 结论 |
|---|---|---|---|---|
| 模型 `tool_bash` | Gate 注册的 `bash` 工具（`index.ts:64-167`） | Gate `execute()` 内：guard→policy→审批→spawn hook | 不适用（始终走 Gate 工具） | 已受控；批准后 H2 增加 pending/lease 登记 |
| 用户 `user_bash`（TUI `!`/`!!`、RPC `bash`） | Gate `user_bash` handler（`index.ts:177-268`） | handler 入口；`prompt` 分支在审批前；`allow`+guard 分支在 operations.exec | **返回 `undefined` → 宿主本地执行，无活动记录（已复现）** | H2 前必须按 §8.5 补 ExecutionActivity 与 quiescence lease，并在该分支改为自有 operations 或明确拒绝 |

Gate 最小补丁计划（H2-02，不在 H0 实施）：

1. 新增持久 `ExecutionActivity` store（atomic write+fsync）：`{executionId,source,sessionId,cwd,state,cleanup,generation}`。
2. 两个真实入口在“接受命令、任何 await/审批/spawn 之前”登记 `pending`；拒绝且证明未启动→`finished`；启动后 `running`；清理确认→`finished+confirmed`。
3. 同一同步临界区实现 `query+tryAcquire` 的短时 quiescence lease（owner/leaseId/generation/token），持 lease 时新冲突命令在实际提供方入口拒绝；release 精确 CAS；reload 先读权威记录。
4. 无 guard/无需审批分支不得再 `return undefined`：改由 Gate 自己的 `operations.exec` 执行并登记；无法包装时明确拒绝并提示。
5. `recoverRelease` 仅收尾：以原 release operationId 关闭原 lease/claim，不签发新执行权。

## 4. HC01–HC10 H0 状态（feasibility，不等于产品验收）

| ID | H0 状态 | 证据 | 未闭项 |
|---|---|---|---|
| HC01 | PARTIAL PASS | guard/parallel/input/user_bash/Gate 放行与拒绝 | 审批在途时 verify/approve/resume 的 lease 竞争、无 guard 分支持久登记 → H2 |
| HC02 | PASS | `sdk-e2e` 双 Session、worktree | 旧 Attempt 与新 Attempt 竞态需 H1 Facade |
| HC03 | PARTIAL PASS | `before_agent_start`、prompt 生成可用、并行 sibling 事实 | 独立 system-prompt section 与 20 轮 payload 需 H2/H5 |
| HC04 | PARTIAL PASS | settled 自动唤醒/无唤醒、waitForIdle、命令零主模型回合、session new | tool abort/retry/compaction、Gate reload、丢 ACK → H2/H5 |
| HC05 | PARTIAL（4 语言） | `check-adapter`：Node/Bun/Python/Rust/Java 真实 Red/Green；进程组清理 | Go 未安装（NOT_RUN）；Maven/Gradle 身份、JUnit/TAP 报告契约 → H2-03 |
| HC06 | PASS | `sdk-e2e` worktree | 同 managed ref 多 worker 继承 → H3 |
| HC07 | PARTIAL PASS | `session-new`、`session-clone` 替换事件 | tree/reopen/两进程旧 token → H2/H5 |
| HC08 | PARTIAL PASS | 扩展不接管全局 tools；Gate 实际来源 | LSP/DAP/MCP/codemode 组合加载顺序 → H2/H5 |
| HC09 | NOT_RUN | 类型/运行时已用 1.8.0 实测；最低支持版本未冻结 | H1/H6 固定 |
| HC10 | PASS（可行性） | `sdk-e2e` + `probes/guard-block-edit-write-bash` | H2 正式 Simple Coding 闭环仍须重测 |

## 5. UI 复用基线（H0-05）

证据：`probes/ui-inventory/result.json`。

- pi-ui 0.10.3 实际导出 40+ 项；计划要求的 `StatusLine/Panel/ToolCard/TreeList/SegmentBar/InlineGauge/TodoView/ApprovalView/AskView/fromPiTheme/displayWidth/wrap/fitLine/Inset/OutputBlock/CodeBlock` 全部存在。
- 消费方解析：pi-subagents/tool-ui/session-todo/prompt/ask/approval-gate 均依赖 `^0.10.0–0.10.1`，无嵌套 pi-ui 副本；pi-annotate 无 pi-ui 依赖。
- Workflow 自身零依赖、无 pi-tui；pi-ui 作为可选展示依赖，H5 前不改其他扩展渲染。
- 40–240 列、CJK、透明背景、主题切换、Ghostty+tmux 的真实视觉验收在 H5 UI01–UI15；H0 只冻结导出与解析。

## 6. 检查适配事实（H0-05）

证据：`probes/check-adapter/result.json`。

- 真实执行：Node 25、Bun 1.3.14、Python 3.14（unittest）、Rust 1.97（cargo test，离线）、Java 17（javac+java）。
- Red 均为非零退出且输出为断言失败；Green 均为 0；Red/Green 使用各自全新副本，避免 `__pycache__`、`target`、`*.class` 跨阶段污染。
- 进程组：`detached:true` 启动 `sh` 子进程树，800ms 超时对进程组 SIGTERM，孙进程确认消失（`childAliveAfterGroupKill:false`）。
- Go 未安装 → NOT_RUN；Maven/Gradle 与 JUnit/TAP 报告解析 → H2-03。

## 7. 回归绑定事实（H0-05）

证据：`probes/regression-binding/result.json`。

- 冻结测试输入 manifest（逐文件 SHA-256 + 有序 digest）；Red 建立于 buggy base。
- 仅修改生产代码后 Green 通过；同名测试但断言被弱化 → 测试输入 digest 改变，原 Red 绑定失效。
- 在独立 `git worktree` 恢复 base 生产代码、仅应用原测试输入后重建 Red；当前交付树不变、生产修复不被复制。
- 逻辑回归身份相同、执行身份（含实际 root）不同 → 拒绝借用另一棵树的授权。

## 8. Core / optional 区分

| 能力 | 级别 | H0 证据 | 缺失时行为 |
|---|---|---|---|
| 公开工具拦截 / `input` / `agent_settled` / `sendMessage` | Core | 13 项探针 | 正式组合无自动推进路径则 blocked，不降级为人工点击冒充 |
| 命令上下文 `waitForIdle` / `new_session` 生命周期 | Core | `command-waitforidle`、`session-new` | 无安全边界时显式 resume |
| 独立 SDK Session + 真实检查 + 独立 reviewer | Core | `sdk-e2e` | 无 Runtime 只读/文本输出不宣称独立 review |
| Git worktree 隔离 | Core（H3） | `sdk-e2e` | 无 managed workspace 时仅 Inline 协作 |
| Gate 活动登记 + quiescence lease | Core（正式 Gate 组合） | H0 仅复现回退并冻结补丁 | 无等效接缝则禁用该入口/组合 |
| pi-ui 状态/卡片/审批组件 | Optional | `ui-inventory` | 公开纯文本 status/notify；无 UI 不批准 |
| pi-annotate v2 | Optional | 未探针 | native confirm 全文审批保持同等语义 |
| Todo 投影 | Optional | 未探针 | `/workflow status` 文本详情 |
| LSP/DAP/pi-prompt | Optional | 未探针 | 缺专业工具走通用路径，不阻断 Core |
| Go / Maven / JUnit-TAP 报告 | 环境依赖 | `check-adapter`（Go NOT_RUN） | 明确 NOT_RUN 并补装工具链，不以伪造测试代替 |

## 9. 冻结产物索引

- 验收分母：`expected-evidence.json`（HC10 + A01–A36 + ARC01–ARC25 + UI01–UI15；A30/A32 分 candidate/production）。
- A/B 配对基线与 SLO 目标：`baseline.json`（A 已冻结，B 未实现；目标非当前结果）。
- 迁移清单与旧仓风险：`migration-inventory.md`。
- 原始探针：`probes/summary.json` 与各场景目录。

## 10. H0 Exit 剩余项

- H0-03：Gate 审批在途/无 guard 分支的持久活动与 lease 仅在 H0 冻结补丁计划；产品行为在 H2-02 实测。
- H0-05：Go/Maven 工具链与报告契约；H2-03 补齐。
- H0-06：`expected-evidence.json` 已生成；独立架构审查与复核记录见 `review/h0-arch-review.md`（原审 P1 已修，复核结论以该文件为准）。
- 未完成复核前不进入 H1 生产重构。
