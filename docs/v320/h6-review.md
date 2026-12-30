# H6 独立复审结论

日期：2026-12-29  
结论：**H6 ACCEPTED — OK TO ENTER H7**（无 P0/P1 阻断；小 P2 已收口）

## 复审轮次
- 首轮：4 个 P1（target/scope/requestedPaths revision、baseline 重建、历史 artifact 复用、inflight advance/submit 阻断）及 4 个 P2。
- 第二轮：1 个 P1（复用跳过 approval stage）+ 若干 P2。
- 第三轮（`H6ReReview2`）：确认 P1 关闭、证据一致，给出 `H6 ACCEPTED — OK TO ENTER H7`；建议顺手收口 P2-1/P2-2/P2-5。

## 已收口小 P2（本文件更新后复验）
- Host no-op revise 不再覆盖 stagePrompt。
- Host revise preauth 使用 `normalizeAllowedPattern` 归一化 scope，与 create 一致。
- engine.reviseGoal 直接调用时 requestedPaths 越界返回 `GOAL_REVISION_PATH_OUTSIDE_ROOT`。
- approval 复用回归补断言 `cursor.stageId === 'polish'`，锁定批准后跳过已复用 draft。

## 非阻断限制
- response→project-file 首次变化全量重跑；仅历史精确快照复用。
- revision 后 `goalSnapshot.intent`/`planDigest`/`g0Receipt` 未刷新（当前无运行时门禁消费）。
- 活动态 `/workflow target` 未进入 revision；workspace-intents 启动恢复对账、revision prepare/commit 二分崩溃夹具、Host running+inflight 独立回归未补。
- inflight 崩溃后无自动 reconcile 清除入口，保持 blocked 与 formal-action guard。
- 真实 Pi 跨进程 fork/compaction 由 H7/H8 验证。

## 验证
- `h6.log`：8 pass / 0 fail
- `invariants.log`：9 pass / 0 fail
- `goal.log`：12 pass / 0 fail
- `regression.log`：全量 217 pass / 0 fail
- `typecheck.log`：exit 0
