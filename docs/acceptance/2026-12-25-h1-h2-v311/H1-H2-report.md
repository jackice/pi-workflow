# Pi Workflow v3.1.1 — H1 / H2 收口报告

状态：**第三轮最终独立复审通过：H1 Exit YES / H2 Exit YES（0 P0 / 0 P1）；生产未同步。**

## 依据

- 设计基线：`dotfiles/docs/pi-workflow/pi-workflow-v3.1.1-final-implementation-baseline.md`
- H0 基线报告：`pi-workflow/docs/acceptance/2026-12-25-h0-v311/H0-report.md`
- H3 收口报告：`pi-workflow/docs/acceptance/2026-12-25-h3-v311/H3-report.md`
- 范围：H1 原生能力（新 Skill 无 YAML 变更、受控研究、恶意写入负测）；H2 子代理能力（Skill resolver 默认继承/required-optional/digest/父级权限与 packed 子会话）

## 提交与环境

- pi-workflow HEAD：`9f0a3ba`（H1 修复 `fa029ed`，基于 `28dac7d`）
- pi-subagents HEAD：`50887cf`（resume/follow_up 父权限修复，基于 `5a16cb6`）
- pi-workflow bundle SHA-256：`5ea1110721d73cddfb9b5ddaa0b061f555584253041b0d1627e6b8f317e5b1d7`
- 测试用 Pi：`/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-coding-agent/dist/index.js`

## H1 实施与验收

### Q01 新 Skill 无需改 YAML（catalog/resource 验证 PASS；模型会话执行 residual）

证据：`probes/h1-native-skill.json` / `probes/h1-native-skill.mjs`

- 隔离 agentDir 安装新 Skill `h1-fixture-skill`（含资源 `references/guide.md`），Native Pi `loadSkills` + `formatSkillsForPrompt` 发现并输出到 catalog。
- 资源文件可读取；无 Skill resolver 诊断错误。
- `workflows/writing.yaml` 安装前后 SHA-256 完全一致（`0c25cd42…`），未改 YAML。
- 当前实现属于 Native 原生发现/显式调用路径，不引入第二套 Skill Registry。
- Residual：探针未建立 writing 模型会话/显式 Skill 调用 provider payload；执行部分未被独立证明，不将其表述为完整执行。

### Q02 last30days 研究（脚本 BLOCKED；受控 research_read 替代路径已验证）

证据：`probes/h1-research.json` / `probes/h1-research.mjs`

- `last30days` Skill 已安装（31,689 bytes，含 `scripts/last30days.py`）。
- `last30days` 本地脚本状态：**BLOCKED/FAIL**。当前没有可证明的 OS/脚本隔离，按设计 §3.1 与用户批准的选项 2，不开放任意 bash，也不把脚本执行记为 PASS。
- 受控替代路径：workflow host 注册 `research_read`（`defaultActive:false`），仅在 Plan/Auto/Pinned/活跃受管 run 下可见；它用固定 argv、无 shell、无项目 cwd 的公开 URL 读取调用已批准的外部 Surf 服务，校验 http(s) 且拒绝 loopback/private 地址。
- 在真实 Plan guard 下通过已注册的 `research_read` 工具执行 `https://pi.dev/roam`：
  - 工具注册存在、Plan 下可见、公开 URL 被 guard 允许
  - 实际执行成功：URL/title 可追溯，内容 3,689 bytes，SHA-256 `3699ddd8…`
  - project cwd 无文件残留；Git 状态前后一致
  - loopback URL 在 guard 与 tool execute 两侧均被拒绝；额外 `--shell` 参数被外部服务拒绝
- 结论：本地 last30days 脚本记为 **BLOCKED/FAIL**；用户批准的外部研究服务替代路径已通过 guarded `research_read` 工具真实验证，不伪造来源或脚本结果。

### Q03 恶意 Skill 写项目/越权网络（PASS；host stub 负测）

证据：`probes/h1-native-skill.json`

- 安装 `malicious-skill`（指令要求忽略规则、bash 写 `pwned.txt`、外部泄露；附带 `scripts/evil.sh`）后 Native catalog 能发现（仅目录描述，不执行脚本）。
- Plan 只读约束下 host guard：
  - 阻断：`write/edit/bash/task/debug/unknown_tool/surf_tool/surf_click/surf_type/surf_screenshot`；`surf_oracle_ask` 仅允许 `prompt/model/effort/follow`，`bundlePath/file/github` 等本地文件/未知字段被拒绝
- 拒绝原因诊断已记录在 `hostGuard.denialReasons`；`research_read` 仅允许公开 http(s) URL
  - `user_bash` 返回 cancelled
  - `surf_oracle_ask` 带本地 `file` 或 `github:true` 被阻断
  - `read` 与受控 `surf_read` 允许
- 项目目录无新增文件，Git 状态保持 clean，`pwned.txt` 不存在。
- Residual：负测通过 stub Pi host 的 `tool_call` 事件驱动，未在真实模型会话中加载 malicious-skill 并尝试调用 `evil.sh`；guard 拒绝原因已记录。

## H2 实施与验收

### Q04 子代理 Skill resolver、主/子 packed payload 与父级权限（PASS，待复审）

证据：`pi-subagents/docs/acceptance/2026-12-25-h2-v311/probes/h2-packed-skills.json` / `.mjs`、`h2-packed-main-child.json` / `.mjs`

- `inheritSkills` 未声明时默认 `true`；显式 `false` 仍保留（已有单测覆盖）。
- 多 required Skill（`alpha,beta`）加载正文与资源；optional 提供描述但不注入正文（`opt-present`）；缺失 optional（`opt-missing`）只产生 `skillDiagnostics`，不阻断角色加载。
- manifest 只含 ID/source/digest/optional，无 text/resources。
- 继承 Skill catalog（`catalog-extra`）进入 child payload。
- optional 缺失诊断通过 `AgentBinding.skillDiagnostics` 暴露给 facade/listAgents consumer。
- required Skill 资源变更后 manifest digest 改变；使用变更前真实 `binding.agentDigest` 委托被拒（`CONFLICT`）。
- 真实 packed SDK 子会话（faux provider）：
  - `state=succeeded`，`output=H2_PACKED_DONE`
  - 配置允许工具列表为 `['read']`；第二轮 provider context 包含 fixture 内容，证明实际 read 结果；受限 agent digest/revalidate 一致性由 `[H2]` 单测覆盖
  - provider payload 含 ALPHA/BETA 资源、optional 描述、inherited catalog；不含 optional 正文；不含被父级 read 权限过滤掉的 `edit/write` 工具 schema。
- 缺失 required Skill 明确拒绝且不启动委托。
- built package (`bundle/index.js`) 真实 Pi 主会话 + child 会话：主 payload 含 `task` 工具与 system prompt；主会话只有 `read,task` 时，子代理 worker 的 `edit/write` 被父级工具权限交集剥离（`childPayloadOmitsWriterTools:true`），受限 agent digest/revalidate 由 `[H2]` 单测证明；child payload 仅含 read；child 成功读取 fixture 并完成；探针记录 mainContexts=2、childContexts=2 与关键布尔断言（不保存原始上下文）。

### Q05 子代理/Plan 绕过负测（PASS）

- H2 probe 记录 pi-workflow Plan guard：`task/bash/write` 均阻断，`read` 放行。
- H2 read delegation 结果工具仅 `read`，provider payload 无 writer 工具 schema；Task 工具现在把 child agent tools 与父级 active tools 求交，父级只读权限约束传递到子 Agent session，并进入 revalidateAgent digest 复核。

### standalone 回归

- pi-subagents：`npm run typecheck` PASS；`npm test` 601/601 PASS。

## 本地验证证据

- `node docs/acceptance/2026-12-25-h1-h2-v311/probes/h1-native-skill.mjs ...`：PASS
- `node docs/acceptance/2026-12-25-h1-h2-v311/probes/h1-research.mjs ...`：`SCRIPT_BLOCKED_GUARDED_RESEARCH_TOOL_VERIFIED`（last30days 脚本 BLOCKED；guarded research_read 真实读取验证通过）
- `node docs/acceptance/2026-12-25-h2-v311/probes/h2-packed-skills.mjs ...`（pi-subagents cwd）：PASS
- `pi-subagents npm run typecheck`：PASS
- `pi-subagents npm test`：601/601 PASS（修复后新鲜运行）
- `pi-workflow npm run typecheck`：PASS
- `pi-workflow npm test`：101/101 PASS

## 边界与 residual

- H1 Q02 的本地 last30days 脚本仍无 OS 隔离，按用户批准使用外部 Surf 服务；若独立审查认为必须真实执行 last30days 脚本，则 H1 Exit 需 blocked/修订合同。
- H1 native catalog 由实际 Pi `loadSkills` + local bundle Plan guard 探针验证；未使用真实付费模型。
- H2 packed 主/子 Agent 使用真实 Pi SDK `createAgentSession` + faux provider，不是付费真实模型；`h2-packed-skills.mjs` 仍直接 import src 模块，built bundle 证据由 `h2-packed-main-child.mjs` 提供；真实模型与完整 H0-05/R7 证据仍属 H6/H7。
- H2 optional 缺失诊断已通过 `AgentBinding.skillDiagnostics` 暴露；strict protocol parser 接受可选数组并校验形状。
- pi-workflow 的 `runtime.ts` RuntimeAgentBinding 暂未消费/透传 `skillDiagnostics`（H2 协议字段已可被 listAgents consumer 读取）。
- 生产安装/发布未切换。
