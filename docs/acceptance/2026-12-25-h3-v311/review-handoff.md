## Review Handoff

**最终结论：H3 Exit YES（第三轮独立复审 0 P0 / 0 P1；详见 final-review.md）**

**目标**
- 对 pi-workflow v3.1.1 **H3 路由与授权**收口做只读独立审查，判断是否存在 P0/P1 设计偏差、授权绕过、工具/权限泄漏或证据不足，并给出是否可收口 H3 的结论。

**范围**
- Repo: `/Users/jackice/dev/src/github.com/jackice/pi-workflow`
- Commits: `a649078`、`eb9aad7`、`62269f4`、`49baf37`、`763ec5d`（对比 `e27fae6`）
- 重点文件：
  - `src/workflow/host.ts`
  - `src/workflow/registry.ts`
  - `src/workflow/schema.ts`
  - `tests/e2e/guard.test.ts`
  - `tests/e2e/routing.test.ts`
  - `tests/e2e/registry.test.ts`
  - `tests/e2e/host-helpers.ts`
  - `tests/e2e/integrations.test.ts`
  - `tests/e2e/simple.test.ts`
  - `tests/contracts/schema.test.ts`
  - `tests/contracts/architecture.test.ts`
  - `tests/unit/workflow-catalog-v2.test.ts`
  - `workflows/chat.yaml`（已删除）
  - `docs/acceptance/2026-12-25-h3-v311/H3-report.md`
  - `docs/acceptance/2026-12-25-h3-v311/probes/h3-host-probe.{mjs,json}`
- Out of scope:
  - 生产 `~/.pi/agent` 安装/发布切换
  - H4/H5/H6/H7 全量验收与真实模型成本
  - pi-subagents H2（另有提交 `f73726b`，不在本次 H3 审查范围内）
  - 真实 Pi TUI 的交互式人工点击验收（h3-host-probe 为 mock host 驱动当前 bundle）

**计划依据**
- `dotfiles/docs/pi-workflow/pi-workflow-v3.1.1-final-implementation-baseline.md`（§4.1 激活合同、§14 裁决、§15.4 H3、N01–N10）
- `pi-workflow/docs/acceptance/2026-12-25-h0-v311/H0-report.md`（基线缺口：H0-03/H0-04）
- 用户要求：继续收口 H3，并做独立审查

**实现摘要**
- Native 默认透明：无 prompt 注入、无 tool filter、无 run、无额外模型请求；`workflow` 工具 `defaultInactive`，Native 不暴露，模式切换按当前 active set 增删。
- 删除 Direct schema/执行分支、`chat.yaml`、`defaultDirectId`；保留 7 个 managed workflow。
- Auto：待路由只读；副作用工具阻断；支持 `workflowId: 'native'` 单请求回落；同批 select+副作用双向阻断。
- Pinned：每请求绑定；明显意图不匹配写入前阻断并提示澄清/重新 pin，不静默切换。
- Plan：独立只读约束，Native 下仍生效。
- 请求身份：显式 requestId/id/messageId 优先；Pi InputEvent 无 requestId 时使用 leaf+source+text 事件指纹（同 leaf 同文本重复拒绝、同文新 leaf 接受、同 leaf 不同文本接受）。
- G0：无预授权走 `ctx.ui.select`/`ctx.ui.confirm` 交互批准；风险下限升级后按新风险审批；无 UI 不假批准。
- 模型不能调用 cancel/recover/resume/切换模式/批准/解除 Plan；真实用户命令保留。
- Registry snapshot 运行时冻结，不暴露可变 Map/Set；坏 managed 配置不污染 Native，Auto 选择失败不静默降级。
- 刻意不做：不额外引入模型分类请求；不改变 H4/H5/H6 的 goal/质量闭环；不切换生产安装。

**首轮审查处置**
- `resolution.md`：首轮 3 个 P1 与 P2 的逐项修复/证据/剩余风险
- 修复提交：`49baf37`

**验证证据**
- Run: `npm run typecheck`
  - Result: PASS
- Run: `npm test`
  - Result: 101/101 PASS（最新一次）
- Run: `npm run build`
  - Result: PASS
- Run: `node docs/acceptance/2026-12-25-h3-v311/probes/h3-host-probe.mjs docs/acceptance/2026-12-25-h3-v311/probes/h3-host-probe.json`
  - Result: PASS；bundle SHA-256 `12d4c4918fa693eafe38d020e0f34e2cf6e0fd7f84bd301cddcc4ebd85ea9f8b`
  - 覆盖 Native 透明、defaultInactive、身份去重/同文新请求、Auto native 回落、same-batch 屏障、G0 交互/风险升级、模型 cancel 拒绝、Pinned mismatch、off 隐藏工具
- Remaining risks / 请重点审查：
  - leaf+source+text 事件指纹是否足以满足“真实 request identity”与同文新请求要求，是否存在 Pi 实际事件顺序下的重复/误去重风险。
  - Pinned mismatch / 风险下限为确定性文本信号，是否构成设计偏差或误阻断风险。
  - `getActiveTools/setActiveTools` 切换是否会覆盖其他扩展动态工具；异常/并发模式下是否泄漏 workflow schema。
  - G0 交互批准是否绑定真实 scope/allowedPaths，无 UI/拒绝路径是否 fail closed。
  - 复审重点：确认 49baf37 对 3 个 P1 与 P2 修复是否真实闭合，以及残余 heuristic/真实 Pi 证据边界是否仍阻塞 H3 收口。
  - 是否存在 Direct/Chat 旧路径残留或任何绕过 guard 的工具入口（尤其 task/bash/debug/unknown/surf 工具）。
  - 测试是否覆盖 N01–N10 中属于 H3 的部分；H3 报告是否过度声明。
