# Pi Workflow v3.1.1 — H4/H5 实施进展报告

状态：**H4/H5 核心实现与本地回归完成，待独立 Reviewer 收口；H6/H7 仍待推进。**

## H4 Goal 契约

### 实现
- `ManagedRun` 增加可选 `goalRevision`（create 初始 1），`goal` 可随用户 revision 更新。
- 验收 ID 约束（`src/workflow/engine.ts`）：
  - requirements：acceptance 必须非空、字符串、trim 后唯一，否则 G5/artifact 路径拒绝。
  - spec：acceptance 非空唯一，且必须与 requirements 的稳定 ID 集合一致；缺 ID/未知 ID 明确拒绝。
  - plan：每个 task acceptance 为合法字符串数组；plan 的 task acceptance 并集必须覆盖全部 requirements ID，否则 `ACCEPTANCE_UNCOVERED:<id>`。
  - 完成谓词在 finalize 前再次检查 requirements acceptance 被 plan 覆盖。
- 用户变更目标：`WorkflowEngine.reviseGoal(run, {goal, reason})`：
  - 拒绝 completed/cancelled run（`GOAL_REVISION_NOT_ALLOWED`）。
  - 递增 `goalRevision`，更新 goal，清空 artifacts/checkRecords/reviews/rejectedReviewAttempts/approvals/taskBindings，重置 cursor 到首阶段并重新 `advance`，使旧审批与受影响证据失效。
- Host 用户命令 `/workflow revise <new goal>`：仅用户命令，不接受模型 `workflow` 工具调用；更新 active run 并输出 revision。

### 测试
- `tests/e2e/goal.test.ts`
  - `[H4/Q10]` 缺 acceptance、重复 ID、spec 未知/缺 ID、plan 未覆盖 acceptance 均拒绝；模型不能通过 artifact 自报完成。
  - `[H4/Q11]` 用户 goal revision 清除旧审批/证据并重置首阶段；completed run 拒绝 revision。
  - `[H4/Q11]` `/workflow revise` 用户命令更新 run goalRevision=2。

## H5 质量门禁

### 已确认门禁
- Red 必须：进程真实结束、预期 red exit、报告新鲜且非空、唯一 expected case 为 failed 且 message 含 expectedFailure；环境错误/skip/xfail/空报告/陈旧报告/弱化断言不计 PASS。
- Green 必须：退出码通过；报告契约存在时报告新鲜非空、expectedCase 通过、无 failed/error/xfail。
- Review：`pass` 不能与 critical/high finding 或失败维度共存；code review 要求 spec/quality 两维；document 允许 quality not_applicable；旧 packageDigest 拒绝；fresh repair review 由 engine 强制。
- 恢复：现有 journal/inflight/reconcile/reload 测试保持；模型切换/compaction 目标/审批保留由 run journal + host reload 约束覆盖。

### 新增测试
- `tests/unit/quality-gates.test.ts`
  - `[H5/Q12]` 零测试/空报告、skip、stale、错误断言失败不计 PASS；合法 green 通过。
  - `[H5/Q13]` 伪 PASS + high/critical finding 或 spec fail 被 `VERDICT_CONTRADICTION` 拒绝。
- 既有覆盖保留：`tests/e2e/simple.test.ts`（Red 未观测、missing reviewer、scope 违规、review failure repair、fresh review、digest mismatch）、`tests/integration/recovery.test.ts`（crash/reconcile/inflight）、`tests/e2e/integrations.test.ts`（reload/compaction 恢复）。

## 本轮本地验证

- `npm run typecheck`：PASS
- `npm test`：106/106 PASS（新增 goal 3 + quality-gates 2）

## 未完成 / H6-H7 下一步

- **H6**：Writing §6.2 的 research/outline/结构化研究/证据不足回研究尚未改写 `workflows/writing.yaml`；N01–N10 映射已有测试/探针，但缺少完整 packed 全变体分母与 performance/UI/cleanup 全量证据；`H6/M?` 需逐项补齐。
- **H7**：尚未冻结 v3.1.1 candidate；现有 `scripts/validate.mjs` 仍冻结旧“8 definitions”基线与 T01–T20 分母，需要按七 managed 定义及 Q01–Q20/N01–N10 新分母更新/冻结；真实模型授权、独立终审、candidate/production validator 尚未运行。
- 独立 Reviewer 尚未对 H4/H5 收口做只读审查；本轮为实施进展。
