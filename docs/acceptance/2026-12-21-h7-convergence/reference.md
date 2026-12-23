# H7 收敛参照基线（2026-12-23 最终候选）

- pi-workflow commit：`fd1e9ea309d633e4dad7faf82a392fcc782d9645`
- 工作树：候选冻结源干净（源码/探针提交后重新冻结；证据与候选产物以最终提交为准）
- 计划版本：v2.5.1 + §11.11/§12.8 实施中收敛补充，SHA-256 `a6a256651edc4a610ef8b68450af2f08625a4e278b4acc651f2b65c2925dc969`
- 当前冻结候选：`fd1e9ea309d633e4dad7faf82a392fcc782d9645`，tarball `1f1d4ceafe6e68c48e5013ebcb1d417e061ac5f2b871b11f4be006832a6bb3bf`，bundle `906f9768dbe822c967f120711a3047dc5f6142ae02030c6364e9b615ac8ddc13`
- 当前配套包：
  - subagents 0.3.15 `e3ab22cf6c714656218dd17cf10f200976b5dfc2`，tarball `2f0c845d1213552a4673669ca65f94320f74c0bc8ff5c88587770e9f464c1f12`
  - gate 0.2.3 `bb4af819f42e4bc11cdc6d7687595b90a377e900`，tarball `a8b440a1e7a8af2d9958bd771381050c344a14f00076765c433a6dbfe9ca616d`
  - session-todo 0.1.4 `232f5f600a6dd20c2e1db0de64221ef03a4d4c30`，tarball `82b59e0e4005d4f4119328185f9d57b35d065cf052f912c0896d8ccf7685401d`
- 历史候选保留在旧证据/旧审查记录中，不用于当前候选验收；当前 H7-02/H7-03 证据均绑定上述最终候选。

## 收敛退出条件（§11.11）

1. 固定参照与去重缺陷台账（`defects.md`）。
2. 生产入口单一：自然语言 Auto/use/显式命令、resume、tool action → host → reducer 校验事件 → durable intent → 实际 Gate → Runtime/Check/Reviewer ports。
3. 生产 evidence 与 SDD：index 构造真实 evidence ports；host 绑定检查/审查/交接/快照/清理回执至 run/stage/Task/workspace/exact Attempt/digest。
4. 收敛预验收：独立 fixture agentDir 安装候选包，faux 执行完整双路径闭环、失败重修、真实工具与检查、负测与架构检查；独立 Reviewer 核对。
5. 冻结并恢复 H7：最终候选上重跑 H7-01、H7-02 与刷新证据，H7-03 四路独立复审通过后才进入 candidate PASS；H7-04 生产需单独授权。
