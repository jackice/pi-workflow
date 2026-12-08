# H2-01 Core、Playbook、Journal 与恢复

状态：完成。实现于 pi-workflow，无宿主 import；单元/契约测试 17/17。

## 交付

| 模块 | 内容 |
|---|---|
| `src/core/reducer.ts` | `WorkflowRun`/Event/Status 模型、有限 transition matrix、revision 守卫、effect intent、预算预留/准入/结算、终态不可改写 |
| `src/playbooks/schema.ts` | 线性 Playbook schema、严格校验、digest、只读 Registry；新增合法 Playbook 不改 Engine |
| `src/storage/journal.ts` | canonical JSONL + hash chain、append+fsync、checkpoint、半行/中段损坏区分 |
| `src/storage/controller-lock.ts` | 单 controller 锁、token 精确释放、旧 token 不能释放新锁 |
| `src/storage/store.ts` | journal 为事实源，transition 后 checkpoint，可重启恢复 |
| `src/doctor.ts` / `src/doctor-cli.ts` | 只读诊断 journal/checkpoint/lock；仅 `--dry-run` |
| `docs/acceptance/2026-12-08-h2/transition-matrix.json` | 有限状态矩阵产物 |

## 验收映射

| ID | H2-01 证据 | 备注 |
|---|---|---|
| A16 | store 先 journal 后 checkpoint；终态不可改写；controller lock 精确 token（unit） | approval/owner close/finalize 实际编排属 H2-02 |
| A17 | journal 半行 `JOURNAL_TAIL_CORRUPT`、中段 hash `JOURNAL_CORRUPT`、checkpoint 不匹配拒绝、doctor 只读（unit） | 离线 repair 属 H5 |
| A18 | Playbook schema/重复 ID/未知 kind/缺字段拒绝；Registry 新增不影响 Engine（unit） | YAML 文件解析与用户定义属 H4 |
| A33 | 预算 reserve/admit 幂等、超限 blocked、显式增额（unit） | 真实派发预算接线属 H2-02 |

## 验证

```bash
node --test tests/unit/*.test.ts tests/contracts/*.test.ts   # 17/17
node scripts/gen-transition-matrix.mjs
# tsc（使用 pi-subagents 提供的 typescript 与 @types/node）
/Users/jackice/dev/src/github.com/jackice/pi-subagents/node_modules/.bin/tsc -p tsconfig.json --noEmit \
  --typeRoots /Users/jackice/dev/src/github.com/jackice/pi-subagents/node_modules/@types
```

## 边界

- H2-01 不接宿主：H2-02 才实现 Host adapter、命令、workflow tool、handoff barrier、Gate activity。
- 未实现 Gate quiescence lease、命令 Plan、真实 Inline Coding、review package。
- 未推送。

## H2-02（进行中）

| 能力 | 状态 | 证据 |
|---|---|---|
| Gate `ExecutionActivity` + quiescence lease | 完成 | `pi-approval-gate/src/execution-activity.ts`；pending/running/unknown 阻止 grant；lease 持久化、reload 保持、精确 token release、仅收尾 `recoverRelease` |
| Gate 两入口登记 | 完成 | tool_bash 在 handler 入口/启动前登记；user_bash 在 guard/审批前登记；无 guard 分支不再回退宿主，改由 Gate operations 执行 |
| Workflow Gate client | 完成 | `src/integrations/gate.ts` 公开事件协议 hello/query/tryAcquire/release/recoverRelease；缺 Gate/超时显式失败 |
| Host adapter | 完成（最小） | `src/integrations/host.ts`：`/workflow status/start/pause/resume/cancel/plan/off`、单 `workflow` tool、真实 session identity、plan/ready 只读 guard |
| Handoff barrier | 完成（最小） | tool 内只写 `REQUEST_HANDOFF`；`agent_settled` 消费一次并 `sendMessage(triggerTurn:true)`；重复 settled 不重复唤醒 |
| 命令 Plan 零主模型回合 | 完成（最小） | `/workflow plan` 创建 plan run，不发送主模型消息；只读 guard 阻断 bash/task |
| 命令 Plan 独立只读子派发 | 完成（端口） | `runCommandPlan` 通过 `PlanDelegationPort` 派发；Host `/workflow plan` 接线，测试零主模型唤醒 |
| PlanCoverageSpec | 完成 | `src/plan/coverage.ts`：确定性文件/目录清单、selector/exclude、漂移比较、必需问题/来源校验；不允许 symlink/越界 |
| Gate 审批在途/reload | 完成（单元/扩展） | 审批挂起时 activity busy；reload 后 lease/busy 保留；拒绝后清理 confirmed |
| Gate 两入口真实竞争/丢 ACK packed | 未完成 | 需真实 Pi packed 组合，H2 收尾 |
| A19/A20/A34 产品证据 | 未完成 | 同上 |

H2-02 单元/集成：workflow 31/31、gate 139/139，typecheck 均通过。

## H2-03 Inline Coding 垂直切片

| 能力 | 状态 | 证据 |
|---|---|---|
| Project Check 契约 | 完成 | `src/evidence/check.ts`：argv/cwd/timeout/退出码/phase/dispatchInputs/report/regression 严格校验；拒绝 shell -c/eval |
| 真实 Check adapter | 完成 | `src/evidence/check-runner.ts`：绝对可执行、shell:false、env 白名单、进程组、TERM→KILL、有界输出、cleanup 证据 |
| 多语言 fixture | 4/5 实测 | Node/Bun、Python、Rust、Java（javac+java）；Go 未安装 → NOT_RUN |
| RegressionBinding | 完成 | 冻结完整测试文件 bytes、logicalRegressionDigest、executionIdentityDigest；同名弱化断言→`TEST_INPUT_DRIFT` |
| 跨树身份 | 完成 | 同测试输入 logical 相同、实际 root execution identity 不同 |
| Scope/baseline | 完成 | Git baseline/status/diff digest；允许路径与越界检测 |
| Inline 编排 | 完成 | `runInlineCoding`：baseline→冻结 binding→真实 Red→原生修复→binding 复核→真实 Green→scope；弱化断言/越界/非断言 Red 均失败 |
| Host 真实模型 Inline 闭环 | 未完成 | H2-05 packed E2E |
| Standard/Complex 变体、SDD | 未完成 | H3 |

H2-03 单元/集成：workflow 41/41，typecheck 通过。

## H2-04 Review package / fresh reviewer（先行切片）

| 能力 | 状态 | 证据 |
|---|---|---|
| Review package | 完成 | `src/evidence/review-package.ts`：manifest 绑定 run/task/round/base/head/diff/files/status/brief/acceptance/checks；文件复制+sha256；scope 越界拒绝 |
| package 安全 | 完成 | symlink、特殊文件、二进制、>1MiB、证据目录在仓库内均拒绝；`verifyReviewPackage` 检测 digest/文件篡改 |
| ReviewReport schema | 完成 | 严格 additionalProperties、dimensions 两轴、文档允许 quality N/A、pass + high/critical 矛盾拒绝 |
| Fresh reviewer | 完成 | `src/execution/fresh-reviewer.ts`：新会话/非 reuse/cleanup confirmed/schema digest/执行前与执行后 package 复验 |
| 拒绝路径 | 完成 | reuse/self、stale package、schema mismatch、invalid JSON、cleanup unknown、execution fail、verdict 矛盾 |
| G0/G3/G4/G5 编排、修复循环、native approval fallback | 未完成 | H2-04 余项 |
| A12/A15/A21、HC10 packed 产品闭环 | 未完成 | 同上 |

H2-04 单元/集成：workflow 51/51，typecheck 通过。

## H2-04 G0–G5 门禁

| Gate | 条件 | 失败语义 |
|---|---|---|
| G0 | scope revision/digest、goal、coding clean base、Standard 短计划 | 缺失 blocked；dirty base/缺计划 fail |
| G1 | Complex：Spec 独立 review + 真实批准、digest 一致 | 缺失 blocked；reuse/schema/维度/digest 不符 fail |
| G2 | Complex：Plan review + 批准、tasks/checks/scope 完整 | 缺失 blocked；绑定/摘要不符 fail |
| G3 | 真实 Red 断言失败 + Green、RegressionBinding、cleanup、snapshot、handoff 许可 | 缺 snapshot/handoff blocked；断言/绑定/cleanup fail |
| G4 | fresh reviewer、非 reuse、schema/两轴维度、package digest、verdict pass | 缺失 blocked；stale/reuse/schema/维度/package 漂移/verdict fail |
| G5 | 全部 Task done、integration、Complex final review、最终 snapshot/report 同绑定、无 pending/unknown、binding 有效 | 未完成/缺证据 blocked；snapshot 错配/绑定失效 fail |

`evaluateGates` 对每个 gate 返回 `pass/fail/blocked/not_applicable` 与原因；所有缺失数据 fail closed，不用模型自报替代。

H2-04 门禁测试：workflow 57/57（含新增 6 项 gate 矩阵测试）。审批 UI 编排、失败修复循环、真实 packed 仍待做。

### Gates 接入 Host/Store（本轮）

- reducer 新增 `BLOCK` 事件：handoff 被门禁拒绝时进入 `blocked` 并记录原因，不推进 cursor。
- `GateResultsStore`：`<runDir>/gates.json` 原子写入，含 runRevision/时间/结果；损坏 fail closed。
- `requiredGatesForTransition`：按 Playbook 当前/下一 stage 映射 G1/G2/G3/G4/G5；无映射不臆造 gate。
- Host：`agent_settled` 消费 handoff 前评估；未通过 → BLOCK、持久 gate 结果、零模型唤醒；通过 → 消费并单次唤醒。
- 测试：gate 编排 3 项 + Host 门禁 2 项；总测试 62/62，typecheck 通过。

剩余：失败修复循环、审批 UI 编排、真实 packed A12/A15/A21。

### 失败修复循环（本轮）

- `RepairLoop`：初始 3 轮；两轮无进展 → `NO_PROGRESS`；轮次耗尽 → `ROUNDS_EXHAUSTED`。
- 显式用户扩展：1..3 轮、必须有新 hypothesis 与 evidenceRef、最多 3 次扩展；扩展重置无进展计数。
- snapshot 可恢复，resume 不重置已用轮次/进展。
- Host 接线：gate 失败记录 repair attempt 并持久 `<runDir>/repair.json`；`/workflow repair <rounds> <hypothesis> <evidence>` 扩展并 RESUME；gate 通过时记录 completed。
- 测试：repair loop 4 项 + Host 集成 1 项；总测试 67/67，typecheck 通过。

剩余：审批 UI 编排、真实 packed A12/A15/A21、HC10。

### 审批编排（本轮）

- `ApprovalStore`：durable request 绑定 run/session/generation/revision/targetDigest/displayedDigest/依赖摘要与完整正文；write-once。
- `decide` 校验窗口 revision/generation/target/displayedBytes；重复相同 decision 幂等，冲突终态拒绝。
- 无 UI 不批准：关闭待决窗口并 `APPROVAL_UI_REQUIRED`；close/feedback/reject 均不产生批准。
- 过期/关闭窗口不能转 approved；完整 bytes 传给 UI，UI 收到同一 displayedDigest。
- 测试：approval 3 项；总测试 70/70，typecheck 通过。

剩余：Host `/workflow approve` 接线、真实 packed A12/A15/A21、HC10。

### Host 审批接线（本轮）

- `workflow` tool `submit_artifact` 创建 durable pending approval（完整正文、sha256、revision/generation 绑定）。
- `/workflow approve` 选择最近待决窗口；原生 `ctx.ui.confirm` 展示全文并确认；无 UI fail closed。
- approve 后注入 gate context 的 `approvals`；reject/close/feedback 不产生批准。
- 重复 approve 幂等；stale window 不批准。
- 测试：Host 审批 2 项；总测试 72/72，typecheck 通过。

剩余：真实 packed A12/A15/A21、HC10；H2-05 packed E2E。

## H2-05 packed E2E（首轮）

- 候选：pi-workflow 打包 `bundle/index.js`，真实 Pi 1.8.0 加载；target 为真实 Git 仓库。
- 闭环：真实 Red（exit 1）→ 原生修复 → 真实 Green（exit 0）→ immutable review package → fresh reviewer fail → repair → fresh reviewer pass → G3/G4/G5 全 pass。
- 3 次独立运行全部 completed（约 250ms 每次）。
- 重启：同一工作树恢复 buggy 后重新启动 Pi，闭环仍 completed。
- 中断：80ms SIGTERM 后新树重跑 completed。
- RSS：单次 packed 运行峰值约 142MB；Token：命令路径不触发模型，记录 0。
- 证据：`e2e/result.json`、`e2e/manifest.json`（tarball sha256、候选 commit）。
- 限制：reviewer 为 faux delegation；真实模型/完整 packed Task 组合仍属 H5/H7。
