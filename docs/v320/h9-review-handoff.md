# H9 独立复审交接包

日期：2026-12-30  
基线：当前工作树（含 H3–H9 未提交改动；H9 证据在 `docs/v320/h9-evidence/`）。  
已授权：三档模型、500 assistant messages 上限、真实网络、last30days/Surf、独立盲审 reviewer。未授权 push/publish/生产切换。

## 必读
1. `docs/v320/h9-report.md`
2. `docs/v320/h9-evidence/real-model.json`、`provider-failover.json`
3. `docs/v320/h9-evidence/blind-review.json`、`blind-unblinded.json`、`blind-sealed.json`
4. `docs/v320/h9-rubric.md`、`docs/v320/model-matrix.json`
5. `scripts/v320-{real-model,real-blind,freeze,production-smoke,h9-manifest,verify}.mjs`
6. 实现改动：`src/workflow/host.ts`（stage prompt document/acceptance 修复与 H6/H7/H8 累积改动）、`src/workflow/runtime` 等；历史证据见 `docs/v320/h{0..8}-report.md`。
7. 说明：真实模型预算已用 484/500；coding managed 3/3 因隔离 agentDir 未链接生产 npm node_modules 报 `bash agent requires an installed approval gate`（runner 缺陷，已修脚本未复测）；last30days 真实执行但 editorial-review 超时未交付 HTML。

## 复审重点
- 按 N01–N10、A01–A28 检查实现/证据/约束；核对 H9 报告是否如实、预算与失败记录是否完整、盲审是否独立且未泄漏映射。
- 检查真实失败是否可解释；A03/A27/A28 当前是否只能记 BLOCKED/FAIL，不能伪造候选 PASS。
- 检查 H9 脚本与 validator 是否存在 P0/P1（例如真实证据门禁、预算强制、冻结/生产授权、盲审映射保护、prompt 修复是否引入回归）。
- 产出中文结论：P0/P1/P2（文件:行号、证据、建议）；若无 P0/P1 请写 `H9 ACCEPTED — OK TO FREEZE CANDIDATE`，否则明确需要追加模型额度/修复项。不要修改文件。

## 追加 200 条重测后（第二轮终审交接）

- 用户追加 200 条，硬上限 684；最终 684/684，`stoppedByBudget=true`。
- 已修复首轮 P0/P1：verify 严格 H9 门禁（A01–A28 PASS、real-model failed=0、逐结果 passed、providerFailures 数组、blind hardGateFailures=0、candidate freeze/independent ACCEPTED、production smoke 结构化校验）；manifest A27 漏项/状态/gate 派生；runner 持久 ledger/phase retry cap/预算先于 attempt/last30days 命令检测/异常字段；隔离 agentDir 链接生产 npm/node_modules；随机盲审映射 + neutral G1–G7 证据 + goal/toolTrace；rubric N/A/failedGates；`.gitignore` 不再忽略 pack 且归档 failure evidence 到 `archived-failure-evidence.tar.gz`/`runs-artifacts.tar.gz`；CI 恢复 typecheck；production smoke 强制显式可用模型。
- 二次盲审 `H9BlindReview2`：19 样本，硬门禁失败 5/19（S01 G4、S06 G1、S11 G4、S16 G4、S18 G3），raw 均分 7.53，归一化 7.89；已保存 `blind-review.json`/`blind-unblinded.json`。
- 重测结果：weak coding managed PASS（69 条）；common writing native PASS（6 条）；strong writing managed FAIL `FINAL_COPY_UNREVIEWED`（12）；strong coding managed FAIL `prompt_TIMEOUT`（20）；common coding managed FAIL `MODEL_REQUEST_BUDGET_EXHAUSTED`（93，达 684 上限），common coding native 与 last30days 重测被预算阻止。真实矩阵 14 PASS / 5 FAIL，`v320-verify --phase H9` 按设计拒绝。
- 请做第二轮独立终审：重点验证首轮 P0/P1 是否关闭、二次盲审/账本/矩阵失败是否如实、是否仍不可冻结候选及下一步所需授权/修复。产出中文 P0/P1/P2（文件:行号/证据/建议）；若非 ACCEPTED 请明确阻断项。不要修改文件。

## 第三轮终审交接（追加 250 重测 + 盲审3）

- 用户追加 250，清理账本：`budget-ledger-through-684.json` 归档，新 ledger baseline=684、observed=866/934，retest-2 5 次 attempt 均有 attemptsDetail；`real-model.json` ledgerReconciliation reconciled=true（684+182=866），historicalDelta=107 保留说明。
- 重跑 5 个失败场景全部仍 FAIL：strong writing managed `FINAL_COPY_UNREVIEWED`(16)、strong coding managed `REPAIR_LIMIT:RED_ASSERTION_NOT_OBSERVED`(63)、common coding managed ready/discover 80 条（opencode-go/gpt-6-luna 空响应）、common coding native 4 条空响应、strong last30days `AGENT_SETTLE_TIMEOUT`(19)。
- 第三轮盲审 `H9BlindReview3`：19 样本、5 硬失败、raw 7.63、归一化 8.04（S01 G4、S06 G4、S08 G1、S12 G3、S19 G1/G4）；`blind-review.json` 已更新并保留 v1/v2，`blind-unblinded.json` 已重算。
- 已修第二轮 P0/P1：verify --phase、freeze path、gitignore/归档、catch 证据字段、blind gates/逐样本校验、clean ledger reconciliation、runner preserve attempt/attemptsDetail、last30days tool_result、production smoke 必需 checks、CI typecheck；报告对齐。
- 请第三轮独立终审：验证上述修复与最新证据是否如实、是否仍不可冻结候选及下一步精确修复/授权项。产出中文 P0/P1/P2（文件:行号/证据/建议）；若无 P0/P1 请写 `H9 ACCEPTED - OK TO FREEZE CANDIDATE`。不要修改文件。

## 第四轮终审交接（19/19 PASS + blind5）

- 预算：`observed=2493/2534`，`baselineObserved=684`，`ledgerDetailMessages=1809`，`reconciled=true`，剩余 41；所有 provider 失败与中止尝试保留在 provider-failover.json/attempts/before-fix*。
- 矩阵：`real-model.json` 19 场景 **19 PASS / 0 FAIL**；strong coding managed 74 条 PASS（spec/plan review+approvals、unit/multiply red-green、task reviews、integration/final-review/complete；交付在 retained worktree 校验）。
- 关键修复：planner 固定测试 fixture 与 red-green 唯一分配、green 禁改测试、reviewer plan/changeset 不因 integration 未执行误判、main delegated 写守卫、managed code 检查在 finalRun.root worktree 评估、writing simple/standard final-review、last30days HTML5 目标、host stage prompt shape 传递、runner 预算/attempt/归档/审计校验与 verify 严格门禁。
- 盲审：`H9BlindReview5` 19 样本 **0 硬门禁失败**，raw 9.21/10，归一化 9.83/10；`blind-review.json` v5、`blind-unblinded.json` v5；managed coding 从 retained worktree 读取交付物。
- 当前未做：clean commit、candidate-freeze.json、candidate-manifest.json、`v320-verify --phase H9`（因无干净冻结）；未 push/publish/生产切换。
- 请第四轮独立终审：核验 19/19、盲审5、账本对账、关键修复与证据真实性；判断是否可进入 clean commit → freeze → candidate manifest → verify。产出中文 P0/P1/P2（文件:行号/证据/建议）；若无 P0/P1 请写 `H9 ACCEPTED - OK TO FREEZE CANDIDATE`。不要修改文件。

## 第五轮终审交接（最终 bundle 全矩阵 19/19 + blind6）

- 最终 bundle SHA-256：`1627721c5a553d877f6d726b86d9596be7125a834772253621c5952bbedaec36`；全矩阵 19 场景在 final-1/2/3 重跑，`real-model.json` 19 PASS/0 FAIL，全部结果 `workflowBundleSha256` 等于当前 bundle；`workflowBundle` 与 `results` provenance 已严格校验。
- 账本：`observed=2908/max=3034`，`baselineObserved=684`，`ledgerDetailMessages=2224`，`reconciled=true`，剩余 126。
- 盲审：`H9BlindReview6` 19 样本、0 硬门禁失败，raw 9.37/10，归一化 10.00/10；rubric 明确 model/tier 盲、path 非盲（G6 需要运行证据）；`blind-review.json` v6、`blind-unblinded.json` v6、`blind/samples/`、`blind-sealed.json`。
- 已修 P1：main guard 阻止 delegated code stage 的 write/edit/task/bash；runner/verify per-result bundle provenance；attempt 归档全局唯一；`runs-artifacts.tar.gz` 重新打包含最终 run/worktree/reevaluation；host prompt 去硬编码 calc.js/test fixture；P0 verify blind ledger 校验修正。
- 已知历史：早期失败 attempt 部分原始证据在归档修复前覆盖，已记录于报告；当前全矩阵每个场景均有最终 bundle 结果与 attempt detail。
- 仍未做：clean commit、candidate-freeze.json、candidate-manifest.json、`v320-verify --phase H9`（依赖前两项）；未 push/publish/生产切换。
- 请第五轮独立终审：核验 19/19 最终 bundle provenance、blind6 0 硬失败、账本/guard/rubric/verify 修复与历史缺口；判断是否可进入 clean commit → freeze → manifest → verify。产出中文 P0/P1/P2（文件:行号/证据/建议）；若无 P0/P1 请写 `H9 ACCEPTED - OK TO FREEZE CANDIDATE`。不要修改文件。

## 第六轮终审交接（H9Review5 P1 修复后）

- 最终 bundle `1627721c…` 全矩阵 19/19 与 blind6 0 硬失败已核验；`observed=2908/3034`，reconciled=true。
- 已修 H9Review5 P1-1：在最终源码上重新生成 `typecheck.log`/`tests.log`(235/0)/`build.log`/`test-packed.log`；h9-manifest 使用 H9 新鲜 commands/evidence，不再复制 H8 旧日志；verify 校验命令日志哈希。
- 已修 P1-2：freeze 校验 tarball 内 bundle 哈希并记录 tarballSha256；candidate 记录 bundleSha256/tarballBundleSha256；verify 强制 19 结果 workflowBundleSha 必填并与 candidate/freeze/tarball 绑定。
- P2 处理：budgetLedger 校验移至 real-model；blind samples 19 精确；rubric 明确 model/tier 盲、path 非盲与 G3 HTML 路径；报告重写为最终口径；历史 attempt 缺口如实列为限制。main guard 回归测试未补（留 P2）。
- 请最终核验并给出判定：若无 P0/P1 请写 `H9 ACCEPTED - OK TO FREEZE CANDIDATE`。不要修改文件。

## 第七轮终审交接（H9Review6 P1/P2 修复后）

- 已修 P1-1：`v320-verify.mjs` real-model workflowBundle.sha256 必须等于 candidate.bundleSha256，且 19 结果全部匹配；candidate-freeze 强制字段 bundle.sha256/bundle.tarballSha256/tarball.sha256/commit/version 与 candidate 一致；tarballBundleSha256 必填并交叉校验；从 budget-ledger.json 复算 observed/baseline/detail 并比对 requestBudget/reconciliation；blind 精确 19 样本且 S01–S19。
- 已修 P1-2：`v320-h9-manifest.mjs` 合并新鲜日志与 remapped H8 证据（A20–A23/A25/A26 专属证据保留）；A27 精确 19 样本；freshCommands 从日志读取 `exit_code=N`。
- 已重跑带 `exit_code=0` 的新鲜日志：typecheck、tests 235/0、build、test:packed；bundle `1627721c…` 不变；verify H8 exit 0。`/tmp` 干跑 candidate-manifest 143 项无 provenance blocker（假 commit/tarball 仅触发两条预期格式 blocker）。
- 请最终核验并给出判定：若无 P0/P1 请写 `H9 ACCEPTED - OK TO FREEZE CANDIDATE`。不要修改文件。
