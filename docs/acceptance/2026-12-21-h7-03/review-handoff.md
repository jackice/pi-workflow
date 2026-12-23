# H7-03 独立复审交接包（最终候选 b531c85d4b）

## 最终候选身份

- workflow gitHead：`b531c85d4b0d1ed1cf4c7be199e69048fbbb2718`
- workflow tarball：`jackice-pi-workflow-0.2.0.tgz`（`d6e2246831f4bb8559f83f85535ea3a3a0d5654bce982f540a11c83f81e26d5d`）
- workflow bundle：`ee5f44c779192199152fe207df16d35dbcaad821e480bb7861af85d45d60e06d`
- subagents tarball：`jackice-pi-subagents-0.3.15.tgz`（`32a5c07aaa7d0ef5ce8ccd5f1556274c305a0edd140571f31225d4b3d45c9ffe`，gitHead `47b535fc545cfc84a3eafc5d7c680190430fe9bf`）
- gate tarball：`jackice-pi-approval-gate-0.2.3.tgz`（`a8b440a1e7a8af2d9958bd771381050c344a14f00076765c433a6dbfe9ca616d`，gitHead `bb4af819f42e4bc11cdc6d7687595b90a377e900`）
- session-todo tarball：`jackice-pi-session-todo-0.1.4.tgz`（`82b59e0e4005d4f4119328185f9d57b35d065cf052f912c0896d8ccf7685401d`）
- candidate result：`docs/acceptance/2026-12-21-h7-convergence/candidate/result.json`（sourceCommit=b531c85d4b0d1ed1cf4c7be199e69048fbbb2718，sourceDirty=false，fixtures=116）

## Review Handoff

**目标**
- 对最终候选 `b531c85d4b0d1ed1cf4c7be199e69048fbbb2718` 完成 H7-03 四路独立复审（spec/security/implementation/evidence）：确认 §11.11 单一生产执行链、§12.8 冻结证据、§9.2 门禁与 M1/M2 契约成立；确认 P0/P1 关闭或给出可关闭条件；判定 P2 是否需修复/延期。
- 仅只读审查，不修改仓库、不运行付费模型、不做生产安装/发布/切换。

**范围**
- 合同基线：`dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md` 的 §11.11、§12.8、§9.2 与验收矩阵。
- 最终候选包与产物：见上节身份；候选目录 `docs/acceptance/2026-12-21-h7-convergence/`。
- 产品源码与实现：`index.ts`、`src/integrations/host.ts`、`src/integrations/coding-loop.ts`、`src/integrations/production-evidence.ts`、`src/execution/managed-check.ts`、`src/execution/review-port.ts`、`src/core/reducer.ts`、`src/core/gates.ts`、`src/release/validate.ts`、相关 tests/probes。
- 最终证据：
  - `docs/acceptance/2026-12-21-h7-02/`：真实模型与专项/宿主证据，全部绑定最终候选。
  - `docs/acceptance/2026-12-21-h7-03/refreshed/`：旧 H2/H4/H5/H6 证据在最终候选上的实际重跑。
  - `docs/acceptance/2026-12-11-h7/preflight/`：最终候选 H7-01 预检（architecture/performance/tests/tsc/binding）。
  - `docs/acceptance/2026-12-11-h7/candidate/denominator/` 与 `expected-evidence.json`。
- Out of scope：不要求 H7-04 production 真实安装/发布/切换；不调用额外付费模型；不修改生产目录。

**本轮变更与修复（历史基线）**
- 产品源码修复记录见 `docs/acceptance/2026-12-21-h7-convergence/defects.md`：R-SEC-01..07/R-SEC-10..12、R-IMPL-01..11、R-SPEC-01..11、R-EV-01..07 的代码层修复与负测；包含生产 canonical workspace evidence、scope/ownedPaths 屏障、paused/blocked 重入、Writing/Gate 绑定、fresh reviewer、final review/snapshot、managed-check/finalize 恢复、check-manifest、内部 Task 预算、Gate busy/handoff、fanout 内部 Task 深度隔离、低风险 autoInline 结构化 scope 等。
- 探针/脚本修复：candidateBinding 仅在真实 loaded bundle 时声明 `workflowLoaded=true`；h6-03/h9 候选探针记录 loaded 路径与 SHA；h9 candidate freeze 覆盖全部 probes/scripts 哈希；h5-performance/h6-offline-close 使用冻结候选 loaded binding；V11 autoInline 以显式 simple 风险验证结构化 scope 自动批准。
- 最终候选在这批源码/探针提交后重新冻结；所有 H7-02 证据、刷新证据、preflight 与 denominator 已在最终候选上实际重跑，未手工改写旧绑定。

**验证证据**
- `node probes/h7-01-refresh.mjs`：architecture=true，performance=true，candidateHead=b531c85d4b0d1ed1cf4c7be199e69048fbbb2718。
- workflow tests：272/272 PASS；subagents tests：589/589 PASS；workflow/subagents tsc：exit 0（日志见 preflight）。
- `node --experimental-strip-types src/validate-cli.ts --phase preflight ...`：PASS。
- `node --experimental-strip-types src/validate-cli.ts --phase candidate ...`：110 PASS / 0 FAIL / 3 NOT_RUN（仅 H7-03、A32、V24 等待本次独立复审）。
- 最终候选上 H7-02 证据全部 `binding.candidateHead=b531c85d4b0d1ed1cf4c7be199e69048fbbb2718` 且 `workflowLoaded=true`，包含：真实模型 Feature/Bug/Complex、managed Writing/Investigation、chat-plan、long-check（checkMs≈305s）、host dual-pass、dual-pass/conflict（luna+sol）、routing 64/64×2、hc 系列、packed a23-pack、a30-candidate、a24-matrix、a23-scope、a27-slo/runtime/pi-slo、abnormal、complex-variant、host-conflict。
- 最终候选上 H2/H4/H5/H6 刷新证据全部通过并写入 `refreshed/`。

**Remaining risks / 待 Reviewer 判定**
- `defects.md` 中 C-16/C-17 已在候选 28e 验证 resolved，b531 继续保留 sdd-host/Pi1.8 证据。；请判定是否影响必做契约或需批准延期。
- 本轮对 V11 的显式 `--risk simple` 测试路径说明：autoInline 仍严格需要低风险 Bug Fix Inline + 显式结构化 scope + 受信 canonical root；未提交 scope 时不会被放行；程序自动批准来源记录为 `auto-inline`。请核对未弱化原始验收意图。
- H7-02 真实模型证据为已授权固定模型样本；未新增未授权模型调用。

**四路独立 Reviewer 分工**
1. spec：逐条核对 §11.11、§12.8、§9.2、验收 A/HC/V 覆盖、支持边界、缺陷关闭/延期。
2. security：核对生产单一执行链、Gate/workspace/claim/lease、scope/审批/写入口、reviewer 独立性、恢复/对账、旧执行旁路是否移除。
3. implementation：核对 host/coding-loop/production-evidence/managed-check/reducer/gates 与负测，避免自报采信、错误完成、重复执行或不安全恢复。
4. evidence：核对 tarball/bundle 身份、denominator/expected-evidence 绑定、H7-02 原始证据、旧证据刷新合法性、validator 输出与候选/生产分离。

每个 Reviewer 仅只读；发现按 `R-SPEC-*`/`R-SEC-*`/`R-IMPL-*`/`R-EV-*` 记录严重度/文件:行/证据/违反契约/关闭条件；最终 verdict 为 READY 或 NOT_READY。

## b88fb0 候选复审修复与重跑

- 相对于 fd1e9e：
  - 1c9a846：审批依赖不再按事件 revision 过滤；Complex 默认 annotate 路径依赖可用；check-manifest 可跨阶段批准；reload 恢复旧批准；新 spec/plan 失效 plan/check-manifest；native 依赖绑定；autoInline 拒绝通配 scope；plan lease generation；packageFor 持 Gate lease；untracked 文件内容进入 baseline digest；sdd-host evidence 补齐。
  - c8185f7：host review 依 primary/independent 选择 reviewer-primary/reviewer-independent 并记录实际模型；host-dual-pass 使用 luna/sol 双模型。
  - b88fb0f：resolveCandidateBundles 实际 import 验证；H6 offline-close、a27-runtime、H5 performance/UI 由候选包/候选包源码执行；HC02 增加旧 attemptId 拒绝检查；A23 纳入 a23-scope；V04/V08 用 project-trust 刷新证据；V01 100轮、V02–V13 独立映射；approved deferrals 与 closure/dependency 文档。
- 新候选冻结：workflow gitHead b88fb0f；tarball 7a802cb3…；bundle 20d9a384…；subagents gitHead 47b535fc；tarball 32a5c07a…。
- H7-01 预检（tests 269/269、subagents 589/589、tsc 0、architecture/performance）在 H7-02/刷新证据前完成；全部刷新证据、H7-02 全量证据在 b88fb0f 重跑并绑定；candidate validator 110 PASS/0 FAIL/3 NOT_RUN。
- C-16 已修；HC02/A23 负向覆盖已补；HC09 Pi1.8、R-SEC-08/09、授权上限字段、旧 H5 历史改写等按 approved-deferrals 用户批准延期。
- 仍需 Reviewer 判定：R-SPEC-02 closure-matrix 独立关闭记录、R-SPEC-05 dependency-closure 复用边界、V01–V13 场景映射是否足够、R-EV-01/03/05/06 证据可复现性与绑定。

## b531c85d4b 候选复审修复与重跑（2026-12-23）

- 产品修复：G2 按当前 checkManifestDigest 匹配批准记录（R-IMPL-18）；advance 失效过期 pending check-manifest；schema 拒绝未知字段（V05）。
- 测试：workflow 272/272、subagents 589/589、tsc 0；新增 G2 旧批准不污染、Complex 换任务重批 manifest 通过 G2、annotate auto 默认 Complex 审批链与替换失效、autoInline 通配拒绝、native dependencyDigests 正负测、untracked 内容 digest、plan lease generation、sdd-host 证据字段。
- 探针：新增 `probes/h7-02-annotate-auto-complex.mjs` 与 `probes/h7-02-sdd-host-evidence.mjs`；V02/V05/V06/V07 loader/v07 矩阵；V01 100 轮 payload 摘要与 rounds；V13 pin/use/Plan/refine；HC09 Pi 1.8.0 实测；crash inventory/matrix 候选绑定校验。
- b531c85d4b 重新冻结：tarball `d6e2246831f4bb8559f83f85535ea3a3a0d5654bce982f540a11c83f81e26d5d`、bundle `ee5f44c779192199152fe207df16d35dbcaad821e480bb7861af85d45d60e06d`；H7-01 预检（tests/tsc/architecture/performance/binding）在证据重跑前完成；H7-02 全部真实模型/专项证据与 H2/H4/H5/H6 刷新证据在实际候选重跑；denominator/expected-evidence 重建；candidate validator 110 PASS/0 FAIL/3 NOT_RUN。
- 复审报告：`review/*-final-b88fb0.md` 为本轮修复依据；`approved-deferrals.md` 仅保留用户批准的 P2/环境项。

## b531c85d4b 复审修复与重跑

- 产品修复：loader 拒绝 symlink/超64KiB/YAML tag/未知 stage 字段；package.json files 包含 workflows/；host 在 plan-approval→implement 出口检查并请求当前 check-manifest（R-IMPL-20）。
- 回归：native dependencyDigests 正负与 stale approve 拒绝、Complex reload 审批恢复、pre-plan tasks manifest 重批、untracked 内容漂移、spec/plan 替换失效 manifest、stage 未知字段；测试 272/272、tsc 0。
- 探针：V05 非法路径/超限/tag/stageUnknown；V01 中文短问答与 Chat→Feature→Chat；V13 active switch/no-guard/chat-plan Plan 分析；a24 不再注入仓库 workflows。
- 候选冻结身份：product gitHead b531c85d4b0d1ed1cf4c7be199e69048fbbb2718，tarball d6e2246831f4bb8559f83f85535ea3a3a0d5654bce982f540a11c83f81e26d5d，bundle ee5f44c779192199152fe207df16d35dbcaad821e480bb7861af85d45d60e06d；最终证据定稿提交见 candidate/result.json sourceCommit，流程为 P1 预检/证据后最终冻结。
