# H1 Exit 汇总（2026-12-10）

> **2026-12-10 H1 Exit 最终裁决：** 候选 `dba4739` 已通过 H1-04 只读附件 A10、跨进程 crash/restart、stage Skill 资源、packed 功能与性能，H1 Exit PASS。详见 `../2026-12-10-h1-exit/h1-exit.md`。

## 身份

| 项 | 值 |
|---|---|
| H1-06 提交 | `7707381215d03a13243c7712f01b950e15be79aa` |
| packed 候选 | `e588d94b1fe6314810382fbf2320b9c014e5cb21`（包含 7707381） |
| 固定性能候选 | `7707381` |
| 当前集成 HEAD | `4484ac1`（并行 UI 继续推进；H1 Exit 尚未冻结） |
| 基线 | `d992029`（0.1.2） |

## 任务状态

| 任务 | 状态 | 证据 | 缺口 |
|---|---|---|---|
| H1-01 RuntimePaths/protocol/capability | PASS | `runtime-paths`、`protocol-v2` 单测；packed hello capabilities | 无 |
| H1-02 delegate/getByOperation/receipt | PASS | facade 19/19；真实 OperationStore replay；packed delegate/getByOperation | 跨进程 crash 重放属 H1-03 |
| H1-03 exact controls/owner fence/repair | PARTIAL | packed controls 19/19（cancel/steer/inspect/wait/resume/reuse/followUp/reattach/cleanup/owner close） | 跨进程 crash/restart 与 lost ACK 跨重启未在 packed 候选复测 |
| H1-04 generic schema/read-only delegation/input staging | PARTIAL | `input-staging`、`read-scope`、`capability-policy`、`sdk-backend`、`admission-service` 单测；packed read-only delegate | packed 输入附件/受信 staged inputs 未覆盖；delegate 当前显式拒绝 `inputs` |
| H1-05 packed Task/Facade/performance | PASS（在 e588d94） | Task 八 action、Facade delegate、stageSkill、真实模型、固定性能 | 需在当前集成 HEAD 重新冻结/复跑 |
| H1-06 agent digest/implementer/stage binding | PARTIAL | `agentDigest`、listAgents manifest、expectedAgentDigest、implementer；packed stageSkill prompt 断言 | Skill 相对引用资源/附件未冻结；V14–V16 仍以单测/契约为主 |

## 验证汇总

| 检查 | 结果 |
|---|---|
| `tsc -p tsconfig.json --noEmit` | 通过 |
| H1 定向单测/契约（14 文件） | 114/114 pass |
| subagents 全量（当前集成 HEAD `4484ac1`） | 583/583 pass |
| packed Task 八 action | 8/8 action 实际执行，resume 成功路径通过 |
| packed Facade controls | 19/19 checks |
| stageSkill packed prompt | 子会话 prompt 含 `STAGE_SKILL_FIXTURE` |
| 真实模型 packed smoke | `openai-codex/gpt-6-luna`，spawn succeeded / H1_CHILD_OK / modelRequests=1 |
| 固定候选性能 | p50 695 vs 665（+4.5%）；p95 1630 vs 1495（+9.03%） |

## 验收映射

- A01/A02/A03/A04/A05/A10：当前由 facade/access/operation/control 单测与 packed controls 覆盖；A03 10000 点查存在；A10 generic schema 单测存在。
- A10 packed：delegate read-only 通过；输入附件/受信 staged inputs 未覆盖。
- V14：packed listAgents 返回 digest/toolCapabilities；通过。
- V15：stageSkill 正文进入子 prompt；相对引用资源/附件未覆盖，PASS 不完整。
- V16：expectedAgentDigest 校验与 packaged listAgents 通过；服务层 admission 内冻结 actual agent 仍只依赖 `resolvedDigest`。

## H1 Exit 判定

**不能标记 H1 Exit PASS。** 最小能力（Runtime 协议、delegate、exact controls、packed Task、stageSkill、真实模型、性能）已真实跑通，但：

1. packed 候选停在 `e588d94`，当前集成 HEAD 已到 `4484ac1`，H1 Exit 必须重新冻结候选并复跑 packed 套件。
2. H1-03 跨进程 crash/restart、lost ACK 跨重启未在 packed 候选验证。
3. H1-04 的受信输入附件/`inputs` 在 delegate 仍显式 `UNAVAILABLE`；若按 v2.5 计划属于 H1，则尚未闭合。
4. H1-06 的 Skill 相对引用资源/附件未冻结，V15 只能部分通过。

## 证据索引

- `h1-02-delegate.md`、`h1-06-agent-binding.md`（本目录）
- `../2026-12-09-h1-v251-packed/`：Task 八 action、Facade、delegate
- `../2026-12-09-h1-v251-perf/`：固定候选性能
- `../2026-12-09-h1-v251-stage/`：stageSkill packed prompt
- `../2026-12-09-h1-v251-real/`：真实模型 smoke
- `../2026-12-09-h1-v251-controls/`：H1-03 packed controls/lost ACK

## 进入 H2 前的最小动作

1. 冻结当前集成 HEAD（或指定 release commit）为 H1 candidate，重跑 packed facade/task/controls/perf。
2. 补 H1-03 跨进程 crash/restart + lost ACK 重放 packed。
3. 决定 H1-04 `inputs` 是 H1 范围还是明确延后 H3；若 H1 范围，补 staged artifact 的 packed 路径。
4. 补 H1-06 Skill 相对资源/附件冻结与 V15 packed 断言。
5. 上述通过后做独立 H1 Exit review，再进入 H2。
