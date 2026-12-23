## H7-03 Security 复审结果（候选 b531c85d4b / 证据定稿 42d18b32）

**Verdict: NOT_READY**

- **overall_correctness**: `incorrect`
- **confidence**: `0.86`

### 上轮发现关闭核对

- **R-SEC-13 / R-SEC-14 / R-SEC-15 / R-SEC-16：关闭**
  - `currentDependencyMap` 已按 `decidedAt` 取最新已批准记录，不再按当前 revision 过滤；`submit_artifact` 对 `spec`/`plan` 替换使旧 `plan`/`check-manifest` 失效；native 与 Annotate 路径均记录 `dependencyDigests`，并校验 `APPROVAL_DEPENDENCY_STALE`。
  - 回归覆盖已补齐：`tests/unit/convergence.test.ts` 覆盖 `annotate:'auto'` Complex spec→plan→tasks→check-manifest 正测、spec 替换后 plan/check-manifest 失效、native plan 依赖 `dependencyDigests.spec`、stale plan 提交拒绝、stale pending `/workflow approve` 拒绝、Complex reload 恢复 G1/G2/G5；`tests/unit/gates.test.ts` 覆盖 G2 当前 manifest 摘要匹配与旧摘要污染不通过；`tests/unit/host.test.ts` [H4-03] 覆盖 Annotate 依赖持久化与 native stale plan 拒绝；`tests/unit/host.test.ts` 覆盖 autoInline 通配 scope 拒绝。
  - 默认 `annotate:'auto'` Complex 路径有候选绑定证据：`docs/acceptance/2026-12-21-h7-02/annotate-auto-complex/result.json`，`candidateHead=b531c85d4b`、`workflowLoaded=true`，`allPassed=true`（spec/plan Annotate 批准、plan 依赖 spec、manifest 批准、G2 进入 implement、spec 替换失效）。
  - 代码层面 `spec` 与 `plan` 替换均调用同一 `invalidateApprovalKind` 路径；单独 `plan` 替换负测未单列，属覆盖完整性观察，不单独阻断。

- **R-IMPL-18：关闭**
  - `src/core/gates.ts` G2 改为要求存在 `kind==='check-manifest' && targetDigest===checkManifestDigest` 的批准记录，不再取 `.find()` 首条；`submit_tasks`/`advance` 失效过期 pending manifest。
  - 正负测：Complex 换任务重新批准 manifest 通过 G2、旧批准不污染 G2、过期 pending 不可 approve；`host.ts` plan-approval 出口也检查当前 manifest 摘要。

- **R-IMPL-20：关闭**
  - `src/integrations/host.ts:1939-1959` 在 Complex `plan-approval → task-loop` 出口重算当前 manifest，失效过期 pending，缺少当前批准则请求 `check-manifest` 并保留 handoff；`tests/unit/convergence.test.ts:405-464` 覆盖“plan 批准前提交 tasks，在 plan-approval 出口请求当前 manifest，批准后再进入 implement”。

- **R-SEC-08 / R-SEC-09：accepted-deferred**
  - `approved-deferrals.md` 已登记 2026-12-23 用户批准的 P2 延期及影响分析（`autoBugFix` 残留分支/非 coding 收尾、finalize lease 连续窗口）。按 §12.8 该两项为已批准 P2 延期，本轮不作为 NOT_READY 的新阻断项；仍需独立复核确认不影响必做契约。

### 本轮新增阻断发现

#### R-SEC-17 — P1：V13 Plan/refine 与“无 guard 组合”探针检查为假阳性，V13 必做场景未实际覆盖

- **file_path**: `probes/h2-v11-v13-probe.mjs`
- **line_start**: 121，**line_end**: 124
- **priority**: P1，**confidence**: 0.9
- **违反契约/验收**：§12.6 V13、§12.8、V24/A32；上一轮 R-SPEC-05 关闭条件要求补齐 V13（Plan 场景）检查。
- **证据**：
  - `planRefineAccepted: /refine|plan /u.test(planCommandText)`（第 122 行）会匹配 stdout 中的 `"command plan run started"`，必然通过；但对应候选绑定证据 `docs/acceptance/2026-12-21-h7-03/refreshed/2026-12-10-h2/v11-v13/v13-plan-command-stdout.txt` 实际显示 `/workflow refine narrow to calc.js` 返回 `PLAN_PORTS_UNAVAILABLE`（`deps.plan` 未配置），没有真实 refine/只读 child 执行；`result.json` 仍将 `planRefineAccepted: true`。
  - `noGuardCombinationBlocked`（第 124 行）与 `autoInlineDisabledScope`（第 115 行）是同一条件复制（`disabled.runCount===1 && /SCOPE_AUTHORIZATION_REQUIRED/.test(disabled.stderr)`），并未测试 V13 要求的“无 guard 组合”场景。
  - V13 `independentPlanCommand`（第 121 行）只依赖 `"command plan run started"` 通知文本或 `SESSION_PLAN_READ_ONLY` 错误文本；在本次候选中没有实际启动独立只读 child，也没有验证 refine 成功，无法满足 V13 PASS 条件“fallback 真实独立 read-only child 且明确非全会话只读”。
- **影响**：V13 必做验收在最终候选上仍缺少真实候选绑定证据；`a24-matrix`/V13 denominator 继续以假阳性 `allPassed=true` 标 PASS，违反 §12.8“缺证据/未执行不算 PASS”。
- **修复/关闭条件**：提供 `PI_WORKFLOW_PLAN_SPEC` 与受控 `PlanDelegationPort` 重新运行 `v13-plan-command`/`refine`（或映射到最终候选上重跑的真实 `a20-plan-commands` 候选绑定证据），断言 refine 实际完成、只读 child 真实执行、main model 零回合；为“无 guard 组合”增加独立场景与断言；在 b531 候选上重跑受影响的 refreshed/denominator/expected-evidence 后重新独立复核。

### 最终冻结身份、证据与模型授权核对

- **产品包身份一致**：workflow tarball SHA-256 `d6e22468…`、bundle `ee5f44c7…` 与 `candidate/result.json` 及候选包内 `package/bundle/index.js` 一致；tarball 内 `src/integrations/host.ts`、`src/playbooks/loader.ts` 与 b531 工作树一致；`package.json` `files` 含 `workflows`，tarball 内 22 个 `workflows/*.yaml` 存在。
- **sourceCommit/fixtures**：`result.json` `sourceCommit=42d18b32…`、`sourceDirty=false`；116 项 fixtures 与 `42d18b` 树逐项哈希 0 失配；`expected-evidence.json` 114 项、139 条证据哈希全匹配并且全部带 `candidateHead=b531c85d4b`、`workflowLoaded=true`；candidate denominator 108 项绑定与 `sourceEvidence` 哈希全部匹配。
- **HC09 Pi 1.8**：`docs/acceptance/2026-12-21-h7-02/hc09-version/result.json` 为 `piVersion="1.8.0"`、`versionRecorded/versionAtLeast180/candidateLoaded=true`，绑定 b531 候选。
- **V05/V07**：`a24-matrix` 已运行 `workflow-loader`/`v07-invariants` 测试（83/83 PASS），`vMatrix.v05` 覆盖 known bad 隔离、duplicate、alias、merge、unknown field、stage unknown、tag、illegal path、oversize、symlink、unknown select、missing fallback 且全部 true；loader 代码 `lstat`/64KiB/YAML tag/schema 未知字段限制成立。
- **V01**：`h7-02-chat-plan/result.json` 已绑定 b531，覆盖中文短问答、致谢、Chat→Feature→cancel→Chat 不新建 run；`v20-ab` 刷新结果 `rounds=100`、payload 文件哈希绑定、`roundsRecorded/payloadBound` 全 true。
- **模型授权**：`model-authorization.json` 绑定 b531，授权模型为 `gpt-6-luna`、`gpt-6.1-sol`、`deepseek-v4.1-flash`，含子 Agent 授权、时间窗、fixture/证据目录、批准来源与请求/token/费用上限，`allPassed=true`；H7-02 证据仅出现该授权集合。

### 判定说明

R-SEC-08/09 为已批准 P2 延期，R-SEC-13/14/15/16 与 R-IMPL-18/20 的代码与回归/候选证据已成立；但 V13 必做场景的 `planRefineAccepted` 与 `noGuardCombinationBlocked` 检查为假阳性，候选绑定证据实际未完成 refine/无 guard 组合验证，属于上一轮 P1（R-SPEC-05）关闭条件仍未满足的候选验收缺陷，故本轮判定 **NOT_READY**。