# Pi Workflow v3.1.1 — H3 路由与授权收口报告

状态：**第三轮独立复审通过：0 P0 / 0 P1，H3 Exit YES；生产未同步。**

## 依据

- 设计基线：`dotfiles/docs/pi-workflow/pi-workflow-v3.1.1-final-implementation-baseline.md`
- 前置基线报告：`pi-workflow/docs/acceptance/2026-12-25-h0-v311/H0-report.md`
- 范围：H3（request identity、动态风险升级、G0 交互、不可变 snapshot、Native/Auto/Pinned/Plan 切换、Direct 删除与 Native bypass 原子合入）

## 提交

- `a649078` feat(workflow): 落地 Native/Auto/Pinned 路由与 G0 授权
- `eb9aad7` fix(workflow): 补齐 H3 激活、授权与工具可见性缺口
- `62269f4` fix(workflow): 收口 H3 请求身份与同步边界
- `49baf37` fix(workflow): 修复 H3 独立审查 P1/P2
- `763ec5d` fix(workflow): 修复 H3 复审 P1 授权与恢复缺口

当前 bundle SHA-256：`12d4c4918fa693eafe38d020e0f34e2cf6e0fd7f84bd301cddcc4ebd85ea9f8b`

## H3 实现摘要

### Native / Auto / Pinned / Plan
- 默认模式为 Native：`before_agent_start` 不注入 prompt、不做 tool filter、不创建 run、不额外调用模型。
- `workflow` 工具注册为 `defaultInactive: true`，Native 下不暴露给模型；Auto/Pinned/活跃 run 时按当前 active set 增删，保留其他扩展动态加入的工具。
- Auto 待路由阶段只读允许；副作用工具（write/edit/bash/task/debug/unknown）阻断；支持 `workflow.select({ workflowId: 'native' })` 单请求回落 Native，同批 `select + side-effect` 双向阻断。
- Pinned 每请求绑定 pinned workflow；识别明显意图不匹配时在写入前阻断并提示澄清/重新 pin，不静默切换。
- Plan 是独立约束：即使 Native 也注入只读提示并阻断副作用。
- `off` 返回 Native；活动 run 未清理时仍保留安全 guard，submit 被阻断，避免未知 writer。

### 请求身份
- 优先使用宿主显式 `requestId / id / messageId`。
- 当前 Pi `InputEvent` 不提供 requestId；回退使用宿主 `leaf` + `source` + `text` 事件指纹：
  - 同 leaf 同文本重复事件拒绝；
  - 同文本新 leaf 接受；
  - 同 leaf 不同文本接受（避免 queued/different 请求被误去重）。
- 不使用纯文本哈希作为独立请求唯一身份。

### G0 与风险升级
- 无预授权时不再直接失败：有 UI 时通过 `ctx.ui.select` 请求批准，缺失时回退 `ctx.ui.confirm`；拒绝/无 UI 明确阻断，不假批准。
- 风险下限 = `definition.risk.minimum`、模型选择 risk、任务意图下限三者的最大值；升级后的风险按新风险审批。
- G0 交互提示包含 workflow、risk、root、allowedPaths 和 goal。

### 授权边界
- 模型工具不再暴露 `cancel / recover / resume`；模型调用直接返回 user-only 错误。
- 真实用户仍通过 `/workflow cancel|recover|resume|approve|reject` 操作。
- 模型不能切换模式、解除 Plan、批准。

### Registry 与定义
- 删除 `DirectDefinition` 解析与执行分支、`chat.yaml`、`defaultDirectId`。
- 保留 7 个 managed 默认定义。
- Registry snapshot 运行时冻结；`definitions`/`blockedIds` 不暴露可变 Map/Set；catalog 返回冻结数组。

## 已更新测试

- `tests/e2e/guard.test.ts`
  - Native 默认透明、Plan/Auto guard 分离
  - Surf 研究工具允许/本地与 browser 阻断
  - same-batch select + write/edit/bash/task/debug/unknown 双向阻断
  - workflow 工具 defaultInactive 与多扩展 active tools 保留
  - Auto native 单请求回落
  - Pinned 不匹配阻断
- `tests/e2e/routing.test.ts`
  - Native/Auto/Pinned/use/unpin/off 优先级
  - 默认 settings mode 与坏 pinned 阻断
  - 显式 requestId 与 leaf 身份去重/同文新请求
  - extension/steer/followUp 不授权
  - G0 交互 reject/approve、风险升级、模型 cancel/recover 拒绝
  - G0 confirm 回退
- `tests/e2e/registry.test.ts`、`tests/contracts/schema.test.ts`、`tests/unit/workflow-catalog-v2.test.ts`
  - 项目覆盖信任/opt-in/reload
  - 7 managed 定义、Direct 拒绝、不可变 snapshot、坏配置不回退 Native

## 验证证据（本轮新鲜运行）

- `npm run typecheck`：PASS
- `npm test`：101/101 PASS
- `npm run build`：PASS
- `node docs/acceptance/2026-12-25-h3-v311/probes/h3-host-probe.mjs docs/acceptance/2026-12-25-h3-v311/probes/h3-host-probe.json`：PASS
  - 对当前 `bundle/index.js`（SHA-256 `12d4c491…`）的模拟 host 探针
  - 验证 Native 透明、工具 defaultInactive、身份去重/同文新请求、Auto native 回落、same-batch 屏障、G0 交互/风险升级、模型 cancel 拒绝、Pinned mismatch、off 后工具隐藏

## 首轮独立审查处置

首轮 reviewer 结论：0 P0 / 3 P1 / 多项 P2，H3 Exit NO。已在 `49baf37` 修复全部 P1 与多数 P2，详见 `resolution.md`：
- G0 风险升级保留窄 preauthorized allowedPaths，并展示实际 target/allowedPaths。
- 工具注册改为 Pi 真实 `defaultActive:false`（兼容 `defaultInactive`），并增加 `session_tree` 同步。
- 活动 run 期间 use/pin/unpin/off 需交互确认取消并安全对账；resume 清除 off 状态。
- definition/stages 深冻结；null leaf 身份兜底；pinned 缺 ID 阻断；Auto native 回落后禁止同请求 managed select；Plan 下拒绝 select；reject 同步工具可见性。

## 第二轮复审处置（见 resolution.md）
- 显式 use 失败保持请求级 guard fail-closed。
- 风险下限使用可信用户请求文本，模型 goal/risk 不能降级。
- blocked reconcile/inflight/finalizing run 在启动恢复时仍保持 guard 与工具可见。
- 模式切换取消复用 workspace disposition；pendingGoal 跨请求清理。

## 最终独立复审

第三轮 reviewer（H3ReviewerExit）结论：**0 P0 / 0 P1，H3 Exit YES**；两轮修复项均验证闭合。
- 详见 `final-review.md`。
- 非阻塞 P2/残差：extension 输入清除 `explicitUseGuard`、`/workflow use` 命令 goal 与请求文本的 floor 合并、workspace disposition 与 finalizing/pendingLease 分支测试、H0/H6 真实 packed 证据。

## 尚未覆盖 / 边界

- 未同步生产 `~/.pi/agent` bundle，需等独立审查与 H3 Exit 确认。
- `h3-host-probe` 使用宿主 mock 驱动当前 bundle，不是真实 Pi TUI/session 集成；真实 packed N01–N10 矩阵属于 H6。
- Pinned mismatch 与风险意图下限采用确定性文本信号，不引入额外模型分类请求；可能存在语言/任务覆盖盲区，需独立评审评估是否可接受。
- 活动 run 期间模式切换已补交互确认：无 UI/拒绝保持原模式；确认后取消 run 并安全对账。
- H0-01/H0-05 仍未完成全部 v3.1.1 基线；本报告只声明 H3 收口范围。
