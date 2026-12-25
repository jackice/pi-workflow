# H6/H7 当前缺口清单

## H6（纵向流程）
- Writing §6.2：当前 `workflows/writing.yaml` 仍为旧 draft/revise/edit-review 结构，缺少 research/outline、复杂 response 的证据不足回研究与下游失效；需要更新 YAML 并同步 variants/workflows/e2e/packed 测试。
- N01–N10：已有测试/探针覆盖大部分（H3 guard/routing、H1/H2 probes），但仍需把每项绑定到当前候选 pack/config/role digest 并形成 H6 矩阵。
- Q15–Q19：Writing 证据不足回研究、Feature Simple/Complex packed、custom/default 七定义、未授权 commit/push 负测、多 Skill catalog/100 cycles 需补齐。
- 真实 Git + Red/Green + fresh review 的 packed full matrix、UI/性能/清理与 H0-05 所有子项需要在当前候选上重跑。

## H7（候选与生产）
- `scripts/validate.mjs` 目前要求 8 个 definitions 与旧 T01–T20 分母；v3.1.1 为 7 个 managed definitions + Q01–Q20/N01–N10，需要更新 validator 或建立 v3.1.1 candidate validator（并保留旧历史证据只作追溯）。
- 需要冻结 source/pack/config/role/Skill digest，运行 preflight → candidate validator；真实模型授权测试尚未运行。
- 需要独立最终审阅与 `candidate ok=true`；生产安装/rollback/smoke/production validator 需用户另行授权。
