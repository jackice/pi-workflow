# Pi Workflow v3.2.0 — H4 独立复审记录

日期：2026-12-29  
复审者：OMP `reviewer`（只读，五轮复审）  
最终结论：**H4 ACCEPTED — OK TO ENTER H5**（无 P0、无 P1 阻断项）

## 复审范围

- 依据：`../dotfiles/docs/pi-workflow/pi-workflow-v3.2.0-declarative-quality-harness-implementation-plan.md` §7 H4、§11 Gate A10–A15/A18；Design §5/§6.1/§11；`docs/v320/contract.md`。
- 实现：`src/workflow/workspace-baseline.ts`、`document-validator.ts`、`delivery-receipt.ts`、`scope.ts`、`schema.ts`、`engine.ts`、`host.ts`；测试 `tests/unit/v320-h4.test.ts`、`tests/e2e/workflows.test.ts` 等。
- 交接包：`docs/v320/h4-review-handoff.md`；实现报告：`docs/v320/h4-report.md`。

## 复审轮次与关闭情况

| 轮次 | 结论 | P1/P2 问题 | 处理 |
|---|---|---|---|
| 首轮 | NOT ACCEPTED | 5 P1 + 4 P2 | 修复 Git dirty 基线、symlink alias/dangling、严格内容一致、response 持久化 finalizing/Host 绑定、report 诚实回执、HTML 可选闭合与 schema inline |
| 第二轮 | NOT ACCEPTED | 4 P1 + 多项 P2 | 修复 Host code requestedPaths 误伤、两级 symlink 链、code/worktree entries 回归、非 textual 格式内容对账；补 ignored、空 Git、HTML5/重启回归 |
| 第三轮 | NOT ACCEPTED | 2 P1 + 6 P2 | 修复 polish 提前写豁免、response finalizing 漂移、HTML5 隐式闭合/内联子节点/noscript、entryPaths/captureWorkspaceDelta、requestedPaths 归一、blocked+finalize recover |
| 第四轮 | NOT ACCEPTED | 1 P1 + 4 P2 | 修复 Host message_end 同消息正文+副作用 toolCall 绕过、恢复 finalizing prompt 缺正文、HTML 显式闭合 off-by-one/html/head/body 可选闭合、response 全树 entries |
| 第五轮 | **ACCEPTED** | 0 P0 / 0 P1；3 项非阻断 P2 | 确认 P1 与已声明 P2 关闭，进入 H5 |

## 最终验证证据（第五轮复审核对）

- `docs/v320/h4-evidence/h4.log`：`tests/unit/v320-h4.test.ts` **10 pass / 0 fail**
- `docs/v320/h4-evidence/regression.log`：全部测试除 `v320-invariants` red baseline **192 pass / 0 fail**
- `docs/v320/h4-evidence/typecheck.log`：exit 0
- `docs/v320/h4-evidence/red-baseline.log`：`v320-invariants.test.ts` **8 pass / 1 fail**（剩余 H6 epoch/revision identity）
- 复审独立运行单文件 `node --test tests/unit/v320-h4.test.ts`：10 pass / 0 fail，与 h4.log 一致。

## 非阻断 P2（留给 H5/H6）

1. document `project-file` 范围外 ignored 文件写入仍不在 scoped entries 内（response target 已全树 entries 覆盖）。
2. finalize/recover 对 project-file 尚未在恢复时重跑 delivery receipt 校验（entries/digest 盲区）。
3. 第四次复审 `'**'` 全树修复缺少范围外 ignored 文件的直接区分性回归；代码与只读探针已确认行为。

## 其他非阻断限制

- 非 Git/`**` 全树 baseline 每次阶段边界全量扫描存在性能成本。
- report 自定义无 report/document 产物 fallback 仅校验 artifact digest；真实 Pi messageRef 在无 id/entryId 时回退 getLeafId/session 引用。
- simple/standard polish 改稿后未复审会 `FINAL_COPY_UNREVIEWED` 阻断；Host 重启验证为进程内重建 handler 模拟。
