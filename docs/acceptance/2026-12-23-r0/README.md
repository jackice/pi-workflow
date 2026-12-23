# R0 基线、可行性与冻结记录

- 日期：2026-12-23
- 分支：`v3-refactor`
- 基线提交：`4c8d8139d0f7bfdf21992fd220c734b03a94a185`
- 方案：`dotfiles/docs/pi-workflow/pi-workflow-v3.0-design-implementation-plan.md`

## 交付物

| 文件 | 内容 |
|---|---|
| `inventory.json` | 环境、四核心包、Pi 公开导出、消费者/配置/角色/Skill、生产 run/runtime/Gate 状态、旧证据统计 |
| `contract-freeze.md` | R0 冻结的 Pi adapter/事件、Runtime v2、Gate v1、性能门槛与发现 |
| `probes/host/` | 16 个 Pi 1.9.1 实际 host feasibility 场景（16/16 OK） |
| `probes/gate-lease/` | 真实 packed Gate 0.2.3 + RPC quiescence lease 7/7 探针 |
| `probes/runtime/` | 实际 pi-subagents bundle v2 事件通道 hello/listAgents/owner 生命周期探针（4/4） |
| `baseline-tests.txt` / `baseline-tests.exit` | 旧基线 npm test：272 tests，271 PASS / 1 FAIL（本机 performance 计时） |
| `baseline-tsc.txt` / `baseline-tsc.exit` | 旧基线 tsc：exit 0 |
| `red-schema-test.txt` / `red-schema-test.exit` | TDD RED：旧 loader 无法解析 canonical v3 YAML，exit 1 |
| `summary.json` | 机器可读交付索引与哈希 |

## 结论

R0 feasibility 通过：公开 Pi 事件面、idle guard、settle、Plan、Gate lease、Runtime transport/discovery 都有实际 host 证据；未发现需要停止的公共接缝。旧实现仍为 v2 Playbook/TS defaults，尚未改造；R1 开始唯一 v3 schema/loader/registry/8 YAML 与 Direct guard 迁移。旧 H7 证据不作为 v3 候选证据。

## Clean clone 复跑

- clone `v3-refactor` 到临时目录，`npm ci --prefer-offline` 成功（3 packages），`tsc --noEmit` exit 0。
- 旧基线 `npm test`：272 tests，268 pass / 1 fail（本机 performance timing）/ 3 skipped（无 sibling 的 annotate 测试显式 skip）。
- 结果：`clean-clone-npmci.txt`、`clean-clone-tests.txt`、`clean-clone-tsc.txt`。
