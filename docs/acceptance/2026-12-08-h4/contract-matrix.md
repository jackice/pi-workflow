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

## 未完成（H4 余项）

- A24 H0-06 provider/fixture 冻结后的真实模型 Feature/Bug/Writing/Investigation 正向 fixture；faux 负路由。
- Engine 做阶段执行时尚未重复校验入口证据（Host 已拦截）；packed 产品路径需实际加载内置 registry。
- H4-02：Writing/Plan/Investigation/Review 只读产物、复杂草稿独立评审、fan-out collect/verify/synthesize、partial report。
- H4-03：Annotate v2 审批；H4-04：LSP/DAP/Gate 独立。
