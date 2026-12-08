# H4 完整 Playbook（H4-01 切片）

状态:H4-01 七 Playbook × 风险变体、受限 YAML v1、入口策略门禁完成。H4-02/03/04 未完成。

## H4-01 七 Playbook 与风险

| 能力 | 证据 |
|---|---|
| 7 家族 × simple/standard/complex | `builtinPlaybooks()` 21 个定义，`PlaybookRegistry` 全量校验 |
| 模式 | investigation/review→plan，feature/bug/refactoring/performance→coding，writing→writing |
| 变体阶段 | complex 含 spec/plan artifact+review+approval；实现策略 simple/standard=inline，complex=serial-sdd |
| 风险升级 | `effectiveRisk`：敏感/不可逆/迁移/auth→complex；公共 API/并发/新模块/性能关键→standard；不可降低 |
| 入口门禁 | 目标、scope、standard/complex 短计划、complex spec+plan 独立批准、Bug 复现或批准替代、Refactor 等效、Performance 目标/未达标阻断 |
| YAML v1 | 受限 flow/block stages；拒绝重复键、anchor/alias、merge key、多文档、tab |
| Host 接线 | `autoPlaybook` 按 family+risk 选择变体；`riskSignals` 只升级；`entry` 门禁不过则 `PLAYBOOK_ENTRY_BLOCKED`，不创建 run |
| 测试 | 5 项策略/YAML + 3 项 Host 接线；总测试 91/91 |

## H4-02 只读/写作产物与 fan-out

| 能力 | 证据 |
|---|---|
| 只读产物 | `ReadOnlyDrafts`：spec/plan/investigation/review/writing 仅内存/内容，无 Git 写；重复提交同摘要幂等，变更需新 revision |
| 复杂草稿独立评审 | complex 必须由非作者 reviewer 且摘要匹配；review fail → blocked；未 review 不得 approve |
| 审批绑定 | approval 必须绑定当前 artifact digest；旧摘要拒绝；replay 幂等 |
| fan-out 1..4 | 成员 ID 唯一；非法 schema/空 finding/越预算拒绝；Engine 生成稳定 finding ID（spec+member+localId） |
| 收集/重放 | localId 同成员重复拒绝；跨成员同名生成不同 ID；同结果重放幂等，变更拒绝 |
| 验证/合成 | verifier 不得是成员；必须有证据摘要；unknown finding/冲突结论拒绝；uncertain/缺失/失败成员 → partial，永不 complete |
| Host 接线 | `submit_artifact` 进入 ReadOnlyDrafts；complex 未独立评审返回 `review_required`；`review_artifact` 绑定 reviewer；`fanout_start/collect/verify/synthesize` 暴露为 workflow action |
| 测试 | 3 项只读产物 + 4 项 fan-out + 2 项 Host；总测试 100/100 |

## H4-03 Annotate v2 内容绑定审批

| 能力 | 证据 |
|---|---|
| 完整正文 | open 包 canonical 内容含 stage/path/revision/body/dependencyDigests；审批记录保存全文 |
| 显示字节 | ready/decision 必须携带与记录一致的 displayedDigest；不一致拒绝 |
| 决策 | approve/reject/feedback/edit/close；feedback/edit 保留 annotations；重复相同决策幂等，冲突拒绝 |
| 过期/旧窗口 | generation/revision/stage/protocol/dependency 变化拒绝；重复 ACK 不产生新 effect |
| 无 UI | begin 直接 `ANNOTATE_UI_REQUIRED`，不创建 pending approval |
| native fallback | `nativeFallbackDecision` 走同一 ready + durable decision 路径 |
| 扩展桥 | pi-annotate `pi-annotate:review:v2:*`：读取一次 bytes、hash 匹配 expectedDigest、ready 带 displayedDigest、decision 保留 annotations、旧 generation fence、close/shutdown 清理 |
| Host 切换 | `annotate: true` 时 submit_artifact 发 v2 open；Host 处理 ready/decision/close，durable 后写 approvals；`/workflow approve` 不再走 native confirm |
| 测试 | 5 项 coordinator + 1 项 Host + pi-annotate 5 项 v2 桥；workflow 108/108、annotate 33/33 |
| A12 真实 UI E2E | 真实 annotate HTTP server：读取完整正文、token/origin 校验、approve 一次 durable、重复/reload 409、feedback 保留 annotations |
| 显示摘要 | expectedDigest/displayedDigest 绑定文档 bytes，审批 targetDigest 绑定完整包；两者分离 |

## H4-04 LSP/DAP/Gate 独立能力

| 能力 | 证据 |
|---|---|
| LSP | fresh + revision 绑定才可作为证据；stale/unavailable/revision mismatch 拒绝；不接管 activeTools |
| DAP | 仅 bug-fix/performance 且显式授权 + cleanup confirmed 可用；不可用回退 logs/tests/static，不阻断通用流程 |
| Gate | workflow 批准不等于 Gate 授权；Gate yolo 不等于工程批准，strict 下拒绝；Gate 缺失明确失败 |
| 能力组合 | 可选 LSP/DAP/Annotate/Todo 缺失不阻断 Core；managed Bash 必须 Gate allow |
| Playbook 回归 | 21 个 Playbook 的 G0–G5 由实际阶段推导，无 task-loop 不要求 G3；complex 含 G1/G2，review 含 G4 |
| 测试 | 5 项；总测试 113/113 |

## 未完成（H4 余项）

- A24 H0-06 provider/fixture 冻结后的真实模型 Feature/Bug/Writing/Investigation 正向 fixture；faux 负路由。
- Engine 做阶段执行时尚未重复校验入口证据（Host 已拦截）；packed 产品路径需实际加载内置 registry。
- H4-02 余项：真实只读成员委派（当前 Host 接收成员结果）与 partial report 交付面。
- H4-03 余项：实际 rendered TUI/Glimpse 窗口人工验收（HTTP UI 后端已 E2E）。
- H4 Exit 余项：A24 真实模型固定正向 fixture 与 faux 负路由（依赖 H0-06 冻结）；H4-02 真实只读成员委派与 partial report 交付面；rendered TUI/Glimpse 人工验收。
