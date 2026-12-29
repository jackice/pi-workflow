# Pi Workflow v3.2.0 — H2 实施报告

日期：2026-12-29  
基线：H1 冻结提交 `6b1033db`（`H1 CONTRACT FROZEN — OK TO ENTER H2`）；H2 工作树变更待复审/提交。  
范围：实施计划 §4 H2-1..H2-5、H2 Gate A04/A07/A08、ADR 0002（writing 分支与 schema/engine 对齐）。

## 1. 交付摘要

### H2-1 声明式分支测试与负向验证

新增 `tests/unit/v320-branches.test.ts`（7/7 pass）：

- 7 个内置 YAML 与生成器输出逐文件一致；每个内置 workflow 每个 variant 均通过 schema/compile（含 definitionDigest 绑定）。
- writing 六条 effective path（3 risk × 2 target）精确 stage ID、有效策略、独立审阅/verify/complete 断言。
- 负向覆盖：重复 stage ID、缺失 complete、非法 strategy、risk 降级/缺 variant、budget 超限、未知 stage kind、非法/未知 `ui.icon`、`review.inputs` forward/dangling 与条件过滤后 dangling。
- 旧有效 v3 schema（无 ui/review.inputs）保持可读与可编译。

### H2-2 schema 扩展与 activation 角色校验

- `src/workflow/schema.ts`
  - 新增 `WORKFLOW_ICONS`（8 semantic keys，默认 `workflow`）与可选顶层 `ui.icon` 严格 schema；未知 key/字段拒绝。
  - 新增 `ReviewStage.inputs`：只允许前序 artifact，target 仍为主审阅对象；前向/dangling 及 target 过滤后不可用引用拒绝。
  - 新增 `rolesUsedByDefinition` / `missingWorkflowRoles`（排除 `main`，覆盖 agent/reviewer/fanout/verifier）。
  - `loader.ts` 的 `definitionDigest` 改为 canonical `digestWorkflowDefinition`，与 Engine/Registry digest 一致。
  - `registry.ts` catalog 暴露 `icon`（缺省 workflow）。
- `src/workflow/engine.ts` + `host.ts`
  - `AgentPort` 增加可选 `listRoles()`，runtime adapter 用 `listAgents` 提供角色列表。
  - Host `roleRegistry`/`listRoles` 在 G0/正式激活前校验定义角色；缺失返回 `ROLE_UNAVAILABLE:<role>`，不 fallback，不创建 run；查询失败返回 `ROLE_REGISTRY_UNAVAILABLE`。
  - Document response 的 `verify` 暂不在 H2 强制代码 check（H4 交付文档 verifier；不伪造通过证据），现有 writing response 行为保持。

### H2-3 Registry / Loader 快照

- loader 优先级/trust/opt-in/invalid 不 fallback 沿用 H1 测试，并新增 H2 回归：
  - snapshot definitionDigest 等于 canonical digest；catalog 含声明式 icon；
  - 热编辑 YAML 不改已建 snapshot/digest；reload 新 snapshot 才变化。

### H2-4 7 个内置 YAML 与唯一生成源

- 重写 `scripts/generate-default-yaml.mjs` 为 v3 唯一事实源（导入无写副作用，直接执行才写 `workflows/*.yaml`），新增 `scripts/generate-default-yaml.d.mts`。
- 7 内置 YAML 已由脚本生成：
  - ui.icon：feature=code、bug-fix=bug、refactoring=branch、performance=gauge、investigation=search、review=shield、writing=pen。
  - 为 code/investigation/review 审阅阶段补充 `review.inputs` 前序上下文。
  - writing 六分支按 `contract.md` + ADR 0002 落地：
    - simple/standard：research → outline →（standard outline-approval）→ draft → editorial-review → polish →（project-output deliver-file）→ verify → complete
    - complex response：… → spec → spec-review → spec-approval → polish → verify → final-review → complete
    - complex project-file：… → plan → plan-review → plan-approval → polish → deliver-file → verify → final-review → complete
- README 补充 v3.2 YAML discovery 优先级、唯一生成源、ui.icon/review.inputs、activation 角色诊断。

### H2-5 自定义 document/report 与 custom role fixture

- 新增 `tests/fixtures/v320/custom-document.yaml`、`tests/fixtures/v320/custom-report.yaml`：
  - 自定义 document/report 工作流无需修改 TS 即可 load/validate/compile；
  - custom role 被声明并通过 `rolesUsedByDefinition` 收集；
  - Host 激活：缺失 `custom-reviewer` 返回 `ROLE_UNAVAILABLE:custom-reviewer` 且不创建 run；角色齐备则正常激活。

### ADR

- 新增 `docs/v320/adr/0002-h2-writing-branch-alignment.md`：修正 H1 冻结 writing 分支内部不一致（complex 补 spec-review/plan-review；final-review 统一在 verify 后；writing complete stage ID 统一为 `complete`）。

## 2. H2 Gate 映射

| Gate | 结果 | 证据 |
|---|---|---|
| A04（角色/registry） | PASS（H2 范围） | `v320-branches.test.ts` custom role/roleRegistry 缺失诊断；`agent-binding.test.ts`; H0-03 |
| A07（YAML 七 kind/六 writing 分支/非法定义） | PASS（H2 范围） | `v320-branches.test.ts` 7/7；所有内置 variants compile；负向 schema 断言；ADR 0002 |
| A08（自定义/覆盖/快照/无需 TS） | PASS（H2 范围） | loader/registry/热编辑 snapshot 测试；custom document/report fixtures；`v320-h1-contract` loader 优先级回归 |

## 3. 验证证据

- `docs/v320/h2-evidence/branches.log`：`v320-branches.test.ts` **7 pass / 0 fail**
- `docs/v320/h2-evidence/contracts.log`：全部 contracts（不含 H1 red baseline）**39 pass / 0 fail**
- `docs/v320/h2-evidence/unit.log`：全部 unit **16 pass / 0 fail**
- `docs/v320/h2-evidence/regression.log`：全部 tests 除 `v320-invariants` red baseline：**165 pass / 0 fail**
- `docs/v320/h2-evidence/typecheck.log`：exit 0
- `docs/v320/h2-evidence/red-baseline.log`：`v320-invariants.test.ts` **4 pass / 5 fail**（H2 已解决 ui.icon/review.inputs/writing branches 3 项；剩余 5 项是 H3/H4/H6 输入）
- `docs/v320/h1-evidence-manifest.json`：因 H1 契约/测试按 H2 事实更新已重建哈希；H1 历史冻结提交仍在 `6b1033db`。

## 4. 已调整的旧 baseline 测试

writing 合同从 v3.1.2 旧链升级为 v3.2 六分支后，以下旧测试的通用 driver/reviewer/agent 夹具适配新审阅/审批阶段（断言与质量要求保留，未删断言）：

- `tests/e2e/variants.test.ts`：drive 支持 awaiting-approval；spec artifact/review dimensions 按 target 提供。
- `tests/e2e/workflows.test.ts`：mainContent 支持 spec；writing project-file 用新 stage id `deliver-file`；document review dimensions 按 target 提供；spec agent 返回有效 spec。

## 5. 独立复审（H2 Gate）

- `docs/v320/h2-review-handoff.md` 交由 OMP `reviewer` 只读复审；结论：**P0=0、P1=0，`H2 ACCEPTED — OK TO ENTER H3`**。
- 复审提出的 3 项 P2 已在后续修复并加入 `v320-branches.test.ts` 断言：
  1. `review.inputs` 现已进入 `ReviewerPort.review(input.inputs)`、review packageDigest，并在 Host runtime reviewer prompt 输出；`reviewPackageDigest` 与 `reviewMatchesSnapshot` 共用绑定逻辑（同时保留 dual-pass snapshotDigest 兼容）。
  2. 角色校验改为 fail-closed：需要非 `main` 角色且无 role provider 时返回 `ROLE_REGISTRY_UNAVAILABLE`，不创建 run；测试 Host 默认角色表覆盖既有测试。
  3. `PUBLISHED_REQUIREMENTS.writing.simple/standard` 补上 `independent-review`，全 ID override 删除要求会被拒绝并已加负向断言。
- 其他非阻断提示：report 自定义 verify 条件已收紧为仅 document response 暂不跑代码 check；generator plain scalar 已加 indicator/boolean 安全转义。

## 6. 未完成/后续阶段

- H1 red 剩余 5 项：Managed research 研究能力保持（H3）、自然语言 target（H3）、document nonGit/CHECK_MANIFEST（H4）、non-Git baseline（H4）、epoch/revision identity（H6）。
- H4 仍需实现真实 document verifier / response delivery seal / parse5；当前 H2 的 document response verify 只是不强制代码 check，不宣称文档验证完成。
- H3/H4/H5/H6/H7/H8/H9 产品实现全部未开始或未完成。
