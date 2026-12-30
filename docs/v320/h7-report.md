# Pi Workflow v3.2.0 — H7 TUI 实施报告

日期：2026-12-29（最终）  
基线：H6 工作树（`H6 ACCEPTED — OK TO ENTER H7`，`docs/v320/h6-review.md`）。  
范围：H7-1 Projection flowV320、H7-2 HUD 与视觉字典、H7-3 Full Graph/Inspector/History/Controller/命令、H7-4 终端与视觉证据。

## 0. 首轮复审 P1 修复

- HUD 流程窗改为以 current 为中心按距离扩展窗口，正确计算 `«N`/`+N` 并按 displayWidth 测量；W70–99 与 W>=100 当前节点始终保留。
- 真实 Writing project-file 完成态通过 deliveryReceipt 驱动 deliver-file/verify，verify 采用每个 checkId:phase 最新 check 记录，完整进度 9/9；complete 仅 seal 后通过。
- task/fanout 子节点基于 plan/taskBindings/receipts/inflight，保留真实 taskId 与同 role 多成员，active/join 由真实子节点派生；移除生产 renderTaskGraph 的 workflow 名/fixture 名称/quality-review 硬编码。
- revision run 的 HUD 恢复 current/progress/流程窗，不再被单行 revision 摘要替代（仅 fixture/显式 previousTarget 摘要保留）；rev N 显示在首行。
- Overlay/widget component 增加 `invalidate()`；overlay 接入 Controller.attach 30ms coalesce、Pi terminal.rows 高度、90% 自适应宽度；show/history 默认选当前 revision。
- Controller：collapsed/scrollOffset/focusPane/selectedRevision 全部进入渲染（折叠、Details 滚动、Help/History × 历史选择、叶子 → 进入详情、Tab 切换详情视图）；history ↑↓ 只改 selectedRevision；键位归一化包含 Kitty 方向/Ctrl+C。
- 终态 clearance 后再次 Use/Pin 显示 pending 行；取消只保留一条终态通知；当前节点/终态 headless Stage 正确。
- Dashboard 响应真实宽高：H<12 去框紧凑、H<5 文本 fallback、单栏/Gap/Flow 每行截断、双栏 body 高度约束；ASCII 双栏边框支持。
- Host role registry 仅在定义确实使用非 main 角色时查询。

## 1. 交付摘要

### H7-1 Projection
- `src/workflow/projection.ts`：保留 v2 全部旧字段，追加可选 `flowV320`；`buildFlowV320` 从当前 run/epoch/artifact/approval/review/check/taskReceipt/cursor 生成真实节点与进度。
- `src/workflow/ui/view-model.ts`：冻结 FlowV320/FlowNodeView/FlowEdges/FlowGate 字段；`progress` 只统计 effective top-level stage，skipped/invalidated 不计通过，complete 仅 seal 后 passed；未知历史显示 `unknown`，不按位置推断 ✓；`goalSummary` bounded，`model` 只使用实际值，task 子节点来自实际 taskReceipts。
- 旧 projection 测试与宽度/上下文摘要回归保持通过。

### H7-2 HUD 与视觉字典
- `src/workflow/ui/tokens.ts`：17 状态字典、8 identity icons（unicode/ascii/nerd codepoint）、spacing/sizes、`titleOf` 缩写、安全 sanitize/width/truncate。
- `src/workflow/ui/hud.ts`：Native 0 行；pending Use/Pin 1 行；active 按宽度 3/2/1 行固定预算；流程窗优先覆盖 current；状态颜色仅通过 pi-ui Tone/fromPiTheme（可选）；ASCII fallback；HUD 与状态文案遵循 TUI §4/§7。
- Host：`setWidget('workflow', ...)` 真实挂载（TUI 使用宽度自适应 component factory，非 TUI 用数组）；无 widget 时一行 text fallback `setStatus`；不再同时保留同名 statusLine；terminal/cancel/completed 清 widget 并只通知一次。

### H7-3 Graph / Inspector / History / Controller / Commands
- `src/workflow/ui/flow-view.ts`：双栏 Dashboard（W>=100，Panel 语义框、Flow/Tree、Inspector、footer）、单栏 TreeList（W<100）、任务/扇出 Join 图、History、Help。
- `src/workflow/ui/inspector.ts`：Stage/ID/Status/Executor/Model/Task/Inputs/Gate/Evidence/Reason/Next/Children；安全换行与滚动。
- `src/workflow/ui/controller.ts`：view-only 状态（open/view/selection/focus/collapse/scroll/follow/includeSkipped/history/selectedRevision）、键位（↑↓/j k、←→/h l、Enter、Tab、f、s、r、?、Esc、PageUp/Down）、stale runId/epoch/seq 过滤、20Hz coalesce、attach/detach 清理；Enter 仅选择/详情，绝不审批；所有写操作仍只走 Host 命令。
- Host `/workflow show [runId]`、`/workflow history [runId]`：同会话/授权 run 只读查看；TUI 走真实 `ctx.ui.custom(..., {overlay:true})`，非 TUI/headless 输出纯 projection 文本；保留 `status`/`inspect`/`approve`/`reject`/`revise`/`cancel`/`recover`/`resume`/`off`/`native`/`on`。

### H7-4 实时终端与测试
- `scripts/v320-h7-ui-probe.mjs`：真实 Pi 1.9.1 + tmux（隔离 agentDir、faux provider、pi-subagents bundle 共装）捕获 pending HUD、active HUD 120/80/30 列、`/workflow show` overlay、j 导航、? help、Esc 返回/关闭、关闭后清理；证据 `docs/v320/h7-evidence/*.txt`、`probe.json`。
- 真实探针确认：
  - pending 行正确显示 `⌕ Investigation · Next request`；
  - active HUD 120 列显示 `⌕ Investigation · Analysis Simple · response · 0/2 · 00:00` + 流程窗 + detail；80/30 列按预算收缩且不越界；
  - overlay 实际打开 Workflow / Investigation 双栏，j 改变选中且 current 保持，`?` 打开 Help，Esc 返回/关闭，关闭后 HUD 仍在；stale/旧事件不污染；
  - 关闭后无残留 overlay，run 继续在后台。

## 2. UI01–UI15 映射

| ID | 状态 | 证据 |
|---|---|---|
| UI01 | PASS | `v320-ui.test.ts` V01/V02；`v320-tui.test.ts` Native zero rows/pending one line |
| UI02 | PASS | V03 120/80/50/30/ascii/160 snapshots；HUD width matrix test；真实 tmux 120/80/30 截图 |
| UI03 | PASS | tokens 17 状态逐项对比 tokens.json；unicode/ascii/nerd 函数测试；V01–V15 all snapshots |
| UI04 | PASS | V07 snapshot；controller selection/active 独立；真实 overlay j 导航 current 保持 |
| UI05 | PASS | V08/V09 snapshots；buildFlowV320 task children/progress |
| UI06 | PASS | V04/V05 snapshots；Host overlay 无审批动作，Enter 不审批；Headless 无 G0 假分母 |
| UI07 | PASS | V06/V10 snapshots；Host blocked/failed reason |
| UI08 | PASS | V11/V12/V14 snapshots；controller stale epoch/seq 过滤 |
| UI09 | PASS | controller 键位测试；真实 overlay j/?/Esc；Enter 仅读；Hist/Help 只读 |
| UI10 | PASS | HUD width 30/50/80/120/160；CJK/hostile control sanitize/truncate；V07 每行 displayWidth=120 |
| UI11 | PARTIAL（真实 tmux 共装已捕获；pi-prompt/todo/tool-ui/gate 多扩展共存与终端主题留 H8 实装） | `probe.json` loads pi-subagents + pi-workflow; 关闭/HUD 无重复 |
| UI12 | PASS | V15 headless/no-active/unavailable；Host RPC show/history 输出纯文本；渲染异常不阻塞 run（controller 纯视图） |
| UI13 | PARTIAL（tmux 120/80/30 真实捕获完成；Ghostty/Catppuccin/JetBrainsMono Nerd/CJK 字体实机截图需用户桌面环境，H8/H9 最终实装复核） | `docs/v320/h7-evidence/active*.txt`；H0-07 真实 tmux widget/overlay |
| UI14 | PASS（自动） | 20Hz coalesce + detach cancels timer；100 次 attach/detach 零泄漏；真实 tmux 关闭无残影；H8 设备级 RSS/handles 待测 |
| UI15 | PASS（四次独立复审接受；H8/H9 仍做真实终端与实装终审） | `docs/v320/h7-review.md` |

## 3. 验证证据

- `docs/v320/h7-evidence/ui.log`：`tests/unit/v320-ui.test.ts` **14 pass / 0 fail**
- `docs/v320/h7-evidence/tui.log`：`tests/integration/v320-tui.test.ts` **4 pass / 0 fail**
- `docs/v320/h7-evidence/regression.log`：全量 **235 pass / 0 fail**
- `docs/v320/h7-evidence/typecheck.log`：exit 0
- `docs/v320/h7-evidence/probe.json`：真实 Pi tmux 探针 11 checks true（含 current 保留/80/30 列/终态清 widget/单次通知；bundle SHA-256 记录）
- `docs/v320/h7-evidence/{pending,active120,active80,active30,overlay,afterNav,helpView,backFlow,afterClose,terminalPane}.txt`

## 4. 已知限制

- 真实 Ghostty/Catppuccin 透明主题、JetBrainsMono Nerd 字体与 CJK 桌面渲染未在自动化 tmux 中替代验证；H0-07 已确认 Pi widget/overlay API，H8/H9 需在实际用户终端复核截图。
- Inline TUI 1Hz elapsed timer 目前通过重绘时间字段/真实 active 秒级显示验证；未在真实 100 次 run 长时 RSS/timer 计数中测量（H8 A26 性能测量）。
- Active run 的 20Hz 投影事件 coalesce 在 controller 单元测试覆盖；Host emitProjection 仍按真实状态变更触发。
- 活动态 `/workflow target` revision、H6 既有非阻断限制不在 H7 范围。
- H7 完成后 H8 需执行 packed/tarball/真实安装/全量 CI 与性能、H9 多模型与独立 UI/Ghostty 终审。
