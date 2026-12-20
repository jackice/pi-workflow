# H7-03 四路独立复审交接（候选 8596471）

## 冻结候选

- candidate gitHead：`8596471dd610e6e85864e84852cbdcfd9ed8b11a`
- workflow tarball：`d611d7393f31b4cd15725d9dc8163a85fea498d3f87c49c0c92aa46db5632449`
- workflow bundle：`1241d59e61179d37cfceefa4e3b579b04d572e51da6d0b326e8d0f2cb9f30ee1`
- subagents bundle：`b634cafbc2a0547ea8a7013b798d9ca2beaca4de3f66febd35d232d059af2a75`
- gate：`3cf07fd6a09b77bd4e752670a408754cb8660568959e84c47d53c90a074be92b`
- 证据提交：`f45052f`

## 复审范围

- 候选 workflow 源码与打包产物、验证器、生产入口
- `docs/acceptance/2026-12-11-h7/` 安装证据、manifest、分母与 38 个 H7-02 结果
- `probes/` 中 H7-02 探针与其记录格式

## 已知验证

- workflow 单测 245/245、tsc 通过；subagents 589/589
- H7-02 全量 `8596471` 重跑通过；candidate validator 仅 `H7-03/A32/V24 NOT_RUN`
- A27 真实 Pi：cold p95 delta 14ms（off p95 405 / on p95 419）、idle RSS delta 0.3125MiB（+320KB）、线程 delta 0、provider 0
- HC05 含 node/python/rust/java/go 与 Red 报告契约、Red 负测、reportContract；冻结测试输入篡改负测位于 serial-sdd 单测与 a23-scope
- 最近修复：移除生产 `runH2E2E` 自动修复夹具；Serial SDD 接入 `RegressionBinding`；SDD managed-check 持久化 `definition`；G3 检查拒绝 `releaseConfirmed:false`；报告路径拒绝 symlink/root 逃逸与超限前读取；Complex `sdd_run` 按 risk+stage 门禁。

## 未关闭/需重点审查

- `sdd_run` 仍在 reducer/Gate 单一闭环之外：不执行 stage gate、不写 Task 完成状态、不经 `COMPLETE`；生产 `evidence` 仍为 stub（`handoff.permitted:false`、`checks:[]`），coding 无法通过 G3/G5。
- 真实模型 Feature/Bug/Complex fixture 仍运行 `*-standard`；Complex 仅 `complex-variant` 验证创建与 sdd_run 门禁，未跑全阶段。
- §9.2 Red 无报告退路仍存在（`redAssertionObserved` 在无 report 时用 stderr+exitCode）。
- 生产 `entry` 仍用 goal 哈希伪造 complex 的 goal/scope/shortPlan digest；bug-fix/refactoring/performance complex 缺 entry 字段仍被拒绝。
- HC01/HC04 待审批 in-flight、cleanup unknown、丢结束事件、未登记写者等负测仍缺；HC02 旧 attemptId 控制拒绝、HC09 Pi 1.8.0 兼容拒绝未补。
- A23 负向 fixture、A24 非核心 workflow faux 仍缺。
- validator sourceEvidence 对无 `binding` 的旧记录、顶层 `workflowLoaded:false` 的证据仍需核对。
- 复审请特别核对：真实完成路径是否仍依赖旁路；受管写入清理语义；review attempt 是否伪造；scope/授权是否有生产旁路。
