# H7 收敛参照基线（2026-12-21）

- pi-workflow commit：`64d757fba408101fb391e7d41e79d92023d90e42`
- 工作树：干净（无未提交改动）
- 计划版本：v2.5.1 + §11.11/§12.8 实施中收敛补充，SHA-256 `a6a256651edc4a610ef8b68450af2f08625a4e278b4acc651f2b65c2925dc969`
- 当前冻结候选：`64d757fba408101fb391e7d41e79d92023d90e42`，tarball `5262563674f9db1138310f1479e629881d6b6ca1406ca974871cc798f04d9209`，bundle `f9fd84017b87c3eac70054a369aa5fc511c8a6dc27d3d304c1a9fd48577ee42e`。
- 上一轮冻结候选包（历史）：
  - workflow 0.2.0 `64d757f…` sha256 `5262563674f9db1138310f1479e629881d6b6ca1406ca974871cc798f04d9209`
  - subagents 0.3.15 `0e26e9c2…` sha256 `e579fef2931b266e18ea33e68136bb8ee4b3893886b40c0d1e8f7afe43ada27c`
  - gate 0.2.3 `bb4af819…` sha256 `a8b440a1e7a8af2d9958bd771381050c344a14f00076765c433a6dbfe9ca616d`
  - session-todo 0.1.4 `232f5f60…` sha256 `82b59e0e4005d4f4119328185f9d57b35d065cf052f912c0896d8ccf7685401d`
- 当前源码与包关系：`64d757f` 是当前冻结候选源码；候选 tarball 已冻结，H7-02 真实模型证据已在授权范围内重跑。

## 收敛退出条件（§11.11）

1. 固定参照与去重缺陷台账（`defects.md`）。
2. 生产入口单一：自然语言 Auto/use/显式命令、resume、tool action → host → reducer 校验事件 → durable intent → 实际 Gate → Runtime/Check/Reviewer ports。
3. 生产 evidence 与 SDD：index 构造真实 evidence ports；host 绑定检查/审查/交接/快照/清理回执至 run/stage/Task/workspace/exact Attempt/digest。
4. 收敛预验收：独立 fixture agentDir 安装候选包，faux 执行完整双路径闭环、失败重修、真实工具与检查、负测与架构检查；独立 Reviewer 核对。
5. 冻结并恢复 H7：收敛 Exit 通过后按 §12.8 预检、H7-01→02→03→04 继续。
