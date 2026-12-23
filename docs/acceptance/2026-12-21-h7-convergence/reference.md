# H7 收敛参照基线（2026-12-23 最终候选）

- pi-workflow commit：`b88fb0fd08deccfdd3ee23362935f565c66cb207`
- 工作树：候选冻结源干净（源码/探针提交后重新冻结；证据与候选产物以最终提交为准）
- 计划版本：v2.5.1 + §11.11/§12.8 实施中收敛补充，SHA-256 `a6a256651edc4a610ef8b68450af2f08625a4e278b4acc651f2b65c2925dc969`
- 当前冻结候选：`b88fb0fd08deccfdd3ee23362935f565c66cb207`，tarball `7a802cb3795e2feb5487e69a08670ef7024e86523e85e27a2680f5a982ab320d`，bundle `20d9a384d1d15a7cf0525020d0d08f4f61f784a7635299285d838d1e9575705b`
- 当前配套包：
  - subagents 0.3.15 `47b535fc545cfc84a3eafc5d7c680190430fe9bf`，tarball `32a5c07aaa7d0ef5ce8ccd5f1556274c305a0edd140571f31225d4b3d45c9ffe`
  - gate 0.2.3 `bb4af819f42e4bc11cdc6d7687595b90a377e900`，tarball `a8b440a1e7a8af2d9958bd771381050c344a14f00076765c433a6dbfe9ca616d`
  - session-todo 0.1.4 `232f5f600a6dd20c2e1db0de64221ef03a4d4c30`，tarball `82b59e0e4005d4f4119328185f9d57b35d065cf052f912c0896d8ccf7685401d`
- 历史候选保留在旧证据/旧审查记录中，不用于当前候选验收；当前 H7-02/H7-03 证据均绑定上述最终候选。

## 收敛退出条件（§11.11）

1. 固定参照与去重缺陷台账（`defects.md`）。
2. 生产入口单一：自然语言 Auto/use/显式命令、resume、tool action → host → reducer 校验事件 → durable intent → 实际 Gate → Runtime/Check/Reviewer ports。
3. 生产 evidence 与 SDD：index 构造真实 evidence ports；host 绑定检查/审查/交接/快照/清理回执至 run/stage/Task/workspace/exact Attempt/digest。
4. 收敛预验收：独立 fixture agentDir 安装候选包，faux 执行完整双路径闭环、失败重修、真实工具与检查、负测与架构检查；独立 Reviewer 核对。
5. 冻结并恢复 H7：最终候选上重跑 H7-01、H7-02 与刷新证据，H7-03 四路独立复审通过后才进入 candidate PASS；H7-04 生产需单独授权。
