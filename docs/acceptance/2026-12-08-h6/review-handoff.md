# H6-03 架构收敛评审 Handoff

## 目标
验证 H1–H6 实现是否已收敛到 v2.4 目标架构：单一 Workflow 权威、Runtime/UI/Gate/Annotate 边界清晰、无旧 SDD/Facade 活跃执行层、无重复工程状态；找出 P0/P1 风险与剩余迁移边界。

## 范围
- pi-workflow `src/**`、`index.ts`、`bundle/index.js`（ignored，本地构建）、tests、docs/acceptance/2026-12-08-h1..h6
- pi-subagents `src/runtime/recovery.ts`、`src/runtime/repair.ts`、`src/runtime/event-journal.ts`、`src/runtime/command-journal.ts`、`src/integration/subagent-tool.ts`、`index.ts`、`src/api/facade.ts`
- pi-annotate `workflow-review.ts`、`server.ts`、`tests/workflow-review-v2.test.ts`
- 不评审：未实现的 H2 以上 UI 重写、未迁移的旧 Facade 完整替换、生产发布

## 计划依据
- `dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.4.md` §8、§10、§11.6 H4/H5/H6
- `docs/acceptance/2026-12-08-h6/contract-matrix.md`
- `docs/acceptance/2026-12-08-h5/contract-matrix.md`
- `docs/acceptance/2026-12-08-h4/contract-matrix.md`

## 实现摘要
- Workflow：Host/Reducer/Store/journal 分段、SDD/SDD-ready、Gate、Annotate v2、Todo 投影、恢复 CLI、迁移 inventory。
- Runtime：统一 service workspaceRef/claim、离线 recovery、真实 crash 注入、分段 Event/Command journal、旧 SDD 默认停用。
- UI：pi-ui StatusLine/TodoView 真渲染、packed 组合、Ghostty+tmux 探针。
- 明确未做：旧 Facade API 整体替换；旧 SDD 模块仍保留只读 status；生产换包/发布。

## 验证证据
- pi-workflow：`npm test` 147/147；`tsc --noEmit` 通过。
- pi-subagents：`PI_SUBAGENTS_TEST_HOOKS=1 node --test tests/unit/*.test.ts tests/integration/*.test.ts` 392/392；`bun run typecheck` 通过。
- pi-annotate：`npm test` 33/33。
- H6 真实 `.pi/sdd` 归档/恢复 SHA256 一致；repair dry-run runtime 文件未变。

## 已知边界 / 请重点审查
1. 旧 Facade API 未替换，是否仍构成“重复执行层”风险。
2. 旧 SDD 只读 status 与环境变量迁移窗口是否有越权/误用风险。
3. Workflow 恢复 CLI 的 live-lock 判定、跨进程 crash 后 journal/claim 一致性。
4. Annotate v2 expectedDigest/targetDigest 分离是否正确、是否存在旧窗口 ACK 漏洞。
5. migration archive 的备份语义是否满足“不自动删树、可恢复”。
