# H4/H5 独立审查第二轮交接包

## Review Handoff

**目标**
- 对首轮 H4/H5 独立审查的 P1/P2 修复做只读复审，确认是否可收口 H4 Goal 契约与 H5 质量门禁。

**范围**
- 源码：`src/workflow/engine.ts`、`src/workflow/check-report.ts`、`src/workflow/host.ts`、`src/workflow/projection.ts`
- 测试：`tests/e2e/goal.test.ts`、`tests/e2e/simple.test.ts`、`tests/e2e/readonly.test.ts`、`tests/e2e/integrations.test.ts`、`tests/e2e/workflows.test.ts`、`tests/e2e/complex.test.ts`、`tests/unit/quality-gates.test.ts`、`tests/unit/projection.test.ts`
- 报告：`docs/acceptance/2026-12-25-h4-h5-v311/H4-H5-report.md`、`review-response.md`
- 首轮审查：`agent://H4H5Review`（BLOCKED，4 P1 + 6 P2）；本轮重点逐项核验修复是否闭合。

**计划依据**
- `dotfiles/docs/pi-workflow/pi-workflow-v3.1.1-final-implementation-baseline.md` §5/§7/§8/§9/§10：G0–G5、Q10–Q14、T07/T08/T10–T13、compaction/模型切换、Red/Green RegressionBinding、ReviewPackage 快照绑定、acceptance ID 覆盖与 N/A 规则。

**首轮 findings 与修复摘要**
- P1-1：`reviseGoal` 先拒绝 `run.inflight`（`GOAL_REVISION_RECONCILE_REQUIRED`），不先 reconcile 释放 lease；新增 inflight/pendingLease/cancelled 负例。
- P1-2：`greenPassed` 拒绝任何非 passed case（含额外 skipped/error/xfail）；新增混合 skipped 测试。
- P1-3：Red 接受时持久化 check 输入 digest，Green 前比较并拒绝 `REGRESSION_INPUT_CHANGED`，inline/serial 都回 red；finalize 再检查 drift；新增测试与 fixture 改为实现文件驱动。
- P1-4：`buildContextSummary` 注入 bounded goal/acceptance/evidence/pending findings，host active prompt 使用；新增 compaction/reload/模型切换测试。
- P2-1：finalize 以最后一个 review stage 绑定最终 snapshot（changeset 与 review-input/artifact target）；readonly report 漂移阻断；新增 review-input 漂移负例。
- P2-2：plan acceptance trim 归一化并持久化归一化内容；新增带空白 ID 正例/重复负例。
- P2-3：无 requirements 时 spec.acceptance 作为 canonical；Writing complex project-file 可校验 plan 覆盖；无 plan 且存在 plan stage 时拒绝 `PLAN_ARTIFACT_MISSING`；无 plan 的 simple 变体采用预定义 N/A 规则；新增 spec→plan 覆盖测试。
- P2-4：fresh:false 记录 rejected attempt 并禁止复用；新增测试。
- P2-5：host revise 检查 blocked 返回错误通知不伪报成功；reload 后普通 blocked run 可被 revise 入口找到；新增测试。
- P2-6：补齐负例/精确断言/报告声明修正。

**实现摘要**
- 修改见 `git diff -- src/workflow tests/e2e tests/unit`（当前工作区未提交；包含前轮 H6/H7 未提交证据文件，与本次 H4/H5 修复分开看）。
- 未修改：`review-schema.ts` 既有校验（首轮已核验通过）；无非相关重构。

**验证证据**
- `npm run typecheck`：PASS
- `npm test`：**121/121 PASS**（0 fail）
- `npm run build`：PASS；bundle SHA-256 `c4c70d73be1cc03ac8064cf8dd21b2b491fc744ba3e58d0246c566b7b82dc497`
- 目标测试：goal 7/7、integrations 8/8、readonly 4/4、workflows 13/13、simple/quality-gates/projection 全部 PASS。

**复审要求**
- 只读，不修改文件。
- 逐项核验首轮 P1-1..P2-6 是否真正闭合；输出 PASS/BLOCKED、剩余 P0/P1/P2 findings（file:line、证据、影响、建议）和已核验项。若无阻塞 findings，明确说明 H4/H5 独立审查可收口。
