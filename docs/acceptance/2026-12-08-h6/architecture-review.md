# H6-03 架构收敛评审与修复

评审来源：独立 reviewer（只读），结论 **not converged**。本轮按 P0/P1 逐项核实并修复；H6 仍不能宣告 Exit。

## 已修复

| 项 | 问题 | 修复 / 证据 |
|---|---|---|
| P0-1 | ready/waiting_approval 允许 standalone task | 删除 task 豁免；ready 下 task 被 block（host test） |
| P0-2 | Host 不持有 controller lock | create 获取、off/session_shutdown 释放；恢复 CLI 会看到 live lock |
| P1-1 | 分段 journal 无法恢复 | recovery 读取全部 segment；轮转后 tail 恢复测试 |
| P1-2 | legacy SDD 开关可执行 | 非 status 命令与 Task delivery 永久拒绝；status 不 mkdir |
| P1-3 | Annotate 打开不存在的文件 | Host 先写不可变 artifact 文件，再发 v2 open |
| P1-4 | targetDigest 语义不一致 | targetDigest=artifact digest；displayedDigest=文档 bytes |
| P1-5 | decision 不复核依赖 | Host 用当前 spec/plan approvals 生成 currentDependencyDigests |
| P1-6 | workspace creating 重放卡死 | creating 重放会补全 worktree add/ready |
| P1-7 | claim 丢失 ACK 不可重放 | 同 operationId 重试轮换 token、复用 claim |
| P1-8 | archive 索引晚于删除/覆盖 | 索引先落盘并合并；内容 hash 校验；重复批次保留 |
| P1-9 | rebuilt Red 只看 exit code | 校验 stderr expectedFailure，记录真实 hash/stderr |
| P1-10 | scope 忽略已提交变更 | final scope 合并 baseOid..HEAD 变更 |
| P1-12 | alive+unknown start 被当死 | capacity/repair 保守保留 live |
| P1-13 | 模型可指定 advance stage | 忽略 stageId，仅用 cursor |
| P2 | Annotate exit 被视为 reject | exit 映射 closed |

## 补充修复

- **P1-7**：runtime recovery 扫描 workspace claims，active>0 记为 `WORKSPACE_CLAIMS_PRESENT` blocker。
- **P1-11**：Facade spawn/spawnMany/cancel/steer 在 owner active 时强制 `ownerToken`；owner.close 拒绝在途 runs / workspace claims（`OWNER_BUSY`）。
- **Runtime ports**：Host 创建 coding run 前 open owner+workspace，off 时 close workspace/owner；status 暴露 workspaceRef；Task tool 可显式携带 workspaceRef。

## 生产切换演练

隔离 agentDir 完成 `bundle → npm pack → 加载 smoke → rollback`。随后在用户明确授权（full/kill/local）下完成真实生产切换：备份、runtime 清理、归档旧状态、本地候选安装、TUI smoke、关闭 owner/workspace。证据 `probes/production-switch/result.json`。

## 仍未完成（不是 P0/P1）

- **P2 已修复**：SETTLE/CONSUME_HANDOFF 保留 paused/blocked；`recovery.json` 合并 journal+lock 信息；Gate 集成测试解析 `PI_APPROVAL_GATE_PATH`/sibling/installed，缺 fixture 时显式 skip。
- **产品路径**：packed `index.ts` 已注入 builtin registry、autoPlaybook、annotate:'auto'、真实 git scope evidence、complex entry fail-closed；command Plan 通过 `PI_WORKFLOW_PLAN_SPEC` 可选注入；Runtime owner/workspace 经公开 subagents 事件协议接入 Host create/off/status。Task tool 支持显式 workspaceRef。


- 旧 v1 Facade 已删除；`facade-v2.ts` 使用 v2 envelope；pi-workflow runtime/plan ports、H1 probe、pi-subagents p0/p4 probes 与 `docs/schema.md` 已迁移到 `jackice:subagents:v2:*`。历史计划文档保留原文。
- Task tool 的 workspaceRef 在 running 状态由 Host 自动注入；deliveryId/冲突 ref 被阻断。

## 验证

- pi-workflow：161/161；tsc 通过。
- packed bundle 真实加载：0 errors/warnings，注册 workflow tool/command。
- pi-subagents：397/397（Gate tests 无 skip）；tsc 通过。
