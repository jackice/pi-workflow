# ADR 0002：H2 Writing 六分支与 schema/engine 对齐修正

- 状态：Accepted（H2 实施修正；来自 H2 离散验证发现）
- 日期：2026-12-29
- 关联：`docs/v320/contract.md` §5.4、`workflows/writing.yaml`、`scripts/generate-default-yaml.mjs`、`tests/contracts/v320-invariants.test.ts`

## 背景

H1 冻结的 writing 分支表在 H2 schema 编译验证时发现两处与 `schema.ts` 质量规则/engine 顺序不一致：

1. complex-project-file 缺少 `spec-review` / `plan-review` 节点，但 complex 写路径要求 independent spec/plan review；
2. complex-response 把 `final-review` 放在 `verify` 前，而同一 variant 的 project-file 分支要求 final review 位于 integration verify 之后（单 variant 无法同时按两种顺序执行）。

## 决策

- complex-project-file 增加 `spec-review`、`plan-review`，顺序为：
  `research → outline → outline-approval → draft → editorial-review → spec → spec-review → spec-approval → plan → plan-review → plan-approval → polish → deliver-file → verify → final-review → complete`
- complex-response 的 `verify` 在 `final-review` 前：
  `research → outline → outline-approval → draft → editorial-review → spec → spec-review → spec-approval → polish → verify → final-review → complete`
- `final-review` 对两个 target 均存在，target 为 `review-input`，inputs 绑定 `final-copy/draft/editorial-findings`；H4/H5 实现真实 document review 语义。
- writing 分支 complete 阶段 ID 统一为 `complete`（与 H1 fixtures/contract 一致）；其余六个 built-in 保留既有 `done` ID，避免无关 baseline 变更。
- H1 red 测试的 expected 集合同步更新；本 ADR 是"实现中发现 H1 契约内部不一致"的明确修订，不静默弱化质量门禁（新增而非删除审阅）。

## 影响

- H2 所有 7 built-in YAML 均由 `scripts/generate-default-yaml.mjs` 生成并 parse/validate 通过。
- 旧 baseline 测试中写作相关 driver/reviewer fixtures 需适配新增审阅/审批阶段；断言与质量要求保留。
- H7 fixture/UI 映射不变（V03/V11 stage 集合仍为 contract 所列有效顶层集合；复杂分支不在 H7 现有冻结 V03/V11 场景内）。
