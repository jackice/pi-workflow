# H1 最终独立复审交接包

## Review Handoff

**目标**
- 只读复审 v3.2.0 H1 契约冻结包是否已关闭首轮 review 的 P0/P1 及 `h1-evidence-map.md` 全部缺口。
- 验证 H1-1..H1-6 证据链、fixtures/snapshots、manifest 哈希、性能阈值冻结、ADR，并判定是否可以 **freeze H1 / 进入 H2**。
- 重点 adversarial 尝试：是否仍有高优先级契约矛盾、假 PASS、未映射验收、fixture/实现漂移、未声明范围、红测/基线混淆、性能阈值放宽、旧 journal 伪转换风险。

**范围**
- Docs:
  - `pi-workflow/docs/v320/contract.md`
  - `pi-workflow/docs/v320/h1-evidence-map.md`
  - `pi-workflow/docs/v320/h1-review.md`（首轮）
  - `pi-workflow/docs/v320/h1-rereview-handoff.md`（本文件）
  - `pi-workflow/docs/v320/h1-rereview.md`（当前为待复审占位，复审后应更新）
  - `pi-workflow/docs/v320/h1-receipt-signature.md`
  - `pi-workflow/docs/v320/h1-scenario-matrix.md`
  - `pi-workflow/docs/v320/performance-budget-v320.json`
  - `pi-workflow/docs/v320/adr/0001-h1-contract-freeze.md`
  - `pi-workflow/docs/v320/h1-evidence-manifest.json`
  - `pi-workflow/docs/v320/h0-report.md` 及 `docs/v320/h0/` 相关 H0 真实证据
- Code/tests/fixtures:
  - `pi-workflow/src/workflow/engine.ts`（`legacyRunProblem` / `recover` 兼容阻断）
  - `pi-workflow/tests/contracts/v320-invariants.test.ts`（9 项：1 pass / 8 red baseline）
  - `pi-workflow/tests/contracts/v320-h1-contract.test.ts`（10/10 pass）
  - `pi-workflow/tests/contracts/v320-h1-fixtures.test.ts`（3/3 pass）
  - `pi-workflow/tests/contracts/v320-h1-manifest.test.ts`（3/3 pass）
  - `pi-workflow/scripts/v320-h1-fixtures.mjs`、`scripts/v320-h1-manifest.mjs`
  - `pi-workflow/tests/fixtures/ui/v320/`（V01–V15 JSON、tokens、26 `.snap` + 26 `.style.json`）
  - `pi-workflow/docs/v320/h1-evidence/*.log`
- Out of scope: 不实施 H2–H9 功能；不改上游 Pi；不要求生产/发布/付费模型；不改已冻结 snapshot（除非发现 P0/P1 并按 ADR 说明）。

**计划依据**
- Design: `/Users/jackice/dev/src/github.com/jackice/dotfiles/docs/pi-workflow/pi-workflow-v3.2.0-declarative-quality-harness-design.md`
- Plan: `/Users/jackice/dev/src/github.com/jackice/dotfiles/docs/pi-workflow/pi-workflow-v3.2.0-declarative-quality-harness-implementation-plan.md` §4（H1-1..H1-6）
- TUI: `/Users/jackice/dev/src/github.com/jackice/dotfiles/docs/pi-workflow/pi-workflow-v3.2.0-tui-design-specification.md` §3–13
- 用户要求：“关闭 h1-evidence-map.md 中缺口与 H1-4/H1-5/H1-6 项，再重新独立复审冻结 H1。”

**实现摘要（本轮关闭项）**
- H1-4：新增 `tests/contracts/v320-h1-contract.test.ts` 固定 loader 优先级/trust/热编辑 snapshot/无效不 fallback、旧 v1 journal 读取与不可安全恢复 active run 在 engine/Host session_start/recover 显式 blocked（`LEGACY_RUN_EXPLICIT_RESTART_REQUIRED`，terminal 不变、malformed 不持久化）、custom role/main reviewer/verifier 拒绝、Plan read-only 不创建 run、same-batch select/submit barrier、goal revision 清空旧证据并拒绝 inflight；新增 `h1-receipt-signature.md` 冻结实际 Pi RPC/业务 receipt 规则；FlowV320 与 TUI §10 对齐。
- H1-5：新增 `h1-scenario-matrix.md`（R01–R09、A01–A28、UI01–UI15 阶段分母）、`performance-budget-v320.json`（保留全部旧阈值 + v320 新阈值；新指标标记 provisional_pending_H8_measurement）、`scripts/v320-h1-manifest.mjs` + `h1-evidence-manifest.json`（以 manifest 实际 artifacts 为准，含 commands 日志、A 阶段与 contract 对齐映射、artifact 哈希）与 `v320-h1-manifest.test.ts`。
- H1-6：新增 `adr/0001-h1-contract-freeze.md`；更新 `contract.md`/`h1-evidence-map.md`；fixtures/snapshots 维持 V01–V15、26 snap + 26 style、tokens；生成器导入了无副作用纯 render，snapshot 与语义 style spans 由参考 render path 生成并逐文件/逐 span 校验（V07 精确宽度/边框、V08 去重、V06/V10 tone 等）；`engine.ts`/`host.ts` legacy 路径不会崩溃或伪转换。
- 第三轮 review 修复（针对第二轮 P1-1/P2-1..P2-5）：
  - `styleRows` 仅真实边框行结构字符标 frame；普通文本 `-`/`|`/`+`、HUD 连接符不标 frame；测试断言 non-box 行无 frame span，零副作用哈希整个 fixtures 目录，FlowV320 字段按对应契约行校验；
  - Host legacy：`latestUnresolvedRun` 返回目录 id、跳过已 blocked legacy 和跨 session；terminal legacy recover 按 completed/cancelled 提示；新增 terminal/cross-session Host 测试；
  - manifest 纳入 h0-05-summary/h1-rereview，显式 excludedSelfReferential 标注 regression.log/manifest.log，requirements evidence 必须在 artifacts 或明确排除清单；新增 h1-regression selfCheck 声明；
  - contract `ready` 映射改为 `waiting`（或实际 G0 `awaiting-authorization`）；external deny 测试明确命名为 H0 证据快照校验；performance 新阈值标记 provisional_pending_H8_measurement。
- 第二轮 review 修复：
  - `v320-h1-fixtures.mjs` 的导入不再执行生成/删除（纯 reference render）；`v320-h1-fixtures.test.ts` 通过子进程 import 校验零副作用，逐 snapshot 与逐 style span 比对，V07 每行精确 120 cell、正确 `├/┬/┤` 边框，V08 无重复 Implement，V06/V10 glyph tone 为 warning/error，V07 selected/running span 正确。
  - `engine.ts`/`host.ts` legacy 路径：v1 journal 可读；不安全 active legacy run 在 engine.recover、Host session_start、`/workflow recover` 均显式 blocked/new-start，不崩溃、不伪转换；legacy completed/cancelled 保持终态；malformed/missing-id 不持久化。
  - `contract.md` FlowV320/FlowNodeView 已与 TUI §10 字段和 17 状态对齐，并新增 `flow-v320-contract.json` + 契约测试；manifest A01–A28 phase 与 contract 表格逐项对齐；自校验命令标注 selfCheck 避免 manifest 自引用哈希；performance 新阈值标记 provisional_pending_H8_measurement。
- 首轮 review P0/P1 修复状态见 `h1-review.md`；未实现项明确列在各文档，不冒充 H2–H9 完成。

**最终结论**
- 第三轮独立复审：**P0 = 0，P1 = 0，`H1 CONTRACT FROZEN — OK TO ENTER H2`**（见 `docs/v320/h1-rereview.md`）。

**验证证据**
- `node --test tests/contracts/v320-h1-contract.test.ts`：10 pass / 0 fail（`h1-evidence/contract.log`）
- `node --test tests/contracts/v320-h1-fixtures.test.ts`：3 pass / 0 fail（`h1-evidence/fixtures.log`）
- `node --test tests/contracts/v320-h1-manifest.test.ts`：3 pass / 0 fail（manifest 重新生成后校验；自校验 log 显式标注 selfCheck，不纳入 artifacts 避免哈希循环）
- `node --test tests/contracts/v320-invariants.test.ts`：1 pass / 8 fail（H1 red baseline 预期，非通过证据；`h1-evidence/red.log`）
- 既有基线日志：simple 13/0、complex 5/0、goal 12/0、guard 11/0、routing 19/0、registry 1/0、agent-binding 3/0、performance-budget 1/0（`h1-evidence/*.log`）
- `npm run typecheck`：exit 0（`h1-evidence/typecheck.log`）
- H0 真实证据：`docs/v320/h0/`（H0-02 use-writing、H0-03 local Task、H0-04 TUI deny/approve + lease、H0-06 fork/clone/compact、H0-07 active TUI widget/overlay、H0-09 nonGit/scope、H0-10 refs）
- Remaining known limits: H0-03 local fixture follow_up schema failure 记录但未伪造；H0-05 真实网络研究留 H9；H0-07 resize/stream/focus/100 cycles 留 H7/H8；H7/H8 真实截图/recording 未做，UI01–UI15 只冻结 fixtures/snapshots 与映射；H1 red 8 项为 H2–H6 实现任务输入。
- Reviewer 请明确区分：H1 契约冻结是否关闭（可进入 H2） vs 产品实现尚未完成（不得宣称 H1 产品或 H3–H9 完成）。

**产出要求**
- 只读复审；按 P0/P1/P2 输出发现（文件:行号/证据/建议）。若可冻结 H1，请明确写出 “H1 CONTRACT FROZEN — OK TO ENTER H2” 并列出剩余非阻断限制；若不可，请列出阻断项及关闭条件。
- 不要修改文件；不要运行完整 suite（必要时可只读检查/运行单个轻量命令）。
