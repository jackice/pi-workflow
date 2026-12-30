# Pi Workflow v3.2.0 — H5 独立复审记录

日期：2026-12-29  
复审者：OMP `reviewer`（只读，两轮复审；首次网络失败后重试）  
最终结论：**H5 ACCEPTED — OK TO ENTER H6**（无 P0、无 P1 阻断项）

## 复审范围

- 依据：`../dotfiles/docs/pi-workflow/pi-workflow-v3.2.0-declarative-quality-harness-implementation-plan.md` §8 H5-1..H5-4、§13 Gate A04/A09–A12/A15/A19；Design §5/§6；`docs/v320/contract.md` §6/§7/§8；`docs/v320/h1-receipt-signature.md`。
- 实现：`src/workflow/engine.ts`、`host.ts`、`check-runner.ts`、`scope.ts`；测试 `tests/integration/v320-task-receipts.test.ts`、`tests/e2e/workflows.test.ts`、`tests/e2e/complex.test.ts`。
- 交接包：`docs/v320/h5-review-handoff.md`；实现报告：`docs/v320/h5-report.md`。

## 复审轮次与关闭情况

| 轮次 | 结论 | P1/P2 问题 | 处理 |
|---|---|---|---|
| 首轮 | NOT ACCEPTED | 2 P1 + 6 P2 | 修复 reviewContext 易变 check 输出/report digest 导致 serial-sdd FINAL_REVIEW_SNAPSHOT_DRIFT；修复 review 预算耗尽/producer 无限循环与 invokeAgent 不扣预算；严格 runtime 回执字段、TaskBinding 恢复回填、双 pass 同快照、report/全 env secret 脱敏、INVALID_REQUEST/畸形结果 fatal、runtime 身份校验 |
| 第二轮 | **ACCEPTED** | 0 P0 / 0 P1；4 项非阻断 P2 | 确认首轮 P1/P2 关闭；P2 建议在 H6 前修复 |

## 最终验证证据（第二轮复审核对）

- `docs/v320/h5-evidence/h5.log`：`tests/integration/v320-task-receipts.test.ts` **8 pass / 0 fail**
- `docs/v320/h5-evidence/workflows.log`：`tests/e2e/workflows.test.ts` **14 pass / 0 fail**
- `docs/v320/h5-evidence/complex.log`：`tests/e2e/complex.test.ts` **5 pass / 0 fail**
- `docs/v320/h5-evidence/regression.log`：除 `v320-invariants` 外 **200 pass / 0 fail**
- `docs/v320/h5-evidence/h4.log`：H4 单测 **10 pass / 0 fail**
- `docs/v320/h5-evidence/typecheck.log`：exit 0

## 非阻断 P2（已在 H5 收口前修复）

1. check report 路径按 check.cwd + report.path POSIX 归一化（`checkReportPath`），并用于 excludePaths/changedPathsFrom。
2. 非 Git baseline 应用 excludePaths（保持 H4 全树语义并排除 report 文件）。
3. `reviewContext` 对旧 CheckRecord 缺 `commandDigest` 做兼容，避免旧 run 恢复时 canonical JSON 异常。
4. `changeset@taskId` 的 effectiveTarget/targetRef 纳入 reviewPackageDigest/snapshotDigest，区分同 snapshot 不同任务；Host reviewer prompt 改用稳定 check 字段（不再输出 stdoutHash/stderrHash）。

## 其他非阻断限制

- serial-sdd 独立任务仍保守串行；TDD 例外未实现；engine 主动 cancel/对账 in-flight Task 留给 H6；真实 Pi/pi-subagents packed 生命周期留 H8；H6 epoch/revision 仍未实现（`v320-invariants` red）。
