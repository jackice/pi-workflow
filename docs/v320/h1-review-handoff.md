# H1 独立复审交接包

## Review Handoff

**目标**
- 验证 v3.2.0 H1 契约冻结包是否忠实覆盖设计/实施计划/TUI 规范，无高优先级契约缺口。
- 重点检查：N01–N10、模式/目标/epoch、能力/权限/质量分离、Gate/lease、YAML v3 与 ui.icon/review.inputs 冻结、Writing 3×2 六分支、artifact/receipt/evidence、projection v2 兼容、TUI tokens/15 fixtures/snapshots、UI01–UI15 与 A01–A28 映射、红测证据完整性。

**范围**
- Files:
  - `pi-workflow/docs/v320/contract.md`
  - `pi-workflow/docs/v320/h0-report.md`
  - `pi-workflow/docs/v320/h1-red-run.log`
  - `pi-workflow/docs/v320/h1-fixtures-run.log`
  - `pi-workflow/tests/contracts/v320-invariants.test.ts`
  - `pi-workflow/tests/contracts/v320-h1-fixtures.test.ts`
  - `pi-workflow/tests/fixtures/ui/v320/`（V01–V15 JSON、`.snap`、`tokens.json`）
  - `pi-workflow/scripts/v320-h1-fixtures.mjs`
- Tasks: H1 契约冻结与 red-first（H1-1..H1-6 当前已完成部分）
- Out of scope: H2 YAML/Registry 实现、H3 Host 改造、H7 真正渲染器、H8/H9 真机实装；未提交的 H0/H1 工作树不改历史提交。

**计划依据**
- Design: `dotfiles/docs/pi-workflow/pi-workflow-v3.2.0-declarative-quality-harness-design.md`
- Plan: `dotfiles/docs/pi-workflow/pi-workflow-v3.2.0-declarative-quality-harness-implementation-plan.md`（§4 H1、§11 矩阵、§12–13）
- TUI: `dotfiles/docs/pi-workflow/pi-workflow-v3.2.0-tui-design-specification.md`（§3–13）
- 全局约束：`AGENTS.md`、用户要求“继续补齐 H1 剩余契约、fixtures 和独立复审”。

**实现摘要**
- 已写 `docs/v320/contract.md`：冻结 N01–N10、状态机、Goal/target/risk/epoch、三分法、Gate/lease、YAML v3 及 `ui.icon`/`review.inputs` 扩展、Writing 六分支、artifact/receipt/evidence、预算、projection v2 订阅/快照兼容、TUI 状态/动作/快照、A01–A28 映射和限制记录。
- 已补 `scripts/v320-h1-fixtures.mjs` 生成：
  - 15 个 `tests/fixtures/ui/v320/v01..v15.json`（明确 `fixture:true`，含 width/height/theme/profile/focus/selection/collapsed/scroll/time、compiledPlan、journal、tasks/approvals）
  - 26 个 `.snap` 及对应 `.style.json`（含 V02 use/pin、V03 120/80/50/30/ascii30/160、V13 四个独立生命周期、V15 active/no-active/unavailable）
  - `tokens.json`（17 状态映射、8 identity icons、spacing/layout/sizes/ui.icon schema 冻结数据）
- 已新增 `tests/contracts/v320-h1-fixtures.test.ts`（fixtures/snapshots 冻结护栏）。
- 已新增 `tests/contracts/v320-invariants.test.ts`：9 项 H1 red-first 测试（1 pass / 8 预期 fail），复现 research Bash 被 guard 阻断、自然语言文件目标落 response、Document nonGit 触发 CHECK_MANIFEST_REQUIRED、非 Git baseline 抛错、run 缺 epoch/revision、writing 六分支缺独立 review/verify、ui.icon/review.inputs 未支持的 schema 缺口。
- 未修改生产配置，未发布，未调用付费模型。
- 明确未完成（不冒充完成）：H1-4 旧 journal 兼容专项测试与角色映射/Plan 语义快照、H1-5 独立视觉审核、H1-6 独立规格审查后的 ADR/snapshot 冻结；缺失部分需 reviewer 标出优先级。

**验证证据**
- Run: `node --test tests/contracts/v320-h1-fixtures.test.ts`
  - Result: PASS (2/2，日志 `docs/v320/h1-fixtures-run.log`)
- Run: `node --test tests/contracts/v320-invariants.test.ts`
  - Result: FAIL 预期 red（1 pass / 8 fail，日志 `docs/v320/h1-red-run.log`）
- Run: `npm run typecheck`
  - Result: PASS（在新增 fixtures 前的 H1 测试文件上；fixtures 脚本为纯 JS，不涉及 TS 类型）
- Run: `node scripts/v320-h0.mjs` + `node scripts/v320-h0-local-task.mjs`
  - Result: PASS（H0 证据见 `docs/v320/h0/`）
- Remaining risks:
  - `.snap` 当前是设计基准冻结字符快照，H7 渲染器必须逐字符匹配；若实现需调整布局应按规范先 ADR/更新设计，不能 bulk update。
  - H1-4/H1-5 独立审查项尚未全部闭环。

**产出要求**
- 只读复审；按 P0/P1/P2 输出发现，给出文件/行号/证据与修复建议；不要修改文件。
