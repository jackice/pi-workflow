# H3 独立审查处置记录

首轮 reviewer（H3Reviewer）结论：**NO — 0 P0 / 3 P1 / 多项 P2**。
修复提交：`49baf37965`（基于 `62269f4`）。

## P1 处置

### P1-1 G0 交互批准丢失窄 preauthorized allowedPaths，授予 root 全范围
- 状态：**已修复**
- 修复：
  - `activateManagedSelection` 先收集同 root 的 preauthorized scopes；风险升级需要交互批准时，使用现有 root scopes 的 allowedPaths 并集作为拟批准范围；无 preauth 才使用 `['.']`。
  - G0 prompt 明确展示 `allowedPaths` 与 `target`。
  - 批准后保留拟批准的 allowedPaths，不扩大到 root 全范围。
- 测试：
  - `tests/e2e/routing.test.ts` `[T03/Q08] G0 escalation preserves narrower preauthorized allowedPaths instead of granting root`
  - 验证 prompt 显示 `allowedPaths=["README.md"]`、`target=response`，批准后 run `risk=complex` 且 `allowedPaths=['README.md']`。

### P1-2 Pi API 字段错误：`defaultInactive` vs `defaultActive`
- 状态：**已修复**
- 修复：
  - 工具注册同时设置 `defaultActive: false`（Pi 1.9.x 真实字段）和 `defaultInactive: true`（当前本地 oh-my-pi 字段），兼容两套宿主类型。
  - `V3HostPi.registerTool` 类型补充 `defaultActive?: boolean`。
  - 增加 `session_tree` 事件重新同步工具可见性，防止 session tree navigate 后恢复注册态工具导致 dye leak。
- 测试/探针：
  - `tests/e2e/guard.test.ts` 断言 `toolDefaultActive() === false` 与 `toolDefaultInactive() === true`。
  - `h3-host-probe` native check 同时验证 defaultActive/defaultInactive 与 Native 下 workflow tool 不可见。

### P1-3 活动 run 时 `/workflow off` 状态矛盾；resume 不清除 off
- 状态：**已修复**
- 修复：
  - 新增 `confirmModeSwitch`：活动 run 存在时，`use/pin/unpin/off` 先要求用户通过 `ui.select` 或 `ui.confirm` 确认取消活动 run 并安全对账（engine.cancel + workspace disposition/guard 更新）；无 UI 或拒绝则保持当前模式并报错。
  - `/workflow resume` / `recover` 成功后清除 `explicitlyOff`，恢复后可正常 submit。
  - 补充 `/workflow reject` 后工具可见性同步。
- 测试：
  - `tests/e2e/simple.test.ts` `[T04/R3]` 覆盖：无 UI off 拒绝、保留 active guard；有 UI 确认后取消 run、切 Native、run 终态 cancelled。

## P2 处置

### P2-1 Registry snapshot 浅冻结，嵌套 definition/stages 可被外部修改（Q09）
- 状态：**已修复**
- 修复：
  - `validateWorkflowDefinition` 返回 deepFreeze 后的 definition（含 variants/stages）。
  - loader 返回冻结的 LoadedDefinition。
  - 测试断言 `snapshot.get('feature')`、嵌套 `stages` 均已冻结，push 抛 TypeError。

### P2-2 null leaf 无身份去重回归；Pi InputEvent 无 requestId
- 状态：**已修复（保留真实 Pi 身份边界说明）**
- 修复：
  - null/空 leaf 使用 `'no-leaf'` 哨兵；身份指纹 `leaf:${leafKey}:source:${source}:text:${text}`，仍不使用纯文本哈希作为唯一身份。
  - 新增测试：null leaf 下同文重复事件被拒绝、不同文本被接受。
- 边界：Pi `InputEvent` 仍无 requestId；该策略是宿主 leaf 身份 + 事件指纹兜底，真实 Pi 事件顺序证据仍在 H0/H6 真实 packed 验证中。

### P2-3 `mode: pinned` 缺 pinnedId 静默 Native
- 状态：**已修复**
- 修复：初始为 pinned 时缺 ID 仍保持 `{kind:'pinned', workflowId:''}`，触发明确 blocked，不降级 Native。
- 测试：`routing.test.ts` N04 覆盖 `{mode:'pinned'}` 无 ID 与不存在 ID 均 blocked、write 被阻断。

### P2-4 风险下限未知默认 simple、关键词覆盖窄
- 状态：**部分缓解（保留 residual）**
- 修复：扩展复杂风险关键词（迁移、并发、安全审计、公开 API、multi-module、system-wide 等）。
- Residual：仍为确定性文本信号，不引入额外模型分类请求；未知语义可能低估风险，需后续 H0 冻结可信风险合同（已在报告中列为边界）。

### P2-5 Auto native 回落后同请求再次 managed select & side effects
- 状态：**已修复**
- 修复：`autoNativeRouted()` 后拒绝 managed `workflow.select`，提示 native fallback 对当前请求终态；新请求才可重新路由。
- 测试：`guard.test.ts` 覆盖 native fallback 后同请求 managed select 被拒绝。

### P2-6 Pinned mismatch 启发式误伤合法任务
- 状态：**部分缓解（保留 residual）**
- 修复：扩展 codeIntent（feature/新功能/功能开发/API）减少 “write documentation for this feature” 误判；维持 fail-closed 阻断并提示澄清/re-pin。
- Residual：仍是确定性文本信号，可能误伤/漏判，已在报告列为边界。

### P2-7 `/workflow reject` 缺少工具可见性同步
- 状态：**已修复**
- 修复：reject 分支补 `await syncToolVisibility()`。

### P2-8 Plan 下模型 workflow.select 未阻断
- 状态：**已修复**
- 修复：`workflow.select` 首先检查 `executionConstraint === 'plan'` 并返回只读错误。
- 测试：`guard.test.ts` Plan 场景覆盖。

## 剩余风险（不阻塞 H3 代码收口但需明确）
- H0 总体仍非 PASS（H0-01/H0-05 剩余项）；本次只收口 H3 相关实现与授权语义。
- 真实 Pi TUI/真实 InputEvent/session_tree 行为目前由 mock host 探针覆盖，需 H6 真实 packed 验证补充。
- Pinned mismatch 与风险下限仍为确定性文本启发式。
- 生产 bundle 未同步；等复审与 H3 Exit 确认后再切换。


---

# 第二轮复审处置

第二轮 reviewer（H3ReviewerFinal）结论：0 P0 / 3 P1 / 2 P2，H3 Exit NO。
修复提交：`763ec5df4e`（基于 `49baf37`）。

## P1

### P1-1 显式 use 激活失败后 Native guard 丢失
- 状态：**已修复**
- 修复：记录请求级 `explicitUseGuard`；本请求消费 pendingUse 时置 true，激活成功清除，失败/reject/no-UI/引擎错误保持 true 直至下一真实请求；`guardActive()` 纳入该标记。
- 测试：`routing.test.ts` 覆盖 Native 下 explicit use 无预授权失败后 write/bash/user_bash 均被阻断、read 放行、下一请求恢复 Native。

### P1-2 风险下限基于模型 goal，可被模型 simple 降级
- 状态：**已修复**
- 修复：`activateManagedSelection` 增加 trustedGoal 与 requestRisk 参数；from `before_agent_start` 使用用户真实请求文本/命令 goal；from `workflow.select` 使用 `currentRequest.text`，模型 goal/risk 只可叠加不可降低 floor；模型风险不再写入持久 `selectedRisk`。
- 测试：`routing.test.ts` 覆盖复杂中文用户请求 + 模型提供 `goal:'更新认证', risk:'simple'` 仍升级为 complex 并触发 G0 交互。

### P1-3 blocked/inflight journal run 被当作已关闭、Native 遗忘未知 writer/lease
- 状态：**已修复**
- 修复：
  - 新增 `isReconcileBlocked` / `runIsUnresolved` / `latestUnresolvedRun`。
  - blocked run 仅当存在 inflight/pendingLease 或 RECONCILE/LEASE/FINALIZE 阻断时视为 unresolved；普通业务 blocked 仍关闭。
  - `activeRunIsOpen` 改为 unresolved 判断；`session_start` 扫描当前 session 的 unresolved run（含 blocked reconcile、inflight、finalizing）并恢复 activeRun/guard/tool。
- 测试：`routing.test.ts` 覆盖重启加载 reconcile-blocked + inflight run 后 Native 仍注入 active run、workflow 工具可见、write/user_bash 被阻断。

## P2

### P2-1 模式切换取消缺少 workspace disposition
- 状态：**已修复**
- 修复：抽取 `cancelRunWithDisposition`，`/workflow cancel` 与 `confirmModeSwitch` 共用，serial-sdd workspace 会写 `workspace-dispositions/<runId>.json`。

### P2-2 pendingGoal 在 early return 残留
- 状态：**已修复**
- 修复：新请求 `input` 启动时清理 `pendingGoal`；Plan/active/pinned mismatch/Auto route/selection 缺失等 early return 显式清理；测试覆盖 previous goal 后 slash prompt 不继承旧目标。

## 当前验证
- `npm run typecheck`：PASS
- `npm test`：101/101 PASS
- `npm run build`：PASS
- `h3-host-probe`：PASS，bundle SHA-256 `12d4c4918fa693eafe38d020e0f34e2cf6e0fd7f84bd301cddcc4ebd85ea9f8b`


---

# 第三轮最终复审

第三轮 reviewer（H3ReviewerExit）结论：**0 P0 / 0 P1，H3 Exit YES**。
验证范围：`763ec5d` 对第二轮 3 个 P1、2 个 P2 的修复，以及第一轮 P1（G0 allowedPaths、defaultActive/session_tree、模式切换确认/resume off）保持。

非阻塞 residual（不阻塞 H3 Exit）：
- `explicitUseGuard` 仅在 interactive/rpc 请求清除；extension 触发下一轮可能短暂保留 fail-closed guard。
- `/workflow use <id> <goal>` 命令 goal 覆盖 request text 的 floor 输入；模型仍不能降级。
- 工作区 disposition（模式切换取消）与 finalizing/pendingLease-only 启动恢复仅由源码验证，缺专门测试。
- `pendingGoal` 回归测试覆盖偏弱。
- `H3-report.md` 旧哈希已修正。
- H0 总体验收仍非 PASS（H0-01/H0-05 剩余）；真实 Pi input/tool activation/TUI packed 证据需 H6 补。
