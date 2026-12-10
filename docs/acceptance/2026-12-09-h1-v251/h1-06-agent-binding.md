# H1-06 角色绑定切片（2026-12-09）

状态：已提交 `7707381`；manifest 与 stage Skill 绑定完成；已合并并行 UI H1 的 `facade-v2.ts` 改动。

## 变更

| 文件 | 内容 |
|---|---|
| `src/definitions/agents.ts` | 新增 `agentDigest(agent)`：绑定 id/prompt/tools/model/thinking/skills/optionalSkills/allowedModels/systemPromptMode/extensions/context/instructions |
| `src/definitions/builtin-agents.ts` | 新增通用 `implementer`（read/grep/find/ls/edit/write/bash） |
| `src/api/protocol-v2.ts` | `DelegateTask.expectedAgentDigest?`，严格 64 hex 校验 |
| `src/api/facade-v2.ts` | `listAgents` 支持单 ID、`agentDigest`、`toolCapabilities`、Skill manifest、source；`delegate` 校验 expectedAgentDigest/stageSkill（不匹配 `CONFLICT`），冻结 Skill 正文传入执行层 |
| `src/runtime/subagent-service.ts` | `StageSkillBinding/Input`、Run/Job/Backend/admission 传递与冻结；detached manifest 同步 |
| `src/runtime/{sdk-backend,detached-backend}.ts`、`src/runner/detached-runner.ts` | 前台/后台均把冻结 Stage Skill 正文注入 system prompt |
| tests | 协议、agent digest、内置角色、facade delegate/listAgents 契约 |

## 验证

| 命令 | 结果 |
|---|---|
| H1-06 定向（protocol/builtin/facade/attempt-control/sdk/admission/operation） | 82/82 pass |
| subagents 全量 | **437/437 pass** |
| `tsc -p tsconfig.json --noEmit` | 通过 |
| `git diff --check`（H1 文件） | 通过 |

并行 UI H1 的 `index.ts` 类型错误已修复，当前全量 tsc 通过。

## 未完成

- Stage Skill 的相对引用资源/附件冻结（README、脚本等）未做；当前只冻结 SKILL.md 正文与 digest。
- expectedAgentDigest 在服务层 admission 内冻结 actual agent 对象（当前在 facade 请求边界校验，服务 admission 另有 `resolvedDigest`）。
- H1-06 的 V14/V15/V16 仍需 packed/真实宿主证据；当前是契约与单测证据。
- 与并行 UI H1 的 `facade-v2.ts` 修改已合并通过测试，但尚未提交。

## 提交与 packed

- commit：`7707381215d03a13243c7712f01b950e15be79aa`（H1-06）。
- 提交快照验证：`tsc` 通过、protocol/builtin/facade 31/31。
- H1-05 packed：候选 `f2c732d`（包含该提交，0.3.7）通过 Task list/run、Facade hello/owner/spawn/wait/background、delegate/getByOperation/listAgents digest；详见 `../2026-12-09-h1-v251-packed/`。

## 最终 H1-05 补充

- 固定候选性能：`7707381` vs `d992029`，p50 695/665（+4.5%），p95 1630/1495（+9.03%），在 <=10% 目标内；证据 `../2026-12-09-h1-v251-perf/`。
- Task 八 action packed：resume 在 Facade `confirmCleanup` 后成功返回新 attempt；证据 `../2026-12-09-h1-v251-packed/`。

## Stage Skill packed 与真实模型

- stageSkill packed：候选 `7707381`，Facade delegate + `workflow-tdd`；子会话 system prompt 实际包含 `STAGE_SKILL_FIXTURE`（`../2026-12-09-h1-v251-stage/`）。
- 真实模型：候选 `7707381`、`openai-codex/gpt-6-luna`；packed Facade hello/delegate/spawn/wait 通过，spawn 终态 `succeeded`、输出 `H1_CHILD_OK`、`modelRequests=1`（`../2026-12-09-h1-v251-real/`）。

## H1-03 packed 控制

候选 `7707381`，packed Facade RPC：cancel/steer 回执重放、lost ACK 同 callId 重放、stale epoch、缺 owner token、精确 inspect/历史 attempt、resume/reuse/followUp、reattach 拒绝、recover/close。19/19 checks PASS；证据 `../2026-12-09-h1-v251-controls/`。
