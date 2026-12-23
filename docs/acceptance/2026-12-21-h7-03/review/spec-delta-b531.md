## H7-03 规格/验收 delta 复核（最终冻结 sourceCommit `2fcfec7` / product `b531c85d4b`）

**Verdict: NOT_READY**（只读 delta 复核，未改文件、未运行付费模型）

### 一、最终冻结 delta 核对（通过）
- `candidate/result.json`：`sourceCommit=2fcfec731990fad6df03848c37c399805c2d21b4`、`sourceDirty=false`、fixtures 116；`packages.workflow.gitHead=b531c85d4b…`、tarball `d6e22468…`、bundle `ee5f44c7…`；按 `git show 2fcfec7:<fixture>` 逐项核对 **0 失配**；候选包 tarball 哈希一致。
- Validator 只读运行：candidate **110 PASS / 0 FAIL / 3 NOT_RUN**（H7-03/A32/V24 `independent_review_pending`）；V13 denominator 的 `sourceEvidence` 哈希已更新为新的 refreshed `v11-v13/result.json`。

### 二、R-SPEC-05 — **已关闭**
- `probes/h2-v11-v13-probe.mjs` 已更新：
  - `v13-plan-command` 使用 `options.planSpec` 注入 `PI_WORKFLOW_PLAN_SPEC` 与 `PI_WORKFLOW_PLAN_AGENT='reviewer'`，重跑输出 `v13-plan-command-stdout.txt` 出现两次 `plan completed`，`PLAN_PORTS_UNAVAILABLE` 消失；`independentPlanCommand` 断言 `plan completed` 且无 `PLAN_PORTS_UNAVAILABLE`，`planRefineAccepted` 断言 `plan completed` ≥2 且无错误。
  - `noGuard` 场景独立运行（`skipGate: true` 不加载 gate 扩展），`v13-no-guard-stdout.txt` 中 edit 被 `SCOPE_AUTHORIZATION_REQUIRED` 阻断，`runs.noGuard=1`；`noGuardCombinationBlocked` 断言该真实输出。
  - `v13-active-switch` 有 start→pin→cancel 真实事件输出。
- `refreshed/.../v11-v13/result.json` 12 项 checks 全 true、`allPassed=true`，`binding.candidateHead=b531…`、`workflowLoaded=true`。
- 保留一点非阻断观察：`activeWriteSwitchPreserved` 仍主要基于输出文本匹配，未深度断言活动写 run 内部状态，但场景与事件已真实执行，不构成阻断。

### 三、R-SPEC-02 — **仍未关闭（P1）**
虽然 `closure-matrix.md` 已扩展为 **115 行、115 个唯一 finding ID**（覆盖 C-01..C-17、H7-03-AS/IR、R-SEC-01..17、R-IMPL-01..26、R-SPEC-01..19、R-EV-01..16）且列结构包含 §12.8 要求的字段名，但 **逐 finding 内容仍是通用模板引用**，未满足原关闭条件：

- 115 行中 **0 行**给出实际的逐 finding 复现入口：全部是 `defects.md 对应 C-ID 行` / `review/...-final-*.md、defects.md 对应 ID`（无具体 fixture/probe/命令/路径）。
- **关闭条件列恒为** `见对应 finding 关闭条件（复现入口已列）`（自引用/占位，未逐项写出关闭条件）。
- **修复提交/回归证据列**多数是通用串 `见 defects.md 修复记录（1c9a846/c8185f7/b88fb0/28e/b531）；证据：defects.md、review/*-final*.md、candidate/result.json、expected-evidence/denominator`；全文 **0 个哈希值**，无逐 finding 回归证据引用/哈希。
- **独立复核结果列**恒为 `前轮独立审查记录见 review/；Evidence/Impl 复审 READY；P2/P3 见 approved-deferrals 或非阻断说明`，未逐项登记四路独立复核结论（且对 P0/P1 行也统一写 Evidence/Impl READY，无法体现 Spec/Security 的实际结果）。
- 已批准延期行（`R-SEC-08`、`R-SEC-09`、`R-SPEC-14/15/16`、`R-EV-08` 等）全文 **0 处 `accepted-deferred` 标记**，也未逐行保留范围/影响/批准来源。
- 违反：§12.8 逐 finding 登记字段 + 独立复核结果 + 已批准延期标记；H7-03 Exit、V24/A32。
- 关闭条件：为 115 行逐项填入实际复现入口（具体 fixture/probe/result 路径）、关闭条件、逐 finding 回归证据路径及哈希、候选/提交、逐 findinding 四路独立结论，并对已批准延期行标 `accepted-deferred` 及其范围/影响/批准来源；或经确认后将矩阵改为逐项展开的非模板内容。

### 四、剩余非阻断 findings（维持上一轮）
- **R-SPEC-12 — P2（不阻断）**：`model-authorization.md/.json` 的预算上限（500 请求 / 200k input / 100k output / $10）仍由实施方自记，引用批准原文仅授权三模型并“开始 H7-02”；已记录 usage 低于上限，不构成超限。
- **R-SPEC-08 — P3（不阻断）**：`convergence/packed-e2e/result.json` 仍绑定旧 fd1e9ea；未被 denominator/expected-evidence 引用，且 a23-pack 已覆盖。

### 结论
R-SPEC-05 已按 delta 证据关闭（同时修复了 R-SEC-17 指向的同一 V13 证据问题）；但 **R-SPEC-02 的 closure-matrix 仍是模板化占位内容，未满足原关闭条件的逐 finding 证据/哈希/独立复核字段**，仍为 P1。因此最终 verdict 保持 **NOT_READY**；若仅剩上述 P2/P3（R-SPEC-12、R-SPEC-08），不阻断 READY。

**confidence: 0.9**