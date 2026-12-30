# H7 TUI 独立复审交接包

日期：2026-12-29  
基线：H6 已接受（`docs/v320/h6-review.md`）；当前工作树包含 H7 变更（未提交）。  
范围：TUI 专项规范 §3–13；H7-1..4；UI01–UI15；A20/A21/A22/A23/A26 的 H7 部分。

## 交付物
- `src/workflow/ui/{tokens,view-model,hud,flow-view,inspector,controller,index}.ts`
- `src/workflow/projection.ts`（v2 兼容 + `flowV320`）
- `src/workflow/host.ts`（widget/pending/terminal/清 HUD、`/workflow show [runId]`、`history [runId]`、overlay、headless、native alias、role registry skip when no non-main roles）
- `scripts/v320-h7-ui-probe.mjs` 与 `docs/v320/h7-evidence/*`
- `tests/unit/v320-ui.test.ts`（6 pass）
- `tests/integration/v320-tui.test.ts`（3 pass）
- `docs/v320/h7-report.md`

## 验证结果
- `npm run typecheck`：exit 0
- `tests/unit/v320-ui.test.ts`：6/6 pass
- `tests/integration/v320-tui.test.ts`：3/3 pass
- 全量测试：226/226 pass（`docs/v320/h7-evidence/regression.log`）
- `bun run build`：成功；`node scripts/v320-h7-ui-probe.mjs`：真实 Pi/tmux 探针全部 checks true；bundle SHA-256 记录于 `probe.json`
- 真实 120/80/30 列及 overlay/help/escape/close 文本捕获：`docs/v320/h7-evidence/*.txt`

## 重点核查
1) H1 冻结 tokens/17 状态/8 图标/V01–V15 snapshots 是否逐字匹配，无静态快照绕过；
2) projection flowV320 字段/进度规则（skipped/invalidated 不计通过、complete 仅 seal、unknown 不假装 passed、真实 task ID/child）；
3) Host 原生 Native 0 行/0 timer、pending 1 行、active 固定行、终结清理/仅一次通知、无重复 statusLine；
4) overlay 焦点/键位/Enter 不审批/关闭恢复、show/history 只读/同会话授权、headless 纯文本；
5) 真实 tmux 探针与已知限制（Ghostty/Catppuccin/Nerd 实机待 H8/H9）是否构成 H7 阻断 P0/P1；
6) 任何 P0/P1/P2 请列文件:行号、证据、建议；无 P0/P1 阻断请写 `H7 ACCEPTED — OK TO ENTER H8`。

约束：只读审阅，不修改文件，不运行完整套件；不要覆盖生产配置。

## 首轮复审 P1 修复（二次复审依据）

1. **HUD 流程窗 current 保留**：`ui/hud.ts` 改为 current 中心窗算法（`renderFlowWindow`），按距离扩展并计算 `«N`/`+N`，按 displayWidth 测量；新增 W70/80/99/100/120/160 × current 首/中/尾回归；真实探针 active80 显示 `◉ Analysis ─ ○ Done` 且 current 不再消失。
2. **真实 Writing 进度**：`ui/view-model.ts` deliveryReceipt 驱动 document `deliver-file`/`verify`；verify 取每个 `checkId:phase` 最新记录；complete 仅 seal；新增真实 standard project-file 完成态回归 `9/9`，verify 失败后通过仍 passed。
3. **task/fanout 图**：从 plan tasks/taskBindings/receipts/inflight/taskFailure 构建真实子节点；同 role fanout 成员按 attempt 独立；active/join 由真实 children 派生；`renderTaskGraph` 移除名称/fixture ID/quality-review 硬编码；新增 fanout 同 role + task-loop plan/inflight 回归。
4. **revision HUD**：仅显式 `previousTarget`（V12 fixture）显示 revision 摘要；真实 epoch>1 正常渲染 current/progress/流程窗并显示 rev N；新增 epoch=2 回归。
5. **Overlay/widget invalidate**：`controller.ts` overlay 与 host widget 均实现 `invalidate()`；新增 invalidate 调用回归。
6. **Controller 渲染联动**：collapsed/scrollOffset/focusPane/selectedRevision 传入 Dashboard/Inspector/History；history ↑↓ 只改 selectedRevision；h 折叠、l 叶子进入 Details、PageDown Details 可见滚动、Tab 切换视图；键位归一化 Kitty 方向/Ctrl+C；新增回归。
7. **终态 pending 生命周期**：terminal activeRun 存在 pending Use/Pin 时仍渲染 pending 行；取消仅保留 `Cancelled · reason` 一次通知；新增 cancel→use→active 回归与总通知断言。
8. **视口宽高**：`renderDashboard` H<12 紧凑去框、H<5 文本 fallback、每行 width 截断、双栏 body 高度约束；overlay 使用 90% 宽度、`tui.terminal.rows` 高度和 30ms coalesce；新增 W30/H5/W30/H10/W80/H10/W120/H5/W24 回归。
9. **P2 顺带**：projection seq per-event 单调；controller 拒绝同 run/epoch 重复/旧 seq；host show 加载错误输出 `Workflow status unavailable`；show/history 授权同 session fail-closed；当前 revision 默认选择；active widget 1Hz elapsed timer（Native/pending 无 timer，dispose 清理）；ASCII 双栏边框；inspector 状态按真实 state 显示；真实 skipped nodes 从冻结 definition 重建；取消重复通知移除；role registry 仅非 main 角色时查询。
10. **仍保留 P2/限制**：style spans/theme 尚未完整贯穿 Dashboard/TreeList（HUD 首行 glyph/icon 已用 fromPiTheme），H1 `.style.json` 未逐 span 断言；W80 failed/repair 4 行与 V05/V10 冻结快照冲突按冻结快照保留；Ghostty/Catppuccin/Nerd/CJK 实机与多扩展 UI11 留 H8/H9；探针未测 H<12 real overlay；1Hz timer 已有实现待 H8 设备级测量。

## 二次验证结果
- `npm run typecheck`：exit 0
- `tests/unit/v320-ui.test.ts`：**11/11 pass**
- `tests/integration/v320-tui.test.ts`：**3/3 pass**
- 全量：**231/231 pass**
- `bun run build` + `node scripts/v320-h7-ui-probe.mjs`：**exit 0，12 checks 全 true**（含 terminalCleared/terminalSingleNotice/hudAt80 current）
- 证据：`docs/v320/h7-evidence/{ui,tui,regression,typecheck}.log`、`probe.json`、`active80.txt`、`terminalPane.txt`

## 二次复审请求
重点验证 8 个 P1 是否真实关闭；P2 清单可用于非阻断判断；若无 P0/P1 请写 `H7 ACCEPTED — OK TO ENTER H8`；不要修改文件。

## 二次复审 P1/P2 修复（三次复审依据）

### P1 修复
1. **P1-1 终态 Pin/Use pending**：`emitProjection` 终态分支不再直接 `clearHud`，改为 `updateHud(ctx, undefined)`，由 updateHud 按 pendingUse/Pin 决定显示 pending 行或清理；新增 Host `pin → active → cancel → Pinned` 与 `unpin → use → active` 回归（`tests/integration/v320-tui.test.ts` 4th test）。
2. **P1-2 Kitty/tmux 键盘**：`normalizeKey` 支持 CSI-u（27u/13u/9u/99;5u 等）、`CSI 1;<mod>:<event>[ABCD]`、`CSI <n>;<mod>:<event>~`，忽略 `:3` release；新增 Kitty 序列单测（Esc/Enter/Tab/Ctrl+C/PageUp/PageDown/arrows/release）。
3. **P1-3 document deliver-file 伪造任务**：`taskChildren` 对 `run.delivery === 'document'` 的 task-loop 直接返回 `[]`；plan 任务仅在存在 inflight/binding/receipt 对应时推断 active，否则仅 pending/waiting；新增真实 complex writing project-file deliver-file（含 plan artifact）回归无 children/taskProgress。
4. **P1-4 Flow scroll 空白/跨视图泄漏**：`renderTwoColumn` 改为对完整 leftRows 做 clamp 后整窗切片（不再逐节点 slice）；Controller 进入 Details/Focus 返回 Flow 时重置 scrollOffset；新增 W120 Flow PageDown 不清空、Details PageDown→Esc 恢复 Flow 回归。

### P2 顺带修复
- 窄屏 Details 标题截断；History 接受 height/profile、宽度不再强制 >=30；Controller 支持 profile 透传（Host show 传 uiProfile()）；新增 details/history 宽度高度断言。
- Task graph 显示 selection 前缀且不改变冻结 V08/V09（fixture selection 为空）；Tab 改为双栏 focusPane 切换（详情/Flow），叶子 l 进入 Details；fanout 排除 `stage.verifier` receipt，Join/total 仅成员数。
- skipped 节点按 definition 声明顺序合并（writing response deliver-file 位于 polish 与 verify 之间）；verify 无 deliveryReceipt 时独立验证 latest check；project-file delivered 必须 readback=true；complete 节点仅 terminal seal 后 completed。
- Controller 绑定初始 runId 且拒绝跨 run 事件；Host show 初始 flow seq 使用当前 projectionSeq，避免 reload 后丢事件；取消 blocked 重复通知移除。
- HUD 窄屏 current 优先分配（长 workflow name 下仍保留 current glyph/标题）；finalizing/recovering/cancelled 默认 detail 文案；所有分支增加 rev N；ASCII 隐藏计数使用 `<N`。
- 保留 P2/限制：Dashboard/Inspector style spans 未全面着色与 `.style.json` 逐 span 断言；ASCII 个别装饰字符（Help 箭头/部分 `…`/`·`）仍待全量 ASCII 化；V05/V10 4 行快照冲突；Ghostty/Catppuccin/Nerd/CJK 实机与 UI11 多扩展留 H8/H9；1Hz timer 未做设备级测量；探针覆盖仍以主路径为主。

### 三次验证结果
- `typecheck`：exit 0
- `tests/unit/v320-ui.test.ts`：**14/14 pass**
- `tests/integration/v320-tui.test.ts`：**4/4 pass**
- 全量：**235/235 pass**
- `bun run build` + `node scripts/v320-h7-ui-probe.mjs`：exit 0，11 checks 全 true
- 证据：`docs/v320/h7-evidence/{ui,tui,regression,typecheck}.log`、`probe.json`

### 三次复审请求
逐项验证上述 4 个 P1（Kitty 键、terminal Pin、document deliver-file、Flow scroll）及 P2 修复是否关闭；若无 P0/P1 请写 `H7 ACCEPTED — OK TO ENTER H8`；不修改文件。

## 三次复审 P1 修复（四次复审依据）

- **取消成功 fall-through usage 错误**：`host cancel` 分支补无条件 `return;`；集成测试与真实 tmux 探针新增断言：取消成功后通知/屏幕不得包含 `usage: /workflow` 或 `Error:`。探针 `terminalSingleNotice` 现同时校验单次 `Cancelled · done` 且无 usage/Error。
- 顺带 P2：单栏 Tab 真正进入/退出 Details（controller 记录 lastWidth）；Expandable l 进入 Details 与 `?`/`r` 切换视图统一重置 scrollOffset；`currentGate` verify 严格 readback；HUD 第三行在无 path 时优先显示 `N active tasks`。
- 复验：`typecheck` exit 0；`v320-ui.test.ts` 14/14；`v320-tui.test.ts` 4/4；全量 235/235；bundle 重建后真实 tmux probe 11 checks 全 true（含无 usage/Error）。
- 请求：验证 P1 已关闭且无新回归；无 P0/P1 请写 `H7 ACCEPTED — OK TO ENTER H8`。不修改文件。
