# H7 v3.1.2/v3.2 真实模型授权与用量记录

- 授权模型：`opencode-go/deepseek-v4.1-flash`
- 授权依据：用户多轮明确批准真实模型调用，累计授权上限 `1939` 次 assistant messages。
- 历史已记录用量：418 次（3.1.2 候选阶段）+ 671 次（12 月 31 日 base1–base8 重跑）= 1089 次。
- 当前候选：见 `candidate.json` / `candidate-freeze.json`（由最终 preflight/T19/T20 重新绑定当前 HEAD 与 bundle）。
- 当前 T19 证据：`probes/t19-real-model.json`；用量字段包含 `requestBudget.assistantMessagesObserved` 与 `priorEvidenceAssistantMessages`，candidate 生成时按历史累计 418 + 671 + priorEvidence + 本次 observed 计算。
- 隔离边界：仅使用隔离临时 agentDir/项目/session；未修改生产 agentDir、未发布、未切换生产。
