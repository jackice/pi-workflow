# Pi Workflow v3.2.0 — H9 多模型真实质检、盲审与候选实施报告

日期：2026-12-30  
状态：**19/19 PASS（最终 bundle 全矩阵）· 盲审 v6 0 硬失败 · H9Review5 的 P1 已修复，待最终 ACK**。  
预算：`observed=2908 / max=3034`，`baselineObserved=684`，`ledgerDetailMessages=2224`，`reconciled=true`，剩余 126。未 commit/freeze/publish，生产保持 3.1.2。

## 1. 最终矩阵（同 bundle 19/19）

最终 bundle SHA-256：`1627721c5a553d877f6d726b86d9596be7125a834772253621c5952bbedaec36`。全部 19 场景在 final-1/2/3 重跑，`real-model.json` 19 PASS / 0 FAIL，所有结果 `workflowBundleSha256` 与该 bundle 完全一致。

- 模型：弱 `zkdn-ds-proxy/deepseek-v4.1-flash`；常用 `opencode-go/gpt-6-luna`；强 `gpt5-proxy/gpt-6.1-sol`。provider 失败/中途中止记录保留在 `provider-failover.json` 与 ledger attemptsDetail。
- 场景：HTML Writing Native/Managed ×3、complex Coding Native/Managed ×3、Investigation Native/Managed ×3、extra 真实 last30days/Surf 写作；含 2 次真实 last30days/Surf 执行、final-review、approval、retained worktree 交付验证。
- 关键结果：weak/common/strong coding managed PASS；writing managed 3/3 PASS；last30days PASS；investigation 6/6、native coding 3/3、writing native 3/3。

## 2. 盲审 v6

`H9BlindReview6`：19 随机匿名样本，**0 硬门禁失败**；raw 均分 9.37/10，归一化 10.0/10；逐样本 G1–G7/failedGates=[]/适用维度/理由完整；`blind-review.json` v6、`blind-unblinded.json` v6；rubric 明确 model/tier 盲、execution path 非盲（G6 需运行证据）。

## 3. 最终源码验证（新鲜日志）

在最终源码/bundle 上重新执行并保存 H9 证据日志：
- `typecheck.log`：exit 0。
- `tests.log`：235 pass / 0 fail。
- `build.log`：exit 0，bundle SHA-256 `1627721c…`。
- `test-packed.log`：exit 0。
- `v320-verify --phase H8`：exit 0；`--phase H9`：exit 1（无 candidate manifest/未冻结，按预期拒绝）。

## 4. 关键修复（最终）

- `host.ts`：stage prompt shape 传递；writing simple/standard `final-review`；last30days HTML5 目标；planner 固定测试/fixture 与 red-green 单任务分配；reviewer plan/task 不因 integration 执行时点误判；finding severity 小写；delegated code stage main 写守卫覆盖 write/edit/hashline/apply_edit/task/bash；managed code 检查在 `finalRun.root` retained worktree。
- runner：per-result `workflowBundleSha256`、持久 budget ledger/attemptsDetail、attempt 全局唯一归档、runSummary root/worktree/definitionDigest、budget fail-fast；managed worktree 交付验证。
- verify/manifest/freeze：`--phase H9` 强校验；A01–A28 严格 PASS；19 场景精确集合；real-model failed=0/逐结果 passed/bundle provenance 与候选 bundleSha 绑定；blind 逐样本 G1–G7/19 样本；ledger hash/算术；production smoke 必需 checks；freeze 校验 tarball 内 bundle 与工作区 bundle 一致并记录 `tarballSha256`；H9 manifest 使用新鲜 H9 验证日志而非 H8 旧日志。
- 归档：`runs-artifacts.tar.gz`（7.0M，含最终 run/worktree/session/reevaluation）、`archived-failure-evidence.tar.gz`（历史归档）。

## 5. 历史限制（不阻断最终 bundle 结论，须如实保留）

- 早期失败 attempt 中部分原始 result/session 因归档命名覆盖丢失（ledger 有 attempt detail；无法逐条恢复原始文件）。
- 684 基线前账本无法逐 attempt 重建（`budget-ledger-through-684.json` 归档）；最终 bundle 19 个结果均有原始运行、worktree 与账本 detail。
- 最终 bundle 运行时间晚于所有历史失败；当前 `real-model.json` 只含最终 bundle 的 19 个 PASS 结果。
- 未 commit/freeze/publish，生产 3.1.2；candidate-freeze/candidate-manifest 需在 clean commit 后生成并验证。

## 6. 独立复审记录

`docs/v320/h9-evidence/independent-review.md` 汇总 H9Review1–5；H9Review5 无 P0，P1-1（新鲜验证日志/H9 manifest 复用 H8 旧日志）与 P1-2（候选 bundle/tarball provenance 绑定）已修复；P2（budgetLedger 校验位置、历史 attempt 缺口、报告口径、rubric path/G3 口径、A27 阈值 18→19）已处理或在报告中如实列明。待最终 ACK 后进入 clean commit → freeze → candidate manifest → `verify --phase H9`。

## 7. H9Review6 P1 修复（补充）

- `v320-verify.mjs`：real-model bundle 与 candidate.bundleSha256 强制相等；candidate-freeze 的 bundle.sha256/bundle.tarballSha256/tarball.sha256/commit/version 与 candidate 交叉校验且必填；ledger 文件复算；blind 精确 19 且 S01–S19；H9 日志必须含 `exit_code=0`。
- `v320-h9-manifest.mjs`：新鲜日志与 H8 专属证据合并（保留 A20–A23/A25/A26 证据）；A27 精确 19 样本；commands exitCode 从日志读取。
- 新鲜日志（含 `exit_code=0`）：typecheck、tests 235 pass/0 fail、build、test:packed；bundle SHA `1627721c…` 不变；verify H8 exit 0。`/tmp` 干跑 manifest 143 证据项无 provenance blocker。
