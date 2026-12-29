# ADR 0001：H1 v3.2.0 契约与视觉 snapshot 冻结

- 状态：Accepted（H1 冻结；第三轮独立复审 P0=0/P1=0，结论 `H1 CONTRACT FROZEN — OK TO ENTER H2`，见 `docs/v320/h1-rereview.md`）
- 日期：2026-12-29
- 相关：`docs/v320/contract.md`、`docs/v320/h1-evidence-map.md`、`docs/v320/h1-review.md`、`docs/v320/h1-scenario-matrix.md`、`docs/v320/performance-budget-v320.json`、`docs/v320/h1-receipt-signature.md`、`docs/v320/h0-report.md`

## 决策

1. **默认透传**：新 session 默认 `enabled=true + native + default`；Auto 只由真实用户显式启用或用户明确配置，模型不得在 Auto 下自行选择 Native 绕过质量门禁。
2. **能力/权限/质量三分**：Managed 保留 Pi 原生工具/Skill 发现；外部 approval-gate deny 必须保持；质量门禁不以全局工具白名单实现。
3. **目标事实源**：显式命令 > 自然语言交付意图 > 合法默认；`project-file` 需求不得静默落为 `response`；Goal/Scope/Risk/epoch 变更必须重新校验证据与授权。
4. **文档与代码质量解耦**：Document 不强制 Git/red-green/SDD worktree；Code 不降 Git/check manifest/red-green；document `project-file` 使用真实文件解析（`parse5`）与交付读回，不用正则冒充 parser。
5. **声明式 schema v3 冻结**：七种 stage kind 不变；H2 实现可选顶层 `ui.icon`（八个 semantic key、默认 `workflow`）与 `review.inputs`（仅已存在 artifact，禁止前向/dangling）；非法定义显式诊断，不 silent fallback。
6. **旧数据策略**：v1 journal 记录保持可读；结构不完整/不能安全恢复的旧 active run 显式 `blocked`（`LEGACY_RUN_EXPLICIT_RESTART_REQUIRED`）或由用户结束新建，不伪转换、不自动续跑。旧有效 v3 YAML 保持可读。
7. **回执签名**：Pi RPC envelope 不是业务 receipt；Workflow 业务 receipt 由受信适配器生成并绑定 run/epoch/stage/实际 digest，先 journal 后推进。实际 Pi 字段基线见 `h1-receipt-signature.md`。
8. **Projection 兼容**：保留 `workflow:projection:v2` 旧字段与类型；新增可选 `flowV320` 供 TUI，订阅/取消订阅/旧事件过滤/headless 文本规则冻结。
9. **视觉 snapshot 冻结**：V01–V15 fixtures + tokens + 26 个 `.snap`/`.style.json` 由 `scripts/v320-h1-fixtures.mjs` 参考 render path 生成；布局变化需先 ADR/规范更新，禁止 regression 后批量更新 snapshot。
10. **性能阈值**：保留 `performance-budget.json` 全部阈值（H0-01 已实测）；新增 v3.2 阈值见 `docs/v320/performance-budget-v320.json`，新指标先冻结为 `provisional_pending_H8_measurement`，不冒充 H0 已测，H8 按平台/热身/样本/RSS/handles 协议验证且不得放宽。
11. **未验证不冒充完成**：H0 探针与 H1 red 仅证明接缝/缺陷；R01–R09 产品验收分阶段在 H3–H9 关闭；Grok Bot 不可核实，不作为依赖。

## 后果与边界

- 好处：H2–H9 有稳定契约/分母/视觉基准，防止实现漂移和静默弱化。
- 代价：视觉与 scenario 变更需要 ADR/独立复审；旧 active run 不自动迁移，可能要求用户显式重启。
- 明确不在 H1 实施：H2 schema/YAML/Registry、H3 Host 能力/路由/目标/G0、H4 交付、H5 Task/Review、H6 revision/recovery、H7 TUI renderer、H8 全量实装、H9 多模型质检；H1 只冻结契约/red/fixtures/证据与复审门禁。

## 验证入口

- `docs/v320/h1-evidence-manifest.json`（文件哈希/命令/映射）
- `tests/contracts/v320-h1-contract.test.ts`、`v320-h1-fixtures.test.ts`、`v320-h1-manifest.test.ts`、`v320-invariants.test.ts`
- 独立复审记录：`docs/v320/h1-rereview.md`
