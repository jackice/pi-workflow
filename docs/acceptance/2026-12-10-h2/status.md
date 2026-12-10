# H2 启动状态（2026-12-10）

## 基线

H1 已推送：

- pi-subagents `1b1c769..8385e44`
- pi-workflow `a75648a..225d51b`

H2 现有实现复用 v2.4 资产；本轮先收口 H2-02 的 Gate 真实入口。

## 已完成（继承 v2.4，复跑确认）

| 任务 | 状态 | 说明 |
|---|---|---|
| H2-01 | 完成 | reducer/journal/store/controller lock/doctor；现有测试通过 |
| H2-02 Host/Plan/Gate client | 部分完成 | Host commands、单 workflow tool、Plan 只读委派、GateClient、PlanCoverageSpec 已有 |
| H2-03 Inline Coding | 完成（单元） | Node/Bun/Python/Rust/Java 实测；Go NOT_RUN；packed 真实模型待 H2-05 |
| H2-04 Review/审批/修复 | 完成（单元） | review package、fresh reviewer、G0–G5、repair loop、approval；packed A12/A15/A21 待做 |
| H2-05 packed E2E | 首轮完成 | faux 闭环 3 次、重启/中断、RSS；真实模型留 H7 |
| H2-06 | 完成（H2 子集） | Registry v2、Chat/Catalog、auto activation、use/pin/off、`workflow.select`、same-batch 屏障、scope 链、自动 Bug Fix 执行端口已落地；packed V01/V03/V09 通过，V10–V13 部分 |

## 本轮 H2-02 Gate 进展

`probes/h2-gate-lease-probe.mjs` 使用 **npm packed pi-approval-gate 0.2.2**（tarball SHA-256 记录在 result）加载真实 Gate，验证：

| 检查 | 结果 |
|---|---|
| Gate hello/tryAcquire 真实 grant | PASS |
| 持 lease 时 user_bash 阻断（实际 RPC bash） | PASS |
| 持 lease 时 tool_bash 阻断（真实模型 faux bash tool） | PASS |
| release 回执可见 | PASS |
| 释放后 user_bash 恢复执行 | PASS |
| 释放后 tool_bash 恢复执行 | PASS |

证据：`gate-lease/result.json`、`gate-lease/events.jsonl`、`gate-lease/stdout.txt`。

## 本轮 packed 命令 Plan

`probes/h2-packed-plan-probe.mjs` 使用真实打包的 pi-workflow、pi-subagents、pi-approval-gate 0.2.2，执行 `/workflow plan`：

| 检查 | 结果 |
|---|---|
| 命令接受 | PASS |
| plan 结果 completed 且 snapshotDigest 有效 | PASS |
| Gate lease 收尾为 released | PASS |
| 只读 oracle child succeeded/cleanup confirmed | PASS |
| 主模型零回合（无 agent_settled/tool_execution_start） | PASS |

结果持久化到 runDir `plan-result.json`，证据：`packed-plan/result.json`。

## 本轮 Gate reload

`probes/h2-gate-lease-probe.mjs` 的 `reload` 场景：持 lease 时真实 `ctx.reload()`，重新加载 packed Gate 与持权方：

| 检查 | 结果 |
|---|---|
| reload 命令接受、session_shutdown reason=reload | PASS |
| reload 后 Gate query 仍 busy 且 lease active | PASS |

证据：`gate-reload/result.json`。

## Workflow 持权方丢失

`probes/h2-holder-restart-probe.mjs`：命令 Plan 持有 Gate lease 时杀死 Workflow holder，再启动只读 Gate 查询进程。

| 检查 | 结果 |
|---|---|
| 丢失前 lease active | PASS |
| holder 被 SIGKILL | PASS |
| 丢失后 Gate lease 仍 active/busy | PASS |
| 无伪 plan completion | PASS |

说明：Pi 的命令 reload 会等待活动 command 结束，无法在命令 Plan 运行中通过 `ctx.reload()` 中断持权方；因此本场景用进程丢失模拟“持权方 reload 丢 token”。证据：`holder-loss/result.json`。

## 丢 grant ACK 与仅收尾 recovery

- `packed-plan` 在 `tryAcquire` 超时/丢回包时查询同 owner/request 的 active lease，返回无 token 的 recovered grant。
- `runCommandPlan` 对无 token 租约只在 `status=completed`（子任务 succeeded + cleanup confirmed + 无 drift/覆盖失败）时调用 `recoverRelease`；否则返回 `LEASE_RECOVERY_UNPROVEN` 并保留 lease。
- packed Gate `recover` 场景：查询看到 active lease → `recoverRelease` → released → query busy=false。
- 不安全 cleanup 拒绝路径由 `execution-activity.test.ts` 覆盖。

证据：`gate-recover/result.json`；单元 `plan-runner`/`packed-plan` 新增测试。

## A19/A20/A34 产品证据

| ID | 状态 | 证据 |
|---|---|---|
| A19 | 通过 | packed Plan 后 reload 恢复同 run；fork 不接管旧 run；双进程 controller 互斥；compaction 不改变 cursor；证据 `packed-plan-reopen/`、`a19-fork/`、`a19-two-process/`、`a19-compact/` |
| A20 | 通过（H2 子项） | packed Plan 非 Git/无 session/无 UI/零主回合；无 Gate blocked；child 漂移 partial；plan guard 阻断 bash；普通输入不推进；refine/cancel 真实命令；resume 单元通过 |
| A34 | 部分通过 | `a34/result.json`：20 轮 payload、compaction、阶段切换、reload、文档注入；缺资源项仍受限 |

A19 的 fork/双进程/compaction 已通过；A20 的 packed drift 已通过。

## A20 命令 Plan 控制

| 场景 | 结果 |
|---|---|
| Plan guard 阻断 bash | PASS |
| 普通主模型输入不推进 run | PASS |
| `/workflow refine` 真实重跑 | PASS |
| `/workflow resume` 非完成 Plan 重跑 | PASS（Host 单元） |
| `/workflow cancel` | PASS |

证据：`a20-plan-commands/result.json`。

## H2-04 packed A12/A15/A21

| ID | 结果 | 证据 |
|---|---|---|
| A12 | 通过（packed） | 全字节 UI、四项依赖审批、Spec 变更撤销 Plan、重复审批无新 effect、reload 保留、UI 拒绝不批准；证据 `a12-full/`、`a12-approval/` |
| A15 | 通过（packed） | 真实 packed E2E：fresh reviewer fail → repair → fresh pass；G3/G4/G5 pass；stale/schema/reuse 等负测由 unit 覆盖 | `packed-e2e/result.json` |
| A21 | 通过（packed） | Simple 行为修复：真实 Red/Green、双维 reviewer、完成闭环；3 次 + 重启/中断后完成 | `packed-e2e/result.json` |

## 下一步

1. A12 的 feedback/annotate UI 与过期窗口 packed 化仍由 unit 覆盖（RPC confirm 无 feedback 通道）。
2. A34 待 H2-06。
3. 之后进入 H2-06。


H2-06 收口见 `h2-06-exit.md`。
