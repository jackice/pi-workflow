# R0 冻结：唯一 Workflow v3 Schema 合同（2026-12-23）

依据：`dotfiles/docs/pi-workflow/pi-workflow-v3.0-design-implementation-plan.md` §4.1–4.4。R1 的唯一 runtime validator 必须按此实现；不并存 v1/v2 parser、不兼容旧字段别名。

## 顶层字段（白名单，未知 key 拒绝）

| 字段 | 类型/约束 |
|---|---|
| `version` | 仅 `3` |
| `id` | 小写 kebab-case，1..64 |
| `name` | 非空字符串 |
| `description` | 非空字符串 |
| `execution` | `direct` \| `managed` |
| `access` | `read-only` \| `write` |

### Direct

允许且只允许：`version,id,name,description,execution:'direct',access:'read-only',agent:'main',instructions`。

- `instructions` 非空；
- 禁止 `variants` / `delivery` / `risk` / `stages` / `budget` / `targets`；
- 无工程 Run，只读工具范围由 Host guard 约束。

### Managed

允许且只允许：`version,id,name,description,execution:'managed',access,delivery,risk,variants[,targets]`。

- `delivery`: `code` \| `document` \| `report`。
- `risk`: `{ minimum: simple|standard|complex }`（白名单 key）。
- `access`: `report` 固定 `read-only`；`code` 固定 `write`；`document` 允许 `read-only` 或 `write`。
- `targets` 仅 `document` 允许：write document 必须显式 `[response, project-file]` 或 `[project-file]`；read-only document 隐含 `response`。其他 delivery 禁止 `targets`。
- `variants`: 键仅 `simple/standard/complex`；所有 `>= minimum` 的变体必须存在；禁止低于 minimum 的变体。风险变体必须完整替换定义，不从旧版本/TS fallback 偷取。

## Variant

允许 key：`strategy, requires, stages[, budget]`。

- `strategy`: `readonly` \| `inline` \| `serial-sdd`。
- `requires`: 数组（去重），取值 `regression,equivalence,benchmark,independent-review,dual-pass-review`。
- `stages`: 非空有序数组，最多 32 个；stage id 唯一；唯一 `complete` 且必须在末尾；`complete` 禁止 `when`。
- `budget`（可选）: `{maxDelegations,maxRepairRounds,maxParallel}`，默认 `16/3/4`；只能缩小不能扩大：`maxDelegations <= 16`、`maxRepairRounds <= 3`、`maxParallel` 1..4。
- 约束：
  - report / 只读 document 只能 `readonly`，且不能含 `task-loop` / write 阶段；
  - write code Simple/Standard 允许 `inline` 或 `serial-sdd`，Complex 必须 `serial-sdd`；
  - write document 的 response 路径实际策略固定 `readonly`（按冻结 target 过滤后不得有 task-loop/write 阶段）；project-file Simple 为 `inline`、Standard/Complex 为 `serial-sdd`；
  - `when` 仅允许值 `project-output`，仅允许用于 write document 的 file-only stages；按 G0 冻结 target 编译过滤后重新校验全部引用、门禁与 complete。

## Stage 七种（字段白名单）

| kind | 必填专用字段 | 约束 |
|---|---|---|
| `agent` | `agent`（main 或 Role ID）、`task`、`output:{id,type}`，可选 `inputs` | 输出类型封闭；inputs 只能引用以前阶段输出 |
| `approval` | `target` | 之前产物 ID；必须有人类真实批准，不能由模型提交 |
| `task-loop` | `agent`、`strategy`（必须等于 variant strategy）；可选 `reviewer` | 受管代码必须 reviewer（非 main）；Simple/Standard 文档可省；声明 reviewer 时必须通过；`strategy` 与 variant 一致 |
| `verify` | `scope: task\|integration` | Check adapter 真实执行，不唤醒模型 |
| `review` | `agent`（非 main）、`target`（之前产物 ID 或 `changeset`/`review-input`）；可选 `output:{id,type:review}` | fresh independent review；未声明 output 时由 Engine 持久化 stageId 绑定 receipt |
| `fanout` | `agents`（1..4 Role ID）、`tasks`（同长度非空文本）、`verifier`（非 main Role ID）、`output:{id,type:findings}` | 固定 collect+verify；readonly；verifier 必须 fresh |
| `complete` | 无专用字段 | 唯一且末尾，无 condition |

通用字段：`id`、`kind`、可选 `when`。禁止任意 `next/goto/parallel/condition`；模型 Stage 中禁止 `skill/skills/stageSkill`。

输出类型封闭：`requirements, spec, plan, report, document, review, findings`。

- `requirements`: `{goal,acceptance[],scopeProposal[]}`
- `spec`: `{summary,design,acceptance[],risks[]}`
- `plan`: `{tasks[]}`，task = `{id,title,brief,dependencies[],ownedPaths[],acceptance[],checkIds[]}`
- `report` / `document`: `{body,coverage[],evidenceRefs[]}`
- `review` / `findings`: §9 schema（verdict/dimensions/findings/coverage/reviewedPackageDigest 等）

引用规则：所有 artifact input / approval target / review target 必须指向以前阶段输出；输出 ID 唯一；未知/重复/前向引用拒绝；保留标准输入 `changeset/review-input/current-goal/authorized-scope/check-manifest` 不能作为输出 ID 覆盖。会话主模型自然语言不能替代 structured submit。

## 强制门禁编译约束

- code 所有 variants 必须含：`task-loop -> verify(integration) -> review(changeset|final) -> complete`。
- Complex write 必须含顺序：`agent(output spec) -> review(target spec) -> approval(target spec) -> agent(output plan) -> review(target plan) -> approval(target plan) -> task-loop -> verify(integration) -> review -> complete`（且 final review/verify）。
- Standard write 在 G0 冻结短计划（含 plan 输出）；Simple 仅最小任务 + 真实检查（code 仍有 task-loop/verify/review/complete）。
- write document Complex 必须 project-file 分支有 task-loop（reviewer 必需）、verify、final review，response 分支无写阶段。
- 不将 YAML 作为 Gate 开关：mandatory 顺序、scope/审批、cleanup、review 独立性由 Engine 程序强制判断；Definition 只能增加 `requires`，不能删除强制门禁。

## 元数据限额

最多 128 个有效定义；单文件最多 64 KiB；每 variant 最多 32 stages；严格 YAML：拒绝 tabs（除 block scalar 内容）、alias/anchor/tag/merge、重复 key、多文档、非法编码；超限诊断而非截断。限额调整需 schema/测试变更。

## R0 状态

- 该合同已冻结为 R1 实现合同；R1 实现 `src/workflow/schema.ts`、严格 YAML parser/loader/registry 与 8 份 YAML，并使用 `tests/r0/v3-schema-red.test.ts` 迁移为长期 T01 contract test。
- 当前旧 `src/playbooks/*` 与 22 个 family YAML 仍存在，R1 必须删除/替换，不得作为 v3 fallback。
