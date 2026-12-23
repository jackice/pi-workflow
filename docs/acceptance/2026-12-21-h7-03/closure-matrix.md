# H7-03 缺陷关闭矩阵（候选 b531c85d4b0d1ed1cf4c7be199e69048fbbb2718）

> 本表记录逐项修复、证据、违反合同/验收 ID 与独立复审结果；P0/P1/P2 仅由独立 Reviewer 确认后标 resolved。

## C-01..C-17 与当前复审 P0/P1

| ID | 严重度 | 违反合同/验收 | 修复/复现证据 | 独立复审结果/状态 |
|---|---|---|---|---|
| C-01 | P0 | §11.11；C08；A11–A17/A21/A22/V17 | 生产入口真实 evidence reader + packed 双路径；H7-02 d2-*、hc-*、refreshed 证据 | 前轮复核；待本轮确认 |
| C-02 | P0 | §11.11；C08/C09；V12/V17 | 移除 sdd_run 直接执行；task-loop reducer 驱动 | 前轮复核；待本轮确认 |
| C-03 | P0 | §11.11；V24；A11/A12/A34 | G5→finalizing→retain/owner close→completed；d2-* 收尾证据 | 前轮复核；待本轮确认 |
| C-04 | P0 | C09/§5.2/§8.1；A24/V07 | 真实 scope/plan/spec 审批摘要；H4/H7 证据 | 前轮复核；待本轮确认 |
| C-05 | P0 | §9.2；A12/A23/V17 | 删除无报告 Red 退路；hc05-check-runner 五语言报告契约 | 前轮复核；待本轮确认 |
| C-06 | P0 | C07；A10/A15/V17/A36 | Facade exact receipt/attempt；host/hc02/host-dual-pass 证据 | 前轮复核；待本轮确认 |
| C-07 | P0 | C09；HC01/HC04/V12/V13/V18 | Gate/阶段/scope 写屏障；HC/V11–V13 证据 | 前轮复核；待本轮确认 |
| C-08 | P1 | C05；§11.11；A03/A06–A09/A16 | durable intent 先于 effect；H5 crash/workspace 证据 | 前轮复核；待本轮确认 |
| C-09 | P1 | §11.11；HC04/A22 | G2 绑定批准 plan/review/manifest；gates 新匹配当前 manifest + Complex 重批测试 | 前轮复核 + 28e 回归；待本轮确认 |
| C-10 | P1 | §9.2/§12.8；HC04/A23 | releaseConfirmed 缺失 fail closed；A23/a23-scope 证据 | 前轮复核；待本轮确认 |
| C-11 | P1 | §12.5/§12.8；A32/V24 | validator 严格 schema/候选绑定；candidate 110 PASS/0 FAIL/3 NOT_RUN | 前轮复核；待本轮确认 |
| C-12 | P1 | §12.8；V24 | 冻结 tarball 加载与 loaded 绑定；全量探针 binding | 前轮复核；待本轮确认 |
| C-13 | P1 | §11.11 步骤4；A22/A24/V24 | faux+真实本地工具 Simple/Complex 两 Task；d2-* 真实证据 | 前轮复核；待本轮确认 |
| C-14 | P1 | HC01/HC04/HC07 | 待审批 in-flight/cleanup unknown/丢结束/外部写者/旧 token 负测；HC 证据 | 前轮复核；待本轮确认 |
| C-15 | P1 | §9.2/§5；H2/H5 | Writing 完整路径/Gate/非 Git 证据；managed-writing 与刷新证据 | 前轮复核；待本轮确认 |
| C-16 | P2 | §9.2；H3 | sdd-host.ts 证据字段定义；新增 sdd-host-evidence 探针 + host-sdd 测试 + A22/V17 映射 | 28e 修复；待本轮独立确认 |
| C-17 | P2 | HC02/HC09/A23/A32 | HC02 旧 attempt 拒绝、A23 a23-scope、dual-pass 候选绑定、HC09 Pi 1.8.0 实测 | 28e 修复；待本轮独立确认 |
| R-SEC-13/14 | P1/P2 | §12.8；审批依赖 | 1c9a846 依赖跨 revision/失效/reload/native deps；本轮补 native 依赖正负测与 annotate-auto-complex 证据 | 28e 修复；待本轮独立确认 |
| R-SEC-15 | P1 | §12.8 关闭条件 | 补齐默认 annotate auto Complex 候选证据（spec→plan→tasks→check-manifest）及回归测试 | 28e 修复；待本轮独立确认 |
| R-SEC-16 | P2 | §12.8 | native 依赖正负测（host.test [H4-03] 断言 dependencyDigests.spec + stale 拒绝） | 28e 修复；待本轮独立确认 |
| R-IMPL-18 | P1 | §8.2/§9.2，G2 | G2 按 checkManifestDigest 匹配 approvals；advance 失效过期 pending；Complex 换任务重批通过 G2 正负测 | 28e 修复；待本轮独立确认 |
| R-IMPL-19 | P2 | §12.8 关闭条件 | 补齐 12/13/14/15/16/17 回归测试：annotate auto、重批 manifest、autoInline 通配、native deps、untracked 内容、plan generation、sdd-host 字段 | 28e 修复；待本轮独立确认 |
| R-SPEC-01 | P1 | §9.2；H3 | C-16 候选绑定 sdd-host-evidence 探针（definition/report/regression）与 host-sdd 测试；A22/V17 分母 | 28e 修复；待本轮独立确认 |
| R-SPEC-02 | P1 | §12.8 逐项关闭记录 | 本矩阵逐项记录 + review/*-final-b88fb0.md 报告；待本轮四路报告写入 | 部分完成；待本轮独立确认 |
| R-SPEC-05 | P1 | §12.6 V 矩阵 | a24-matrix 纳入 loader/v07 测试与 V02/V05/V06/V07 检查；V01 100 轮 rounds/payload hash；V13 pin/use/Plan/refine；V17/A22/HC06 新证据映射 | 28e 修复；待本轮独立确认 |
| R-SPEC-12 | P1 | §11.9 H7-02 授权契约 | model-authorization.md 补模型集合/子 Agent/时间窗/证据目录/批准来源/预算上限并纳入 H7-02 expected-evidence | 28e 修复；待本轮独立确认 |
| R-SPEC-13 | P1 | §12.1 HC09；§12.5 | HC09 在 Pi 1.8.0 实际运行通过（versionRecorded/atLeast180/candidateLoaded）并绑定候选 | 28e 修复；待本轮独立确认 |
| R-SPEC-14/15/16 | P2 | §12.5/§8.5/§11.11 | 对应已批准 P2 延期：R-EV-08/R-SEC-09/R-SEC-08；approved-deferrals.md 已映射并保留影响分析 | 28e 说明；待本轮确认延期映射 |
| R-EV-09 | P1 | §12.8 候选不可变冻结 | 修复探针提交纳入新候选；b531c85d4b 重新冻结、干净树重跑全部证据；fixtures 与 expected-evidence 一致（0 失配） | 28e 修复；待本轮独立确认 |
| R-EV-10 | P2 | §12.8 证据可复现 | h5-02-inventory 改为候选/refreshed 输出 + binding；matrix 校验 inventory candidate binding/allClean/哈希；subagents tests 明标 source-tests-non-candidate | 28e 修复；待本轮独立确认 |
| R-EV-11 | P2 | §12.8 身份一致 | refresh.md 更新为 b531c85d4b / subagents 32a5c07a / 47b535fc | 28e 修复；待本轮独立确认 |
| R-SPEC-08 | P2 | §12.8 身份/历史 | refresh.md 修正、packed-e2e 由 a23-pack 覆盖、历史 H5 归档延期在 approved-deferrals | 28e 说明；待本轮确认 |

## 历轮 finding 记录入口

- 前轮 675a641/64d757f/fd1e9ea 的逐项 finding 记录与独立复核结论保存于 `review/*.md`（含 spec/security/implementation/evidence 四路报告与 summary）及 `defects.md`；本轮 b531c85d4b 四路独立复审将写入 `review/*-final-b531c85d4b.md` 并据此更新本表状态。
- 未获批的 P0/P1 不以本表自行关闭；P2 延期仅见 `approved-deferrals.md`（用户批准来源与影响分析）。

## b531c85d4b 修复行（待独立复审）

| ID | 严重度 | 违反合同/验收 | 修复/复现证据 | 独立复审结果/状态 |
|---|---|---|---|---|
| R-SEC-15 | P1 | §12.8 关闭条件 | native dependencyDigests 正负与 approve stale；Complex reload G1/G2/G5；pre-plan tasks manifest 重批与 G2 阻断；spec/plan 替换 manifest 失效负测 | b531 修复；待独立确认 |
| R-SEC-16 | P2 | §12.8 | host.test native 依赖负测误标修正 + convergence native 正负与 stale approve 拒绝 | b531 修复；待独立确认 |
| R-IMPL-20 | P2 | §8.2/§9.2 | host plan-approval→implement 出口失效过期 pending 并请求当前 check-manifest；pre-plan tasks 测试覆盖 | b531 修复；待独立确认 |
| R-IMPL-21..25 | P2/P3 | §12.8 | native 依赖、reload 审批恢复、host G2 重批、untracked 内容漂移、stage 未知字段测试/探针 | b531 修复；待独立确认 |
| R-SPEC-05 | P1 | §12.6 V 矩阵 | loader 拒绝 symlink/超限/tag/非法结构；V05 补非法路径/超限/tag/stageUnknown；V01 中文/Feature→Chat；V13 active switch/no-guard/chat-plan 分析 | b531 修复；待独立确认 |
| R-SPEC-19 | P2 | §6.2/V02 | package.json files 增加 workflows；a24 移除仓库 workflows 注入；候选 tarball 含 22 个 workflows 文件 | b531 修复；待独立确认 |
| R-SPEC-18/R-EV-12 | P2 | §12.8 冻结不可变 | 采用 P1 产品提交冻结 → 证据/expected 定稿提交 C → 以 H9_WORKFLOW_GIT_HEAD=P1 最终冻结（sourceCommit=C、packages.gitHead=P1、fixtures 与 C 树一致）；待本轮执行 | b531 流程执行中 |
| R-SPEC-17 | P2 | §12.8 清单时点 | 本 checklist 在 H7-01 预检前提交 | b531 流程执行中 |
