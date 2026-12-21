# H7 收敛参照基线（2026-12-21）

- pi-workflow commit：`1dca238166579dc793a805524419f70ea641c080`
- 工作树：干净（无未提交改动）
- 计划版本：v2.5.1 + §11.11/§12.8 实施中收敛补充，SHA-256 `a6a256651edc4a610ef8b68450af2f08625a4e278b4acc651f2b65c2925dc969`
- 最后冻结候选：`8596471dd610e6e85864e84852cbdcfd9ed8b11a`，证据提交 `f45052f`；该候选仅存历史参考，不作为当前 H7 通过依据。
- 上一轮冻结候选包（历史）：
  - workflow 0.2.0 `8596471…` sha256 `d611d7393f31b4cd15725d9dc8163a85fea498d3f87c49c0c92aa46db5632449`
  - subagents 0.3.15 `0e26e9c2…` sha256 `e579fef2931b266e18ea33e68136bb8ee4b3893886b40c0d1e8f7afe43ada27c`
  - gate 0.2.3 `bb4af819…` sha256 `a8b440a1e7a8af2d9958bd771381050c344a14f00076765c433a6dbfe9ca616d`
  - session-todo 0.1.4 `232f5f60…` sha256 `82b59e0e4005d4f4119328185f9d57b35d065cf052f912c0896d8ccf7685401d`
- 当前源码与包关系：`1dca238` 是当前源码基线；本轮收敛完成前不构建新候选、不恢复 H7-02 真实模型重跑。

## 收敛退出条件（§11.11）

1. 固定参照与去重缺陷台账（`defects.md`）。
2. 生产入口单一：自然语言 Auto/use/显式命令、resume、tool action → host → reducer 校验事件 → durable intent → 实际 Gate → Runtime/Check/Reviewer ports。
3. 生产 evidence 与 SDD：index 构造真实 evidence ports；host 绑定检查/审查/交接/快照/清理回执至 run/stage/Task/workspace/exact Attempt/digest。
4. 收敛预验收：独立 fixture agentDir 安装候选包，faux 执行完整双路径闭环、失败重修、真实工具与检查、负测与架构检查；独立 Reviewer 核对。
5. 冻结并恢复 H7：收敛 Exit 通过后按 §12.8 预检、H7-01→02→03→04 继续。
