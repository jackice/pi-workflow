# H7-02 真实模型授权记录（候选复审重跑，2026-12-23）

## 候选与证据范围

- 候选：`docs/acceptance/2026-12-21-h7-convergence/candidate/result.json`（本轮新冻结候选；文件内记录实际 tarball/bundle SHA-256）。
- 授权覆盖的模型：`openai-codex/gpt-6-luna`、`openai-codex/gpt-6.1-sol`、`zkdn-ds-proxy/deepseek-v4.1-flash`。
- 子 Agent：允许使用上述已授权模型执行 H7-02 fixture 的子 Agent/内部 Task 调用。
- fixture/证据目录：`probes/h7-02-*`、`probes/h2-*`、`scripts/h7-*`；证据目录 `docs/acceptance/2026-12-21-h7-02/` 与 `docs/acceptance/2026-12-21-h7-03/refreshed/`。
- 时间窗：2026-12-23（候选重跑批次；以各证据 `generatedAt` 为准）。
- 批准人/来源：用户 2026-12-23 在本会话明确授权上述三个模型并批准继续 H7-02 重跑（原文：“授权 openai-codex/gpt-6-luna、openai-codex/gpt-6.1-sol 和 zkdn-ds-proxy/deepseek-v4.1-flash，开始 H7-02。”）。

## 本次执行预算上限（授权范围内记录）

- 最大模型请求数：500（覆盖 routing 64×2、Feature/Bug/Complex、Writing/Investigation、Chat/Plan、Dual-Pass、Long-check 与重试）。
- token 上限：输入 200,000 / 输出 100,000。
- 费用上限：$10（等价预算上限，用于停止条件；本机 usage 记录未提供美元计费字段时按 token 上限执行）。
- 停止条件：达到任一上限、出现未授权模型、或 provider/auth 错误即停止；不修改生产目录、不发布/push。

## 边界

- 仅用于已授权模型的 H7-02 重跑；不新增未授权模型（`gpt-6.1-terra` 不调用）。
- 未授权项保持 `NOT_RUN:model_authorization_required`，不得记为 PASS。
- 如用户后续要求更多请求/模型，需重新记录授权。
