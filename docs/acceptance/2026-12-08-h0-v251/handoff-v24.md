# H0-07 v2.4 实施交接与 v2.5 影响矩阵（只读）

状态：**部分完成。** 本轮完成源码/证据/安装/运行时盘点与静态影响分析；独立架构审查 round 1 已完成（P0=0、P1=2、P2=3），5 项 findings 已修正。宿主输入 provenance、角色 digest、默认 Chat 注入、同批 select+write 等真实探针未运行（需 H0-03/05），因此 H0-07 仍不能标 PASS。

## 1. 固定身份

| 项 | 值 |
|---|---|
| pi-workflow | `a75648a0cde58322d4b4af40154cf4d2d5143e3e`，0.2.0，干净 |
| pi-subagents | `0612282a7f5bca919af2f96ac4ba226ef1490f87`，0.2.2，干净 |
| 计划 | v2.5.1 + 勘误 1，SHA-256 `c2a1811a…` |
| 生产配置 | dotfiles 工作树，21 项未提交；settings 哈希与 H7 快照一致 |

## 2. H0–H7 实际状态

| 阶段 | 实际状态 | 证据 | v2.5 影响 |
|---|---|---|---|
| H0 | v2.4 H0 有清单；本轮建立新基线 | `docs/acceptance/2026-12-07-h0`、本轮 `manifest.json` | 需 H0-03/04/05/06 探针后才能 Exit |
| H1 | 通过（候选 `abf8777`，基线 `d992029`）；当前 subagents 已到 `0612282` | `docs/acceptance/2026-12-08-h1` | C03/C04/C06 受影响，A01–A05/A10 必须对 0.2.2 重跑 |
| H2 | H2-01 完整；H2-02/03/04 有切片；H2-05 faux packed 首轮完成；H2-06 未开始 | `2026-12-08-h2` | 产品入口/自动激活/Guard 仍开放；C07/C08/C09 未关闭 |
| H3 | H3-01 基础、H3-03 状态机、H3-04 Red 重建/交付报告有切片；H3-02 完整接线与 Managed Check/H3-04 收尾未完成 | `2026-12-08-h3` | 复用 managed.ts/serial-sdd；H3-01/02/03/04 仍有开放项 |
| H4 | H4-01 七家族 21 变体；H4-02 部分；H4-03 Host+pi-annotate v2 完成；H4-04 部分；H4-05 未开始 | `2026-12-08-h4` | v2.5 需八定义（新增 chat）、单 ID 多 variant、YAML v2；复用审批桥/能力测试 |
| H5 | H5-01/02/03/04 切片；H5-05 未开始 | `2026-12-08-h5` | projection v2、真实 TUI、配对性能仍未验收 |
| H6 | H6-01 盘点、H6-02 旧 SDD 只读化、H6-03 生产切换+回滚演练；架构评审结论 not converged；H6-04/05 未开始 | `2026-12-08-h6` | C12 仍需清理；生产配置/运行时仍脏 |
| H7 | 记录 PASS（候选 3、生产 4），但候选/生产 bundle 不一致 | `2026-12-08-h7` | **不能复用为 v2.5 候选证据**；必须重跑候选与生产 |

### 2.1 阶段证据身份

| 阶段 | 证据文件 | SHA-256 | 证据提交 | 测试/运行入口 |
|---|---|---|---|---|
| H0 | `2026-12-07-h0/contract-matrix.md` | `2d6430f3354b7e8cea8735837205aa08cc375208a5942cf91bf4f83c6e76b202` | `fa237b8` | `node scripts/h0-{env,probe,sdk,check,regression,ui,evidence}.mjs` |
| H1 | `2026-12-08-h1/contract-matrix.md` | `a7b82c2873c3827f3e29e21aa7afc999d40982644098f9c425f38acb1cb4e6ea` | `30efe4a` | `node scripts/h1-acceptance.mjs` |
| H2 | `2026-12-08-h2/contract-matrix.md` | `7717afc150e7f6df435c283e055ce42ac05ce6066c6defddb94079da454409a6` | `7907abf` | `npm test`；17/17→72/72 分片 |
| H3 | `2026-12-08-h3/contract-matrix.md` | `fbfbc95f5e58e413cadbe4d01baeb2db75a1fd941b2c08279d4892b15dac6a03` | `a0a8ea9` | `npm test`；subagents managed workspace 4/4 |
| H4 | `2026-12-08-h4/contract-matrix.md` | `4b6405c3268ae58bf1e850bb45aed8ba331208fd1dfbb77c464940acb56bbc98` | `40462fa` | `npm test`；113/113 |
| H5 | `2026-12-08-h5/contract-matrix.md` | `75b08c03d7ee0b4fb9d4ef9267825d6f3f9a4e54a38214bd88c644a8037cfcf3` | `a70da35` | `npm test`；`npm run bench` |
| H6 | `2026-12-08-h6/contract-matrix.md` | `99e5f35ddc10ade54ca5c5d931adb1b91c88627fecf5b48fde51da74a127f091` | `ba27073` | `npm test`；`npm run h6:switch` |
| H7 | `2026-12-08-h7/contract-matrix.md` | `dd2cc1ce42a3237c303cb1ffec5d5771414dcadd564cf5d9bad369ada89fa0d6` | `fd5f502` | `npm test`；`node scripts/verify-release.mjs --require-mandatory` |

说明：以上是**证据文档**的提交/SHA，不是被测代码提交；当前代码 HEAD 为 pi-workflow `a75648a`、pi-subagents `0612282`。H1 证据的候选/基线是子代理 `abf8777`（0.1.2）/`d992029`，不覆盖当前 0.2.2。H7 报告哈希：preflight `0ce1ffdc…`、candidate `12f37f49…`、production `af107681…`。

### 2.2 任务级状态

| 阶段 | 任务级状态 | 证据/入口 |
|---|---|---|
| H0 | H0-01 PASS(历史)/本轮新基线；H0-02 PASS；H0-03 PARTIAL(剩余 select/tree)；H0-04 PASS；H0-05 PARTIAL(UI 漂移)；H0-06 PASS；H0-07 PARTIAL | `2026-12-08-h0-v251/probes/`；h0 脚本 |
| H1 | H1-01..04 PASS(0.1.2)；H1-05 PASS；H1-06 NOT_STARTED | `2026-12-08-h1/`；`h1:acceptance` |
| H2 | H2-01 PASS；H2-02 PARTIAL；H2-03 PARTIAL(Go 已 PASS)；H2-04 PARTIAL；H2-05 PARTIAL(faux)；H2-06 NOT_STARTED | `2026-12-08-h2/`；`npm test` |
| H3 | H3-01 PARTIAL；H3-02 PARTIAL；H3-03 PARTIAL；H3-04 PARTIAL | `2026-12-08-h3/`；`npm test` |
| H4 | H4-01 PASS(7 family)；H4-02 PARTIAL；H4-03 PARTIAL(渲染 TUI 未验)；H4-04 PARTIAL；H4-05 NOT_STARTED | `2026-12-08-h4/`；`npm test` |
| H5 | H5-01 PARTIAL；H5-02 PARTIAL；H5-03 PARTIAL；H5-04 PARTIAL；H5-05 NOT_STARTED | `2026-12-08-h5/`；`npm test`/`bench` |
| H6 | H6-01 PARTIAL；H6-02 PARTIAL；H6-03 PARTIAL(not converged)；H6-04 NOT_STARTED；H6-05 NOT_STARTED | `2026-12-08-h6/`；`npm test` |
| H7 | H7-01 PASS；H7-02 PASS(候选 0.2.0)；H7-03 PASS；H7-04 PASS(生产 0.2.2，但候选/生产不一致) | `2026-12-08-h7/`；`verify-release` |

## 3. H7 证据断链（新增 P1）

| 项 | 候选 | 生产 |
|---|---|---|
| pi-subagents 版本 | 0.2.0（`67729cd`） | 0.2.2（`0612282`） |
| bundle SHA-256 | `0dcde62e423b5abfbf7f8bf497d0d5939d409cdbbc2a42226ce9958a2c9b0069` | `28d9075bbcb63fb422e3555bf093f3f6a18a6cdf53f5d364e13f50ea34c99ca7` |

候选身份以 `expected-evidence.environment.subagentsHead=67729cd` 为准。`/private/tmp/h7-subagents-candidate` 是停留在 `07d452f`、package 0.1.2 的残留构建树，不是候选身份。

- `expected-evidence.json` 与 `probes/packed-sdd/result.json` 绑定 `0dcde62e…`；`probes/production-switch/result.json` 与实际安装为 `28d9075b…`。
- 同一 H7 的 `contract-matrix.md` 写 `0dcde62e…`，与 production-switch 冲突。
- 因此 A30 “候选/生产一致”未满足；H7-04 的生产证据不能用于 v2.5 的 A30/A32，也不能作为“已交接通过”。
- H7-03 独立评审写明 “heads/bundles bound” 且无 P0/P1，但未比较候选 `0dcde62e…` 与生产 `28d9075b…`；本次交接将该差异列为新增 P1。

## 4. 已实现模块与复用边界

| 能力 | 实际实现 | v2.5 复用方式 |
|---|---|---|
| Reducer/Journal/控制锁/doctor | `pi-workflow/src/core/reducer.ts`、`src/storage/*`、`src/doctor*` | 直接复用；替换产品字段为 v2 |
| Playbook schema/Registry | `src/playbooks/{schema,yaml,builtin,registry}.ts` | 保留加载思想；重写为单 ID v2 YAML，删除 21 TS variant/family |
| Host adapter/Guard | `src/integrations/host.ts` | 重写入口/自动激活/use/pin/Plan；保留 session identity、命令、审批接线 |
| Gate client | `src/integrations/gate.ts` | 复用事件协议；生产 Gate 需新版本携带 activity/lease |
| Check/Regression/Review | `src/evidence/{check,check-runner,regression,review-package,review-schema}.ts`、`src/execution/fresh-reviewer.ts` | 直接复用；补 G0–G5 编排与真实 packed 接线 |
| Inline/SDD | `src/execution/inline-coding.ts`、`serial-sdd.ts`、`red-rebuild.ts` | 复用；接入统一 Facade/workspace claim |
| Workspace | `pi-subagents/src/worktree/managed.ts`、`runtime-v2/workspaces` | 复用；补 recoverRelease/Managed Check 反序释放 |
| Facade v2 | `src/api/{protocol-v2,facade-v2}.ts`、`src/delegation/*` | 保留 envelope/owner store；补 delegate/getByOperation 与实际 admission 接线 |
| Annotate v2 | `pi-annotate/workflow-review.ts`（生产已装，字节匹配本地提交） | 直接复用；补 rendered TUI 验收 |
| Todo projection | `src/integrations/todo-projection.ts`、`ui-model.ts` | 复用只读投影；补宿主订阅 |

### 4.1 v2.4 消费者清单

| 消费者 | 实际状态 |
|---|---|
| 用户 Workflow YAML | 无用户 YAML；仅有 21 个 builtin TS variant（7 family），无 chat |
| Session selection/pin/Plan 偏好 | 未发现持久化实现；无 pin/use 状态文件，只有 run journal |
| Workflow journal | `agentDir/workflows/v2/runs`，7 个 ready run |
| Projection | 未发现 `jackice:workflow:projection` 生产者/消费者；仅内部 `TodoProjectionConsumer` 与 UI model |
| 旧 SDD 状态 | `.pi/sdd` 在 H6-02 归档/恢复演练；旧命令默认禁用、status 只读 |

## 5. C01–C12 映射

| ID | 当前源码 | 现有测试/fixture | v2.5 任务 | 状态 |
|---|---|---|---|---|
| C01 | `host.ts` autoPlaybook/family 选择 | `tests/unit/host.test.ts` | H2-06 | 开放 |
| C02 | `playbooks/{builtin,schema,yaml}.ts` | `playbooks.test.ts`、`playbook-yaml.test.ts` | H2-01/06、H4-05 | 开放（21 TS variants） |
| C03 | `facade-v2.ts` hello/dispatch；`protocol-v2.ts` | `protocol-v2.test.ts`、`integration/facade.test.ts` | H1-02/03/06 | 开放（无 delegate） |
| C04 | `facade-v2.ts` seen/pending/epoch；workspace mutation | `integration/facade.test.ts`、`owner-store.test.ts` | H1-03 | 开放 |
| C05 | `runtime-ports.ts`、host workspace open | `runtime-ports.test.ts`、`managed-workspace.test.ts` | H1-03、H2-02、H3-01 | 开放 |
| C06 | `subagent-tool.ts` runBatch/workspaceRef；`tool-schema.ts` | `release-default-tool.test.ts`、`worktree-write.test.ts` | H1-02、H3-01、H6-02 | 开放（nodeId/deliveryId 仍在） |
| C07 | `host.ts` review_artifact；`sdd-host.ts` | `review-schema.test.ts`、`host-sdd.test.ts` | H2-04、H3-03、H4-05 | 开放（模型默认可 pass） |
| C08 | host settled 占位 evidence；sdd_run 独立路径 | `gates.test.ts`、`gate-orchestration.test.ts` | H2-02/03/04、H3-03 | 开放 |
| C09 | `host.ts` tool_call guard；session_shutdown | `host.test.ts`、`serial-sdd.test.ts` | H2-02/06 | 开放（无 run/非 plan 放行） |
| C10 | `packed-plan.ts`、host plan；specPath 环境变量 | `packed-plan.test.ts` | H2-02、H4-02 | 开放 |
| C11 | `builtin-agents.ts` 三角色；SddHostConfig prompts | `builtin-agents.test.ts` | H1-06、H4-05 | 开放（缺 implementer） |
| C12 | subagents `/subagents sdd` 只读；workflow 注册 `h2-e2e` | `migration.test.ts`、`release-default-tool.test.ts` | H6-02 | 开放（生产命令仍注册） |

关键 fixture 身份（完整路径/包身份见 `manifest.json.cItems`）：

| C | 关键 fixture | SHA-256 |
|---|---|---|
| C01 | `pi-workflow/tests/unit/host.test.ts` | `4a92557696097fad825e7186aa4a2f6172a6aa146c36f367b54cdaf15fb10648` |
| C02 | `pi-workflow/tests/unit/playbook-yaml.test.ts` | `aee61a9510611eeaeeefb9ef19aaeb583177260e1bbb133314902cb75af20180` |
| C03 | `pi-subagents/tests/unit/protocol-v2.test.ts` | `a55b452bacc4eb50757d5d1a51f99cc38d492c9a0244160df0a7e838f220a4dd` |
| C04 | `pi-subagents/tests/unit/owner-store.test.ts` | `bdbe18455a322f61fb47c2ea125f3784a32f28fee243fd6bcfb4d76322317939` |
| C05 | `pi-subagents/tests/unit/managed-workspace.test.ts` | `62d931bcff59fc945b6c4558271d6f20dda5c1abdd17d997019b3e7511986dfd` |
| C06 | `pi-subagents/tests/integration/worktree-write.test.ts` | `5023aba88f0495c493ac82cc7a829142b02ca2c8afc5240b3c76d754beda61a7` |
| C07 | `pi-workflow/tests/unit/host-sdd.test.ts` | `c695306159e4daaf29194c8461e37e7d8454335163d270e2b7b1a68001fe7706` |
| C08 | `pi-workflow/tests/unit/gate-orchestration.test.ts` | `74ff4e7f13c29f910078b790d5cba3706303332925587cc75f22259ebaf37a86` |
| C09 | `pi-workflow/tests/unit/serial-sdd.test.ts` | `296837afa8e590174ae5f33da7de6c83718705162d3bf067657b4716d53fe468` |
| C10 | `pi-workflow/tests/unit/packed-plan.test.ts` | `a4d78c1d2a2a14bf911b7134b6770b796ec1c410cc24b2fda65b842114fefbc9` |
| C11 | `pi-subagents/tests/unit/builtin-agents.test.ts` | `6ac7b59ef0ac3bbdc9b5dd3465b5c610c0ddea87800ffafa7722e59f94acd9f8` |
| C12 | `pi-workflow/tests/unit/migration.test.ts` | `ebd443c137df418afd31c48ff13aad2256f110031837ca6b2f46a99222b51b46` |

## 6. v2.5 增量影响

| 变更 | 可复用 | 必须重做/重验 |
|---|---|---|
| 单 Workflow=Playbook，八内置含 chat | Playbook Registry、YAML parser 思路 | v2 schema、8 YAML、Direct/Managed、单 ID variants、覆盖规则 |
| Auto/use/pin/Plan 产品入口 | 命令/审批/session identity 接线 | 自动激活、RequestOrigin、selection nonce、同批写屏障、Plan 双路径 |
| Direct 默认 Chat | 无（当前无 chat 定义） | 首轮注入、defaultDirectId、degraded 只读 |
| Stage executor/skill 直接引用 | Agent loader、Skill resolver | stage Skill 冻结、digest 绑定、Main/child 一致 |
| Facade delegate/receipt/attempt | envelope、owner store、service、workspace | hello 能力、delegate/getByOperation、owner fence、cache 身份 |
| Workspace claim/Check 双保护 | managed workspace、claim、check adapter | Gate lease→claim 获取/反序释放、recoverRelease |
| 报告型 G5/命令 Plan | PlanCoverageSpec、plan runner | 报告覆盖泛化（H4-02 前）、零主模型回合产品验证 |
| 旧执行链清理 | H6 只读化/禁用 | 删 h2-e2e 生产命令、nodeId/deliveryId、旧 SDD 可执行路径 |

## 7. V01/V03/V07/V12/V14/V18 可行性（静态）

| V | 现有基础 | 缺口 | 状态 |
|---|---|---|---|
| V01/V03 | Direct 只读 guard；无 chat 定义 | 首轮 prompt 注入、defaultDirectId、payload 证据 | NOT_RUN |
| V07 | v1 schema/风险/入口门禁 | v2 Core 不变量、Direct 写拒绝、document 伪装代码拒绝 | NOT_RUN |
| V12 | plan/ready/waiting_approval 只读 guard | idle/Direct 全工具 guard、same-batch select+write、Tool provider 来源 | NOT_RUN |
| V14 | Agent loader/modelProfiles；3 只读 + 5 自定义 | implementer、agentDigest/listAgents 单 ID、stage Skill 绑定 | NOT_RUN |
| V18 | command/input 事件接线（最小） | RequestOrigin、queued/extension provenance、nonce 消费 | NOT_RUN |

### 7.1 独立审查 round 1

- Reviewer：`H0HandoffReview`（只读，未启动 Pi/构建/测试）。
- 结论：P0=0；P1=2（H7 候选 commit 身份、逐任务证据身份）；P2=3（工作树漂移、工具注册来源、C fixture 身份）。
- 处理：全部修正。H7 候选改为 `67729cd`；新增阶段证据表、C fixture 哈希、工具来源、消费者清单；脏状态按 14 项重新冻结并标注漂移。
- 证据：`review/findings.json`、`review/resolution.md`。
- 局限：该审查只覆盖交接文档，不替代 H0-03/05 宿主探针，不构成 H0-07 PASS。

### 7.2 H0-03/05 隔离探针结果

证据：`probes/report.md`、`probes/summary.json`、各场景 `events.jsonl`/`result.json`。

- 宿主 18 场景：**18/18 PASS**（修复后重跑；pre-fix 3 项失败证据在 `probes/pre-fix-gate/`）。guard、并行 sibling、settle、自动唤醒、input block、命令 waitForIdle、命令 Plan 零主模型回合、session new/clone/reload、双 Bash 租约拦截均通过。
- 3 个 FAIL 同源：本地 Gate `a82152d` 在空 settings 下加载失败，报 `Extension runtime not initialized`；定位 `pi-approval-gate/index.ts:69-72` 的加载期 `approvalGateSettings(pi)`。已改为 `session_start`/首次入口惰性解析，新增空 settings 回归测试；Gate 全量 140/140、tsc 通过，修复后 Gate 探针 5/5 PASS（`probes/gate-fixed/`）。
- 生产 Gate 0.2.2 无 activity：allow/deny/fallthrough 3 PASS；两个租约场景按预期 FAIL（命令实际执行），F04 仍未关闭。
- H0-05：pi-ui 0.10.3 的 43 exports 与 16 个必需 primitive 全可用；tool-ui 内嵌 0.11.1 的分裂被实际探针确认。Node/Bun/Python/Rust/Java/Go 六套检查全部真实 Red/Green，进程组清理确认；RegressionBinding、Git 空格/换行/Unicode/rename、symlink 拒绝、journal fsync 均 PASS。
- 仍未跑：真实 `workflow.select`+同批写、session tree/reopen、live TUI、默认 Chat 注入、真实模型 payload。

## 8. 明确未完成

- H0-03：18 场景已跑，18/18 PASS；Gate 空 settings 加载 P0 已修复（`probes/gate-fixed/` 5/5）；同批 `workflow.select`+write、session tree/reopen 未跑。
- H0-05：六语言检查、RegressionBinding、Git 路径、symlink 拒绝、journal fsync、UI inventory 均 PASS；live TUI/真实状态投影、默认 Chat 注入未跑；pi-ui 0.10.3/0.11.1 分裂需在 H5 前解。
- H0-07：真实 input provenance、角色 digest 前后台一致、默认 Chat 注入、同批 select+write 均未运行。
- H0-01 非原子快照：pi-subagents 工作树在交接期间从 0 漂移到 14 项；H0 Exit 前必须复扫。
- 生产迁移未开始，且当前被 `DOTFILES_DIRTY` + 非终态 runtime state 阻断。

## 9. 进入 H1 的条件

1. H0-03 证据已产出；Gate 空 settings P0 已修复（140/140、5/5）；H2-02 复用并发布新 Gate；同批 select+write/tree 在 H2-06/H5 前关闭。
2. H0-05 的 check/Git 已 PASS；UI resolution 与 live TUI 在 H5 前关闭。
3. H0-06 冻结 expected-evidence 分母；H0-07 已完成 round 1 审查，Exit 前复扫并关闭探针。
4. 先按 H1-02/03 修 C03/C04/C06；H1-06 补 implementer 与 agent digest。
5. 不改生产配置；候选使用隔离 agentDir；H7 哈希断链在候选验证中重新绑定。

## 10. 交接结论

v2.4 是已实现、已生产安装的系统，不是空仓库；reducer、evidence、review、workspace、check、annotate v2 均有可复用实现。v2.5 的主要工作是**入口/声明式定义/绑定/协议能力**的增量演进与 C01–C12 纠偏，而不是重写 Runtime。当前交接的可复用证据需按上表重跑受影响项；H7 的候选/生产 bundle 不一致必须作为新的候选验证输入，不得沿用旧 PASS。
