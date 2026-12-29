# H1 最终独立复审记录

日期：2026-12-29  
Reviewer：OMP `reviewer`（只读，独立于实施者；三轮复审）  
交接包：`docs/v320/h1-rereview-handoff.md`  
基线：`hi-workflow eefd489dd6c99bdcda13df54ba7342a5d8031f91` + H1 未提交冻结候选工作树

## 最终结论

**`H1 CONTRACT FROZEN — OK TO ENTER H2`**  
第三轮复审：**P0 = 0，P1 = 0**。第二轮全部阻断/建议项已关闭；非阻断限制与产品未实现范围已如实记录。

## 首轮独立复审（已关闭的阻断项）

首轮结论为不可冻结；发现与修复状态见 `docs/v320/h1-review.md`、`docs/v320/h1-evidence-map.md`。第二轮已修复：

- P0-1：fixture 生成器导入不再删除/重写文件；`v320-h1-fixtures.test.ts` 通过子进程 import 零副作用校验、逐 snapshot/逐 style span 对齐；修复后重新生成 snapshot/style 并重建 manifest 哈希。
- P1-2/P1-3：V07 每行精确 120 cell、正确 `├/┬/┤` 边框；V08 移除重复 Implement 行并保留真实 `2 active tasks`；style spans 由 tokens 语义生成（glyph/label/selected/icon/frame/header），测试覆盖完整行、tone/bold/role。
- P1-1/P2-1：`legacyRunProblem` 导出并在 `engine.recover`、Host `session_start`、`/workflow recover` 阻断不可安全恢复的 legacy active run（`LEGACY_RUN_EXPLICIT_RESTART_REQUIRED`），Host 不调用 `stagePromptOf`/`projectRun`；legacy terminal 保持终态；malformed/missing-id 不持久化；新增 Host/engine 回归。
- P1-4：`contract.md` 的 FlowV320/FlowNodeView 与 TUI 专项 §10 字段及 17 状态对齐；新增 `flow-v320-contract.json` 与契约测试。
- P2-2/P2-3/P2-4/P2-5/P2-6/P2-7：manifest A01–A28 phase 与 contract 表格逐项对齐并测试；selfCheck 命令显式标注避免哈希循环；状态映射表补齐；补 external deny 证据快照校验、old epoch red 断言、writing exact branch IDs；性能新阈值标记 `provisional_pending_H8_measurement`；`h1-review.md` 标明历史状态。

## 第二轮独立复审反馈与修复

第二轮 reviewer 结论仍不可冻结，阻断项为 **P1-1（原 P1-3 残留）**：`styleRows` 对普通文本中的 `-`、`|`、`+` 和 HUD 连接符误标 `frame/border`。已修复：
- `styleRows` 仅对真实 Unicode/ASCII 边框行的结构字符标 `border/frame`，普通文本与 HUD/flow 连接符不再标 frame；
- `v320-h1-fixtures.test.ts` 增加 non-box 行无 frame span 断言，覆盖 V03/V03-ascii/V06/V10/V14；零副作用测试哈希整个 fixtures 目录；
- 同步修复 Host legacy 边界（terminal recover 按终态提示、跨 session 不选中、已 blocked legacy 不重复、缺失 id 使用目录 runId）、manifest 证据哈希覆盖（h0-05/h1-rereview、explicit excludedSelfReferential）、contract `ready` 映射、external deny 表述、FlowV320 字段行校验；
- 重新生成 26 `.style.json` 与 manifest，测试/回归/typecheck 通过后第三轮复审确认。
- 第三轮只读复核核验：P0=0、P1=0；`v320-h1-contract` 10/10、`v320-h1-fixtures` 3/3、`v320-h1-manifest` 3/3、typecheck exit 0；manifest 111 artifacts 哈希 0 mismatch；扫描 26 个 `.style.json` 普通字符误标 frame 从 14 文件/24 处降为 0；除 red 外全量回归 158 pass / 0 fail；`v320-invariants` 1 pass / 8 fail 为 H1 red baseline。

## 冻结边界（非阻断限制，H2–H9 必须承接）

- H2 schema/YAML/Registry（含 `ui.icon`/`review.inputs` red 实现）、H3 Host target/G0、H4 Document 非 Git/parse5/交付、H5 Task/Review/证据、H6 revision/recovery、H7 TUI renderer/真实终端、H8 打包/全量/性能、H9 多模型质检**尚未实现**；8 个 red 失败是 H2–H6 输入，不代表产品完成。
- H0 限制保留：H0-03 local `follow_up` schema 校验失败；H0-05 真实网络研究留 H9；H0-07 resize/stream/focus/100 cycles 与真实截图/recording 留 H7/H8；UI01–UI15 当前仅冻结 fixtures/snapshots 与映射。
- 旧 `performance-budget.json` 阈值全部保持；v3.2 新指标为 `provisional_pending_H8_measurement`，H8 按冻结 protocol 实测后只能收紧或经 ADR 修订。
- external deny 当前测试是 H0 证据快照校验；H3/H5 必须补真实/可注入 Gate 行为回归。
- 冻结产物：`docs/v320/contract.md`、`flow-v320-contract.json`、`h1-evidence-manifest.json`、`h1-scenario-matrix.md`、`performance-budget-v320.json`、`h1-receipt-signature.md`、`adr/0001-h1-contract-freeze.md`、`tests/fixtures/ui/v320/` 与 H1 契约/red 测试。
