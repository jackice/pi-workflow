# H7-03 Candidate Review Handoff

## 目标
对 H7 候选（pi-workflow/pi-subagents/pi-annotate 当前提交）做独立 spec/design/implementation/quality review，判断 Candidate Evidence 是否可放行生产授权；找 P0/P1，不要求执行生产切换。

## 范围
- pi-workflow: `src/**`, `scripts/h7-*.mjs`, `index.ts`, `docs/acceptance/2026-12-08-h7/**`, `docs/acceptance/2026-12-08-h6/**`
- pi-subagents: `src/runtime/subagent-service.ts`, `src/integration/subagent-tool.ts`, `src/api/facade-v2.ts`, `src/worktree/managed.ts`, recovery/journal, tests
- pi-annotate: `workflow-review.ts`, `server.ts`
- Out of scope: H7-04 production reinstall/rollback, new feature work.

## 计划依据
- `dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.4.md` §11.9, §12.2/12.5, A21-A27/A30/A32
- `docs/acceptance/2026-12-08-h7/contract-matrix.md`
- `docs/acceptance/2026-12-08-h6/architecture-review.md`

## 实现摘要
- H7-01 validator/preflight PASS；H7-02 real model direct + managed SDD PASS.
- Runtime owner/workspace ports; workspaceRef auto injection; mutating Task generic guard fixed.
- H6 migration/offline switch evidence; production switch happened pre-H7-03, not counted H7-04.

## 验证证据
- workflow 164/164, subagents 397/397, tsc both 0
- preflight report PASS; candidate report blocked only H7-03
- real-model result: `probes/real-model/result.json`, managed SDD: `probes/managed-sdd/result.json`
- production smoke/backup: `docs/acceptance/2026-12-08-h6/probes/production-switch/result.json`

## 重点问题
1. H7-02 managed SDD fixture 是否真实覆盖 A22/A23（依赖、Red 重建、review 独立性）而非脚本自证。
2. candidate validator 是否有假 PASS/阶段泄漏。
3. mutating Task genericSchema 修复是否引入越权/重复执行风险。
4. 真实模型 evidence 的 usage/provenance/可复现性。
5. 生产切换早于候选评审的流程风险与 H7-04 处理。
