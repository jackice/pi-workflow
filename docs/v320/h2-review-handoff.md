# H2 独立复审交接包

## Review Handoff

**目标**
- 只读复审 H2 声明式 YAML/Registry/schema/角色校验实现是否满足计划 H2-1..H2-5 与 Gate A04/A07/A08。
- 重点：7 内置 YAML 与生成器唯一事实源、writing 六分支与 ADR 0002、ui.icon/review.inputs 严格 schema、loader/registry digest snapshot、activation 角色缺失诊断（不 fallback）、自定义 document/report fixture、旧 baseline 变化是否保留质量断言。
- 非目标：H1 red 剩余 H3/H4/H6 项；H3–H9 产品实现。

**范围**
- `docs/v320/h2-report.md`、`docs/v320/adr/0002-h2-writing-branch-alignment.md`、`docs/v320/contract.md` §5.4/H2 更新
- `src/workflow/schema.ts`、`loader.ts`、`registry.ts`、`engine.ts`、`host.ts`
- `scripts/generate-default-yaml.mjs` + `.d.mts`、`workflows/*.yaml`
- `tests/unit/v320-branches.test.ts`、`tests/fixtures/v320/custom-document.yaml`、`custom-report.yaml`
- 旧测试适配：`tests/e2e/variants.test.ts`、`tests/e2e/workflows.test.ts`
- 证据：`docs/v320/h2-evidence/*.log`、`README.md` H2 说明

**验证证据**
- `v320-branches.test.ts`：6/6 pass
- contracts（不含 red baseline）：39 pass / 0 fail
- unit：15 pass / 0 fail；regression（不含 red）：164 pass / 0 fail
- typecheck：exit 0
- `docs/v320/h2-evidence/red-baseline.log`：4 pass / 5 fail（H3/H4/H6 输入）

**产出要求**
- 只读复审；按 P0/P1/P2 列出文件:行号/证据/建议；若非阻断可进入 H3，请明确写出 `H2 ACCEPTED — OK TO ENTER H3` 并列出非阻断限制。
- 不要修改文件；不要运行完整 suite。
