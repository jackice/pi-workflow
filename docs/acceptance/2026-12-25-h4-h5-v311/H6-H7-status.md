# H6/H7 当前缺口清单

## H6（纵向流程）

- Writing §6.2：已完成 `workflows/writing.yaml` 的 research → outline → draft → review 改造；Q15 证据不足回研究已在 `engine.ts` 和 `variants.test.ts` 覆盖。
- Q18：已补 `tests/e2e/security-h6.test.ts`（未授权 commit/push 不产生远端副作用并保留未提交 diff）；cleanup unknown 由 `tests/integration/lease.test.ts` 覆盖。
- Q19：已补 `q19-skill-catalog-cycles.mjs`（300 Skill 不全量注入正文、100 idle cycles 零额外调用/run）并跑通 100 cycles 原始 SLO benchmark。
- N01–N10/Q15–Q19：已在 `docs/acceptance/2026-12-25-h6-v311/probes/h6-packed-matrix.json` 绑定当前候选并全部 PASS。
- real-Pi 全变体 packed：`h6-full-variants-packed.mjs` 覆盖 7 个 managed definitions 的 24 个适用用例，24/24 PASS；含 Gate activity lease、approvals、serial-sdd workspace、Writing response/project-file、Review dual-pass、Investigation fanout；结果见 `docs/acceptance/2026-12-25-h6-v311/probes/full-variants/result.json`。
- H6 矩阵状态：`PASS(local+e2e+real-Pi packed)`。
- **H4/H5 独立审查**：第三轮 PASS，可收口（见 `H4-H5-review-closure.md`）。
- **仍未完成**：H6/H7 阶段独立审阅（如流程要求）。

## H7（候选与生产）

- `scripts/validate.mjs` 已更新为 7 个 managed definitions + Q01–Q20/N01–N10 分母；`scripts/t17-validator-probe.mjs` 复跑 **28/28 PASS**。
- `scripts/h7-v311-freeze.mjs` 已更新：绑定 workflow/subagents/gate source、pack digest、H6 矩阵/report、Q19 探针、packed-simple、全变体 packed、T17 与 preflight 证据；`candidate-freeze.json` 为 `CANDIDATE_BLOCKED`（preflight PASS）。
- **preflight**：`preflight.json` 已生成并校验通过（45/45 required IDs，78 evidence，ok=true）。
- **仍需完成**：真实模型授权证据与 T19；candidate manifest/validator；独立最终审阅与 `candidate ok=true`；生产安装/rollback/smoke/production validator 需另行授权。
