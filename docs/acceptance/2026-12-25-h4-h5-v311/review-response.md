# H4/H5 首轮审查 findings 修复回复

首轮评审：`agent://H4H5Review`，结论 BLOCKED（P0 无；P1-1..P1-4、P2-1..P2-6）。
本轮已逐项核实并修复，等待复审。

| Finding | 核实 | 修复 |
|---|---|---|
| P1-1 reviseGoal 绕过 inflight | 成立：已有 recover blocked+inflight 路径与 host activeRun 可达 | `engine.ts:770` 在 revise 变更/lease reconcile 前检查 `run.inflight` 返回 blocked `GOAL_REVISION_RECONCILE_REQUIRED`；`goal.test.ts` inflight/pendingLease/cancelled 负例 |
| P1-2 greenPassed 放行其他 skipped | 成立：expectedCase 分支只看 matched | `check-report.ts:240` 拒绝任何 `status !== 'passed'`；`quality-gates.test.ts` 混合 skipped/error/xfail 测试 |
| P1-3 Red→Green 弱化断言 | 成立：Red 无输入基线、inline 无 binding | `engine.ts:425-427,454` 记录 Red inputDigests，Green 前比对并返回 `REGRESSION_INPUT_CHANGED`，inline/serial 回 red；`engine.ts:875-876` finalize drift；`simple.test.ts` 负例；`complex.test.ts`/`workflows.test.ts` fixture 改为实现文件驱动 |
| P1-4 compaction/reload 无上下文注入 | 成立：host active prompt 仅 stagePrompt，buildContextSummary 未使用 | `projection.ts:134-144` 输出 bounded goal/acceptance/evidence/findings；`host.ts:564` 注入；`integrations.test.ts` T13/Q14、`projection.test.ts` 测试 |
| P2-1 review-input 快照漂移 | 成立：finalize 仅查 changeset | `engine.ts:551` `reviewMatchesSnapshot` 校验 target artifact/snapshot；finalize `1275-1284` 绑定最后 review stage，readonly report 漂移返回 `FINAL_REVIEW_SNAPSHOT_DRIFT`；`readonly.test.ts` 负例 |
| P2-2 acceptance trim 不一致 | 成立：parsePlanTasks 丢弃 trim 返回值 | `parsePlanTasks` 归一化并 `validateArtifact` 返回 normalized plan tasks；`goal.test.ts` 带空白正例与重复负例 |
| P2-3 无 plan/Writing acceptance 跳过 | 部分成立：spec 未作为 canonical，无 plan 静默 | `engine.ts:689-694` spec fallback；finalize `1260-1268` 无 plan 且存在 plan stage 拒绝 `PLAN_ARTIFACT_MISSING`，无 plan simple 变体采用预定义 N/A 规则；`workflows.test.ts` spec→plan 覆盖测试 |
| P2-4 fresh:false 未记 rejected attempt | 成立：先 push reviews 后返回 | `engine.ts:529` 先 `recordRejectedReview(...'REVIEW_NOT_FRESH')` 再返回，不写 accepted review；`simple.test.ts` 测试复用拒绝 |
| P2-5 host revise 伪报成功/ reload blocked 不可达 | 成立 | `host.ts:742-753` 查找本 session 最近非终态 run；blocked 时 error notify 并 return；`goal.test.ts` completed 拒绝/reload blocked 测试 |
| P2-6 负例/报告不一致 | 成立 | 补齐 goal/simple/readonly/integrations/workflows/quality-gates/projection 负例并更新 `H4-H5-report.md` 声明 |

最新验证：`npm run typecheck` PASS；`npm test` 121/121 PASS；`npm run build` PASS；bundle `c4c70d73be1cc03ac8064cf8dd21b2b491fc744ba3e58d0246c566b7b82dc497`。
