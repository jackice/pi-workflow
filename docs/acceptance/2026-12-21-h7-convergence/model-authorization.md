# H7-02 真实模型授权清单（候选 b88fb0f）

冻结候选：`docs/acceptance/2026-12-21-h7-convergence/candidate/result.json`
- workflow tarball `jackice-pi-workflow-0.2.0.tgz`，SHA-256 `7a802cb3795e2feb5487e69a08670ef7024e86523e85e27a2680f5a982ab320d`，bundle `20d9a384d1d15a7cf0525020d0d08f4f61f784a7635299285d838d1e9575705b`
- subagents tarball `jackice-pi-subagents-0.3.15.tgz`，SHA-256 `32a5c07aaa7d0ef5ce8ccd5f1556274c305a0edd140571f31225d4b3d45c9ffe`，bundle `40eb5ef546362572b142c1557adfe324902d097f990e73a1201b2a37de148c18`
- gate tarball `jackice-pi-approval-gate-0.2.3.tgz`，SHA-256 `a8b440a1e7a8af2d9958bd771381050c344a14f00076765c433a6dbfe9ca616d`
- session-todo tarball `jackice-pi-session-todo-0.1.4.tgz`，SHA-256 `82b59e0e4005d4f4119328185f9d57b35d065cf052f912c0896d8ccf7685401d`

说明：2026-12-23 在最终候选上重跑 H7-02 真实模型与专项证据；仅使用已授权的 openai-codex/gpt-6-luna、openai-codex/gpt-6.1-sol、zkdn-ds-proxy/deepseek-v4.1-flash；未进行生产安装/发布/push。

## 需要授权的模型

| 模型 ID | 需要覆盖的 H7-02 fixture | 备注 |
|---|---|---|
| `zkdn-ds-proxy/deepseek-v4.1-flash` | Feature Simple/Standard、Complex 两 Task、Bug Fix、Managed Writing、Managed Investigation、Long-check | 历史 H7-02 的真实 parent/child 与长任务模型 |
| `openai-codex/gpt-6-luna` | 64 条 Routing fixtures、Chat/Plan、Managed Writing、Managed Investigation、Host Dual-Pass primary、Writing writer、Long-check（每项分别按探针默认） | 与另一模型组成双模型路由/双审 |
| `openai-codex/gpt-6.1-sol` | 64 条 Routing fixtures、Dual-Pass independent、Host Dual-Pass independent/primary、Writing independent reviewer | 需与 luna 不同模型 |
| `openai-codex/gpt-6.1-terra` | Routing 备选第二模型（旧 H7-02 最后状态文件记录的项目模型） | 若最终按 luna+sol 执行则可不调用 terra；授权时请明确选择 luna+sol 还是 luna+terra |

说明：H7-02 至少需要两个实际支持模型配置；推荐固定为 `openai-codex/gpt-6-luna` + `openai-codex/gpt-6.1-sol`（与当前 `probes/h7-02-a24-matrix.mjs` 的 routing 文件及 Dual-Pass/Writing 默认一致），另需 `zkdn-ds-proxy/deepseek-v4.1-flash` 完成真实 SDD/Bug/Writing/Investigation/Long-check。若希望使用 terra 替代 sol 做第二模型，需要同时授权 terra 并在对应探针设置 `H7_INDEPENDENT_MODEL`/`H7_PRIMARY_MODEL`。

## 授权范围与预算

- 仅真实模型调用（含子 Agent implementer/reviewer）和长任务/重试，不含生产发布、安装或 push。
- 真实调用需显式传入模型授权（如 `scripts/h7-real-model.mjs --model-authorized`）；未授权项保持 `NOT_RUN:model_authorization_required`，不得记为 PASS。
- 建议按阶段批准：先 smoke + routing（luna/sol），再 Feature/Bug/Writing/Investigation，再 Complex 两 Task/Dual-Pass/Long-check；每次记录 usage/cost、模型 ID、候选 hash 与 raw evidence。
- 路线与 fixture：Routing `probes/h7-02-routing-fixtures.json` 64 条；Feature/Bug/Complex 使用 `probes/h7-02-packed-real-parent.mjs` 或冻结 packed fixture；Writing、Investigation、Dual-Pass、Long-check 使用对应 `probes/h7-02-*.mjs`。
