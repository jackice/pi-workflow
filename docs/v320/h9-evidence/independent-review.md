# H9 独立复审结论（H9Review）

日期：2026-12-30  
结论：**H9 BLOCKED — 不可冻结候选**（存在 P0/P1 阻断；未接受进入 freeze/发布/生产）。

## P0
1. **候选校验门禁可放行失败证据**：`v320-verify.mjs` H9/candidate 未要求 A01–A28 全部 PASS；`real-model` 未校验 failed=0/逐场景 passed；`blind-review` 跳过失败检测；`v320-h9-manifest.mjs` 复制 H8 A03/A13 PASS、A28 仅凭文件存在 PASS、hardcode gate true；当前证据 12 PASS / 7 FAIL，A03 last30days timeout 仍可被伪造 PASS。
2. **盲审映射可推导且缺硬门禁证据**：样本按 result.id 排序生成 S01–S19，sealed 可推导 tier/path；样本未包含 goal、fixture、工具轨迹及 G1/G4/G6/G7 判定证据（脚本过滤了 managedCompleted/readback/review/approvals/checks）；S01/S11/S14 automatedPassed=false 却被盲审判 hardGatePassed=true；实际 7 failed 与报告 4 hard failures 不一致。

## P1
3. `maxRetriesPerScenario=1` 未强制（多场景 3–4 次尝试）；`--prior-messages` 默认 0、无持久账本；`real-model.json` 缺 `priorAssistantMessages`；累计预算可绕过。
4. `.gitignore` 忽略 `pack/` 与失败原始证据，干净候选/CI 无法完成 freeze/verify；`candidate-freeze.json` 不存在。
5. `v320-h9-manifest.mjs` A27 分支不可达（A01–A26 过滤提前跳过 A27），生成后缺 A27 被 validator 拒绝；A27 状态判定过宽。
6. A03 `last30days` 检测过弱（仅 bash + HTML 关键词）；异常分支缺 toolNames/workflowInjected/assistantTextTail；报告混述 attempt2 的 Surf research_read 与 24 条 timeout 场景。

## P2
7. Rubric 未定义任务适用维度/N/A；盲审文件缺 failedGates 与理由。
8. 预算 484/500、provider 失败 47/48、prior 91 等数字与归档无法逐项复算；报告“420s 后完成”等表述不准确，`real-model.json` 为手工合并缺少审计账本。
9. 生产 smoke 默认模型 `openai-codex/gpt-6-luna` 为已知失败 provider；production verify 未校验 smoke schema/checks/回滚；CI 移除了 `npm run typecheck`。

## 已识别后续修复（本轮已部分修复脚本，证据需重生成）
- 已修 `v320-verify.mjs` 严格候选门禁（A01–A28 PASS、real-model failed=0、blind 0 hard failure、candidate freeze、independent ACCEPTED、production smoke 校验）。
- 已修 `v320-h9-manifest.mjs` A27 漏项与状态判定、gate 派生。
- 已修 `v320-real-model.mjs` 持久预算账本/retry cap/last30days 命令检测/异常字段；`.gitignore` 不再忽略 `pack/`；CI 恢复 typecheck；production smoke 强制显式非失败模型。
- 已修 `v320-real-blind.mjs` 随机映射与 G1–G7 证据注入；rubric 补 N/A 与 failedGates 要求。
- **未重生成**真实模型矩阵、盲审与独立终审结论；需追加模型额度后重跑 coding managed ×3、last30days、复盲审，再冻结候选。

## 阻断项
- A03 BLOCKED：真实 last30days 执行并有一次 Surf research_read 成功/超时尝试，但 editorial-review 超时，未交付最终 HTML。
- A27 FAIL/BLOCKED：当前矩阵 12 PASS / 7 FAIL，盲审 4 hard-gate failures 且映射/证据口径需重做。
- A28 未完成：未 clean commit、未 freeze、无 ACCEPTED 独立复审、未做生产授权。
- 剩余模型额度 16 条不足重测，需用户追加授权。

---

# H9 第二轮独立终审结论（H9Review2）

日期：2026-12-30  
结论：**H9 BLOCKED — 不可冻结候选**。

## 核验事实
- 二次盲审数字一致：19 样本、5 硬失败（S01 G4、S06 G1、S11 G4、S16 G4、S18 G3），raw 143/19=7.53，归一化 7.89；unblinded 汇总与报告一致。
- 矩阵如实：19 场景 14 PASS / 5 FAIL；weak coding managed PASS（69），common writing native PASS（6）；strong writing managed FAIL `FINAL_COPY_UNREVIEWED`（12）；strong coding managed FAIL `prompt_TIMEOUT`（20）；common coding managed FAIL `MODEL_REQUEST_BUDGET_EXHAUSTED`（93，达 684 上限）；common coding native 与 last30days 未重测；budget 684/684 stoppedByBudget=true。
- A03 BLOCKED、A13 BLOCKED、A27 FAIL、A28 PENDING；无 candidate-freeze，不可冻结。

## 第二轮发现
- P0-1：`v320-verify --phase H9` 缺 `--phase` 解析，实际校验 H8 并返回 ok=true（假绿）。**本轮已修复**：显式 --phase 强校验、H9 默认要求 candidate-manifest、缺文件 exit 1；已实测 `--phase H9` 拒绝（manifest unreadable），`--phase H8` 仍 PASS。
- P1-1：freeze tarball path 相对 repo 导致 verify 基准错位。**已修复**：freeze path 改为相对 outDir/manifest 目录。
- P1-2：pack/失败归档被全局 `*.tgz`/`*.gz` 忽略。**已修复**：仓库 .gitignore 增加 negate 规则；`git check-ignore` 确认 pack 与 tar.gz 不再被忽略。
- P1-3：runner catch 分支缺 toolNames/toolInputs/workflowInjected/assistantTextTail。**已修复脚本**（新增字段），但旧失败结果未回填，需重跑。
- P1-4：blind-review 缺逐项 G1–G7 与 reason，validator 只信 summary。**已修**：blind-review.json 补 `gates`/`reason`、移除 sealedId；verify/manifest 逐样本校验 gates 与 failedGates。
- P1-5：ledger 历史 484 与 684 无法从归档完整复算（归档去重 577，delta=107；重测覆盖旧场景目录）。**部分修复**：merge 输出 `ledgerReconciliation`（reconciled=false，delta=107），verify 强制 reconciled=true 从而阻断候选；runner 后续保留 `_attempt` 归档并写 attemptsDetail；历史缺失无法重建，需要下次干净重跑账本。
- P2：报告旧表格/预算过时、last30days 检测偏弱、production smoke 空 checks 通过、CI 静默跳过 candidate manifest。**已修**：报告重写对齐 JSON；last30days 需成功 tool_result；production smoke 要求固定 checks/backupCreated；verify 校验 19 场景全集与 max 684、smoke 必需键。CI 留待候选阶段明确要求。

## 下一步阻断
需追加模型额度（至少覆盖 common coding managed/native、strong coding managed、last30days、strong writing managed 复测与重试），使用干净 ledger/attempt 归档重跑并保留旧结果；重做盲审（无硬失败）、修复后重新独立终审；最后干净 commit → freeze → candidate manifest → verify --phase H9。当前不得发布或切换生产。

---

# H9 第三轮独立终审结论（H9Review3）

日期：2026-12-30  
结论：**H9 BLOCKED — 仍不可冻结候选**（无 P0；存在 P1 阻断）。

## 核验通过/如实
- `--phase H8` PASS、`--phase H9` 缺 candidate manifest exit 1、非法 phase exit 2；freeze tarball 路径相对 outDir；pack/归档不被 git ignore。
- retest-2 结果均含 toolNames/toolInputs/workflowInjected/assistantTextTail；账本 baseline 684 + detail 182 = observed 866、max 934、reconciled=true。
- 矩阵 14 PASS / 5 FAIL；盲审3 19 样本、5 硬失败、raw 7.63、归一化 8.04，unblinded 汇总与报告一致；5 个硬失败与 5 个 FAIL 对应。

## P1
1. `v320-production-smoke.mjs:34` TDZ（backupCreated 在 result 声明前）导致脚本必崩（本轮已修并静态检查）。
2. blind-review schema 与 manifest/verify 互斥：v3 样本只有 hardGates/failedGates 无 hardGatePassed；verify/manifest 要求 hardGatePassed，且未校验 gates 恰 7 键/样本数 19（本轮已修：verify/manifest 兼容 hardGates/gates，要求 G1–G7 全键全 true、failedGates 空、samples>=19；blind-review 仍为当前 5 失败，不应通过）。
3. retest-2 原始 agent/session 证据被 `.gitignore` 排除且未进入旧归档 tar（本轮已重新打包 runs-artifacts.tar.gz / archived-failure-evidence.tar.gz 覆盖 retest-2）。
4. retest-2 失败原因记录不准：实际为 `getaddrinfo ENOTFOUND opencode.ai`（common managed 75/80、native 4/4）与 `ENETUNREACH 192.168.200.72:8500`（last30days 19/19、0 tool_call），不是“provider 空响应/研究阶段超时”；本轮报告已修正，runner 增加 no-progress fail-fast。
5. strong coding red 断言不可观测根因是 fixture/check：初始 calc.js 无 multiply 且 test 静态 import 导致 SyntaxError/REPORT_MISSING，并非 implementer 提前修改实现（本轮已改动态 import fixture，未重跑）。

## P2
- merge TDZ/failure 丢失/capEnforced 硬编码（本轮已修 TDZ、failure 归一化、capEnforced 计算、completed 改名 noException）。
- 历史 ledger delta 107 仍不可逐条归属（已保留 budget-ledger-through-684.json + sha 说明）。
- verify 曾允许空 gates/18 样本/A27 缺 blind kind/独立复审子串匹配（本轮已收紧 19 样本、G1–G7 七键、A27 双证据、独立复审行首结论、ledger hash/算术校验）。
- CI 仍条件跳过 candidate manifest；报告口径已修正到 484/684/934 与 hardGates 字段。
- 下一步：验证 DNS/路由或授权可替代 provider；重跑 5 FAIL（尤其 common 80 + strong coding 63 + last30 19 + writing 16 的额度需求）；重做盲审与独立终审；当前剩余额度 68/934 不足，需追加预算或新 clean ledger 基线；在所有失败关闭、盲审 0 硬失败、verify H9 通过前不得 freeze/发布/生产。

---

# H9 第四轮独立终审结论（H9Review4）

日期：2026-12-30  
结论：**H9 BLOCKED**（P0 1 项，P1 7 项，P2 3 项）。主要发现：`v320-verify` blind-ledger NaN 误报（已修）；19/19 混用历史 bundle/definition（已由最终 bundle 全矩阵重跑修复）；common coding PASS 离线复验（已由最终 bundle 重跑修复）；历史 attempt 丢失与 archive/tar 覆盖（已改全局唯一归档并重打 tar）；host prompt 硬编码 calc.js（已改通用）；main guard 可被 task/bash 绕过（已扩展守卫）；盲审 path 可推导（rubric 明确 path 非盲）。

# H9 第五轮独立终审结论（H9Review5）

日期：2026-12-30  
结论：**H9 BLOCKED（无 P0；2 P1）**。确认最终 bundle `1627721c…` 全矩阵 19/19 provenance 一致、账本 2908/3034 reconciled、blind6 0 硬失败 9.37/10/10.0。P1-1：最终源码后的 typecheck/test/packed 证据缺失，H9 manifest 复用 H8 旧日志；P1-2：candidate 校验链未把矩阵绑定到 freeze bundle/tarball，provenance 字段缺失会跳过。P2：budgetLedger 校验位置错误、历史 attempt 缺口、报告口径、rubric path/G3 口径、main guard 无回归测、A27 阈值 18→19。

## H9Review5 P1/P2 修复（本轮完成）
- 已在最终源码/bundle 上重跑并保存 `h9-evidence/typecheck.log`、`tests.log`（235/0）、`build.log`、`test-packed.log`；bundle SHA 仍为 `1627721c…`。
- `v320-h9-manifest.mjs`：A01–A26 证据与 commands 改用新鲜 H9 日志；A27 阈值精确 19；candidate 增加 `bundleSha256`、`tarballBundleSha256`。
- `v320-freeze.mjs`：解包 tarball 计算 `package/bundle/index.js` 哈希，必须与工作区 bundle 一致，并记录 `bundle.tarballSha256`。
- `v320-verify.mjs`：`workflowBundle.sha256` 必填且 19 结果全部匹配；与 `candidate.bundleSha256`、`candidate-freeze.bundle.sha256/tarballSha256` 交叉校验；budgetLedger 校验移入 real-model 分支；19 场景精确要求；candidate 必须带合法 bundleSha。
- rubric/blind README：明确 model/tier 盲、execution path 非盲；G3 支持任务指定 HTML 路径（含 research-article.html）。
- 历史 attempt 丢失、684 基线、未 commit/freeze 在报告限制项与复审记录中如实列明。

# H9 第六轮独立终审结论（H9Review6）

日期：2026-12-30  
结论：**H9 BLOCKED（无 P0；2 P1）**。P1-1：verify 未把 real-model workflowBundle 与 candidate.bundleSha256 / candidate-freeze tarball 哈希交叉绑定；P1-2：H9 manifest 用新鲜日志替换掉 H8 A20–A23/A25/A26 专属证据。P2：blind 样本数未精确 19、ledger 未复算、freeze 字段校验不完整、command ok 硬编码。

## H9Review6 P1/P2 修复（本轮完成）
- `v320-verify.mjs`：real-model `workflowBundle.sha256` 必填且必须等于 `candidate.bundleSha256`；19 结果一致；从 ledger 文件复算 `observed=baseline+sum(attemptsDetail)` 并比对 requestBudget/reconciliation；blind 精确 19 样本且 sampleId=S01–S19；candidate-freeze 校验 bundle.sha256、bundle.tarballSha256、tarball.sha256、commit/version 与 candidate 全一致且字段必填；H9 `.log` 命令必须含 `exit_code=0`。
- `v320-h9-manifest.mjs`：新鲜日志与 remapped H8 证据合并去重（恢复 A20–A23/A25/A26 专属证据）；A27 样本精确 19 且 S01–S19；freshCommands 从日志 `exit_code=N` 读取 ok/exitCode。
- 重新生成带退出码的新鲜日志：typecheck/tests(235 pass 0 fail)/build/test:packed 均 `exit_code=0`，bundle SHA 仍 `1627721c…`；`verify --phase H8` exit 0。
- `/tmp` 干跑 candidate-manifest：143 证据项跨候选/freeze/tarball 绑定无 provenance blocker（仅 dry-run 假 commit/tarball 导致两条格式 blocker，真实冻结后消除）。

---

# H9 第七轮独立终审结论（H9Review7）

日期：2026-12-30  
结论：H9 ACCEPTED - OK TO FREEZE CANDIDATE

复核确认：H9Review6 的 P1-1（real-model provenance 与 candidate/freeze/tarball 绑定、ledger 复算、blind 19 S01–S19）已关闭；P1-2（H9 manifest 保留 H8 专属证据 + 新鲜日志 exit_code）已关闭；`verify --phase H8` exit 0；bundle `1627721c…`、19/19、blind6、2908/3034 一致。P2：independent-review 分支不可达、manifest 缺日志静默过滤已在本轮修复。无 P0/P1 阻断，允许进入 clean commit → freeze → candidate manifest → verify。
