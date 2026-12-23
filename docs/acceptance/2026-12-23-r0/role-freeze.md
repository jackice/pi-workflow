# R0 冻结：Role / Agent / Skill 归属与解析合同（2026-12-23）

依据：方案 §5、§6.1、§7.2 与 T05/T06/T15。

## 归属

- `pi-subagents` 拥有唯一 AgentDefinition、Skill resolver、trust/precedence、requiredSkillManifest、AgentBinding、Attempt/Owner/Workspace/AccessClaim、admission 与容量。
- `pi-workflow` 只保存该 binding 的摘要/引用与业务任务证据；不读 `agents/` 目录、不复制角色字段、不自建 Skill/Agent loader、不按角色名判断权限或 verdict。
- `pi-workflow` 的 Workflow YAML 只引用 Agent/Role ID（`agent`, `reviewer`, `verifier`, `agents`）；不声明 `skill`/`skills`/`stageSkill`。
- Main 是保留执行者：使用 Pi 主会话与原生资源，不启动 Subagent、不引入 Main Profile；Main 原生 skill 自选，但工程 Gate 不依赖它。

## Agent 解析与优先级

- 来源沿用 `pi-subagents` Markdown frontmatter、现有全局/项目 precedence、trust/resolver；项目 Agent 仅在 `ctx.isProjectTrusted()` 且符合其既有 opt-in/root 约束时参与。
- 实际解析返回 `AgentBinding = {agentId, source, agentDigest, model, thinking, effectiveToolCapabilities, requiredSkillManifest, allowedOptionalSkillManifest, resourceManifestDigest}`。
- 角色存在性必须从实际 `listAgents`/`resolve` 证明；缺角色使相关 stage 明确 blocked 并显示 ID/source，绝不退回硬编码 `reviewer` 或任何名字猜测。
- Agent 工具能力、Workflow access、Stage access、scope、lease/claim、Gate 取交集；角色本身不能扩授权。
- 独立 review 强制 fresh Attempt、只读工具、访问 claim；禁止 Main 自审和实现 session reuse；同一 reviewer ID 可多次 fresh 执行。

## 必需/可选 Skill

- required skills：允许多个；按稳定顺序加载；同 ID 同 digest 去重；同 ID 不同 digest 拒绝；冻结指令及显式相对资源（canonical path、无越界 symlink、大小与 digest 校验）；全部实际进入模型上下文，不截断；超限/缺失/漂移阻断。
- optional skills：managed 初始冻结 allowlist 与资源 digest，Runtime 显式选择并记录；未冻结不得加载；若公开机制不能可靠冻结 optional/inherited，本期 managed 默认禁用 optional/inherit，关键方法改为 required；Standalone 保留原行为。
- 删除 `StageSkillBinding` / `StageSkillInput` / stageSkill 专用解析与旧测试；保留通用 artifact 附件、角色 required manifest、caller output schema；所有消费者同步迁移，不破坏 Standalone 通用附件读取。

## 默认角色 ID（Workflow YAML 引用）

发布默认 YAML 引用以下角色 ID；`pi-subagents` 负责提供/解析并记录实际 source/skills：

`architect`, `planner`, `implementer`, `reviewer`, `design-reviewer`, `investigator`, `evidence-verifier`, `writer`, `editorial-reviewer`。

R0 实际盘点缺口：

- 生产 `agents/` 当前文件：`architect.md`, `integrator.md`, `planner.md`, `tester.md`, `worker.md`。
- `pi-subagents` 当前内置角色：`evidence-auditor`, `implementer`, `oracle`, `reviewer`。
- 缺失 v3 默认角色：`design-reviewer`, `investigator`, `evidence-verifier`, `writer`, `editorial-reviewer`（以及需核对 `architect`/`planner` 的实际 frontmatter/tool/skill 能力）。R2 必须提供或由用户全局配置实际可解析角色并记录 manifest；不可用硬编码 fallback 代替。

## Stage 与 AgentBinding 漂移

- Engine 冻结 AgentBinding 摘要与必要引用；Runtime 负责 resolve/admit/launch 一致性；审批/派发后角色、模型、Skill 资源或 allowed list 漂移必须阻断/重新冻结并相应复审，历史 run 不回退新默认。
- 派发使用唯一 Runtime 公共契约（v2 事件通道，`hello/listAgents/delegate/getByOperation/owner.*/workspace.*`）；Workflow 不 import Runtime 私有源码/存储，不直接读数据库。

## 测试映射

- T05（contracts/agent-binding.test.ts）：改 agent ID 改变实际角色 payload、多 required skill 去重/digest 冲突、optional/inherit 策略、missing/stale/oversize/path 拒绝、Main 不 spawn。
- T06（contracts/delegate.test.ts）：Workflow 与 standalone 同 service、exact operation/digest、duplicate/lost ACK/unknown/role drift、旧 attempt 控制失效。
- T15（architecture.test.ts）：无旧 Playbook/StageSkill/双 Registry/私有 import。
