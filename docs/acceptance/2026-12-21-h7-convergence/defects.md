# H7 收敛缺陷台账（去重）

状态说明：open / resolved / accepted-deferred。P0/P1 必须由独立 Reviewer 复核后关闭；本表仅登记，不替代独立复核。

| ID | 严重度 | 缺陷（合并重复发现） | 违反合同 / 验收 | 关闭条件 | 状态 |
|---|---|---|---|---|---|
| C-01 | P0 | 生产 `index.ts` evidence reader 返回空 checks/HANDOFF_PORT_UNAVAILABLE，无真实 snapshot/report/review/handoff；coding Gate G3/G5 不可达 | §11.11 步骤3；C08；A11–A17/A21/A22/V17 | index 构造真实持久化 evidence；host 从持久检查/审查/快照/回执构造 GateContext；packed 双路径通过 | resolved（待独立复核） |
| C-02 | P0 | `sdd_run` 直接调用 `runSddFromConfig` 并自行 finalize，绕过 reducer/Gate/审批；`sdd_prepare` 使用外置 config 形成第二流程来源 | §11.11 步骤2/3；C08/C09；V12/V17 | 删除产品直接执行分支；如需保留 action 仅提交同 reducer 阶段请求；task loop 由 stage/cursor 驱动 | resolved（待独立复核） |
| C-03 | P0 | Coding 无正常完成路径：`onAgentSettled` 排除 `run.mode === 'coding'` 的 complete；无 G5→finalizing→retain/owner close→completed | §11.11；V24；A11/A12/A34 | 同一状态机 G5 后进入 finalizing，取得真实 retain/owner close 回执再 completed | resolved（待独立复核） |
| C-04 | P0 | 生产入口 `entry` 用 goal 哈希伪造 complex plan/scope/spec/plan digest；non-complex 跳过入口校验；complex 非 feature 被 entry 拒绝 | C09/§5.2/§8.1；A24/V07 | entry 使用真实 scope/短计划/Spec/Plan 审批摘要；所有必填入口都校验；复杂变体正确支持 | resolved（待独立复核） |
| C-05 | P0 | §9.2 Red 无报告退路（缺 report 仅凭 exitCode+stderr）仍存在，真实 SDD 夹具依赖它 | §9.2；A12/A23/V17 | Red 必须有可验证报告或合法替代验证；删除无报告放行 | resolved（待独立复核） |
| C-06 | P0 | Review freshness/attempt identity 自报：sdd-host 硬编码 fresh、review-port 自造 attemptId、host 包装为 fresh/schemaValid | C07；A10/A15/V17/A36 | 只消费可信 Facade exact receipt / 真实 attempt；缺失 blocked | resolved（待独立复核） |
| C-07 | P0 | `sdd_run`/Simple/Standard `task` 绕过 Gate、阶段、审批；scope 授权与 Coding 写屏障不完整 | C09；HC01/HC04/V12/V13/V18 | 所有写工具经 Gate 判断；coding 写只允许受管 Task；scope 批准前不可写 | resolved（待独立复核） |
| C-08 | P1 | Runtime openOwner/openWorkspace 先于 durable start/intent（先外部 effect 后持久） | C05；§11.11；A03/A06–A09/A16 | 先写 durable intent/run，再 effect；失败查询/对账 | resolved（待独立复核） |
| C-09 | P1 | Complex G2 仅检查 tasks/checks 数量，未绑定批准 Plan/Review/Manifest；替换批准后 manifest 可绕过 | §11.11 负测；HC04/A22 | G2 校验 tasks/checks/manifest 摘要与批准 digest 一致；替换必须阻断 | resolved（待独立复核） |
| C-10 | P1 | `releaseConfirmed` 缺失/对账语义、pending 镜像、旧证据可被复用 | §9.2/§12.8；HC04/A23 | 缺失 fail closed；对账后只能新执行重新验收；无未对账污染 | resolved（待独立复核） |
| C-11 | P1 | Validator 对 direct evidence `workflowLoaded:false`、非对象 sourcePositive、旧分母绑定过松 | §12.5/§12.8；A32/V24 | 严格 schema/候选绑定；拒绝 false；分母逐项绑定 | resolved（待独立复核） |
| C-12 | P1 | 探针直接 import 仓库 src / 依赖工作树；证据污染与模型波动导致反复全量重跑 | §12.8；V24 | packed 探针只加载冻结 tarball，独立 agentDir/项目；来源/hash 记录 | resolved（待独立复核） |
| C-13 | P1 | 真实模型 Feature/Bug/Complex 夹具仍跑 standard；Complex 仅验证入口未跑完整两 Task | §11.11 步骤4；A22/A24/V24 | 收敛 Exit 用 faux+真实本地工具跑完整 Simple/Standard 与 Complex 两 Task；冻结候选后再真实模型 | resolved（待独立复核） |
| C-14 | P1 | HC01/04/07 缺待审批 in-flight、cleanup unknown、丢结束事件、未登记外部写者、旧 token 场景 | HC01/HC04/HC07 | 从同一产品入口补负测并绑定证据 | resolved（待独立复核） |
| C-15 | P1 | Writing 完整路径/非 Git evidence 与回归测试依赖真实端口；写入前 scope/plan 规则待统一 | §9.2/§5；H2/H5 | 写路径统一 Gate；非 Git 只读/文本路径不伪造 Git | resolved（待独立复核） |
| C-16 | P2 | `sdd-host` 持久化证据缺 definition 导致 gatePhase 误判、`assertionFailure` 丢失 | §9.2；H3 | 证据统一含 definition/report/regression 字段 | open |
| C-17 | P2 | HC09 仅测 Pi 1.9.1；HC02 旧 attemptId 拒绝缺失；dual-pass 等证据仍 workflowLoaded:false；A23 负向场景不足 | HC02/HC09/A23/A32 | 按固定清单补负测或经批准 deferred | open |

## 范围边界与外部证据绑定

- C-04：本轮关闭条件为 entry 使用真实 scope/短计划/Spec/Plan 审批摘要、所有必填入口校验、复杂变体支持；`reproduction`/`alternative`/`equivalence`/`performance` entry evidence 通过 ApprovalStore 审批与内容摘要绑定，performance 强制 actual 与 target 校验。§9.2.2 的真实 `EquivalenceBinding`/`BenchmarkBinding` 与行为基线/基准采样由 H4-01/A24/H7-02 承接，不在本轮收敛 Exit 范围。
- C-14 外部 Gate 证据：`pi-approval-gate` commit `bb4af819f42e4bc11cdc6d7687595b90a377e900`（`@jackice/pi-approval-gate@0.2.3`）运行 `npm test`，10 test files / 140 tests / 140 passed / 0 failed；覆盖 HC01 双 bash 入口 lease busy、approval-in-flight cross reload、pending/running/unknown cleanup busy、reload lease 与 corrupt state。绑定文件见 `docs/acceptance/2026-12-21-h7-convergence/gate-activity-evidence.json`（含 index.ts、execution-activity.ts、两份测试与 test output 的 SHA-256）。
