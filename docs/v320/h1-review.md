# H1 首轮独立复审记录与修复状态（历史）

日期：2026-12-29  
Reviewer：OMP `reviewer`（只读，独立于实施者）  
交接包：`docs/v320/h1-review-handoff.md`  
结论：**首轮 H1 Exit 不通过**；本文件保留下首轮 findings 历史。第二轮关闭状态见 `docs/v320/h1-evidence-map.md`，最终独立复审见 `docs/v320/h1-rereview.md`（以最终复审为准）。

## 已修复

- **P0-1 默认模式错误**：`contract.md` 已改为新 session 默认 `enabled=true + native + default`；`SelectionPolicy` 增加 `native`；Auto 仅在显式 `/workflow auto` 或用户明确默认配置时启用。
- **P0-2 Fixtures 静态字符串**：
  - `scripts/v320-h1-fixtures.mjs` 实现参考 `renderFixture` render path，snapshot 由 fixture `scenarios/compiledPlan/journal/stages/tasks/approvals` 数据生成，不再手写字符串。
  - V05 time 修正为 04:21；V07 数据补齐 goal/path/evidence/sources/selection/current；V13 拆为 finalizing/recovering/cancelled/completed 四个独立 scenario；V15 拆为 active/no-active/unavailable 三个 scenario。
  - 测试导入 `renderFixture`，逐 snapshot 比对生成文本与文件内容。
- **P1-1 Style spans/逐快照元数据**：
  - 每个 snapshot 生成同名 `.style.json`，含 fixtureId/scenario/width/height/profile/theme/focus/selection/collapsed/scroll/time/plainTextFile/rows(spans tone/bold/role)。
  - V02 增加 use/pin；V03 增加 w50/ascii-w30/w160；V15 三态入 fixture.snapshots。
- **P1-2 Writing 六分支冲突**：契约 §5.4 统一包含 research/outline/draft/editorial-review/polish/verify/complete，project-output 加 deliver-file，standard 加 outline-approval，complex 加 spec/plan/final-review；V11 compiledPlan 保留 deliver-file 为 skipped 且包含 verify；红测六分支断言保持。
- **P1-3 Fixture 进度/计划语义**：
  - V09 顶层进度修正为 0/3（子任务 join waiting 1/2 不充顶层 progress）。
  - V08/V05/V10 统一采用同一 `FEATURE_COMPLEX` 9-stage 列表，V08 progress total=9。
  - V14 增加 selectedRevision=1 并快照来自该字段；V13/V15 独立 scenario；V03 宽度裁剪不越界。
- **P1-4 状态机/Goal 冻结**：
  - 状态集合补齐 native/routing/idle/awaiting-authorization/running/awaiting-approval/blocked/paused/recovering/completed/cancelled/failed，并冻结 engine/UI 状态映射、取消/失败/暂停/恢复/回放规则。
  - Goal 字段补齐 intent/delivery/acceptanceCriteria/scope/revision/definitionDigest；移除 workspace/report 通用 Target 误写。
- **P2-1 部分加强**：Native 100 请求逐次 before 断言；N02 增加 unknown extension tool 校验；non-Git baseline 断言 scoped file 在 changedPaths；ui.icon/review.inputs 红测已补（当前仍按预期 red）。
- **P2-2 布局 token**：`tokens.json` 增补 dashboard frame Unicode/ASCII、panel padding/<50 归零、header/footer/subtitle/divider、selected prefix 2-cell、status glyph 1-cell、truncation、HUD 宽/高分段、active HUD 行预算。
- **P2-3 预算/Artifact/FlowV320**：移除未声明 `maxAgentAttempts`；补齐 Artifact fields、Approval/Reviewer/Validator/DeliveryReceipt 字段约束；冻结 `FlowV320`/`FlowNodeView` typed contract。
- **P2-4 Fixture 护栏**：测试扩展为 render path 比对、style span/元数据一致性、宽度不越界、V02/V03/V08/V09/V13/V14/V15 语义断言；交接包快照统计已修正。

## 首轮仍未关闭项（第二轮关闭状态见 `h1-evidence-map.md` / `h1-rereview.md`）

- **P1-5 / H1-5**：尚未补齐 revision reuse/旧 epoch 拒绝、external deny、same-batch evidence race、custom role 等新增 red-first 用例；部分需求目前只由 H0 或既有 v3.1.x 测试覆盖，尚未形成 H1 映射 manifest。
- **H1-4**：旧 journal 兼容专项测试、loader 覆盖顺序/角色映射/Plan 语义/实际 Pi 回执签名冻结证据尚未完成。
- **H1-5/H1-6**：evidence manifest、真实场景矩阵、性能阈值冻结、独立视觉审核与 ADR 尚未产生；真实终端（tmux/Ghostty）视觉证据按计划在 H7/H8。
- **验证限制**：`h1-red-run.log` 的失败属于 red baseline（预期），不能作为通过证据；当前 `h1-fixtures-run.log` 仅证明参考 render path/fixture/snapshot 内部一致，不等于 H7 实现。
