# H7-03 Review Handoff (candidate 1607e8b)

## 目标

复审 H7 候选是否可进入 H7-03 通过：

1. H7-02 全部证据绑定候选 `26f939a`。
2. managed Writing/Investigation 与 host Dual-Pass 真实经过宿主路径。
3. 新增 Host check 执行、Gate 证据合并、非 coding 完成路径是否安全一致。
4. 是否存在阻断 P0/P1。

## 范围

- candidate gitHead：`1607e8bd023e6328000e68884a26dfca7e747e3d`
- workflow tarball：`52b2ee8d09f6e53cd367bfd4065f957d7de1adaa5f3ea78461507a3830ed4554`
- workflow bundle：`fb49d60c40b8487bcc74e4b50a5bc29cd5222cd9b804af464c9a1e9d92d86c3e`
- subagents：`ccb276fda6133614c990ea555b72ab1308a55f1a41650eb7f7d55ee00bf5b349`
- gate：`a8b440a1e7a8af2d9958bd771381050c344a14f00076765c433a6dbfe9ca616d`
- 重点：`src/integrations/host.ts`、`index.ts`、`src/core/gates.ts`、`src/core/reducer.ts`、`src/release/validate.ts`、`src/validate-cli.ts`、`probes/h7-02-*.mjs`
- 证据根：`docs/acceptance/2026-12-11-h7/`

## 计划依据

- `dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md`
- H7-02/H7-03、§12.5 A32/V24、§13

## 实现摘要

本轮修复：

- Gate check 经 `runManagedCheck` 获取 Gate lease。
- check 失败会阻断 verify/complete。
- check 证据按 `endedAt` 排序。
- Writing/Plan G5 要求 reviewed/approved deliverable。
- `checkId` 进入 tool schema。
- `checks.json` 摘要写入 run 的 `check-manifest.json`，变化即阻断。
- `/workflow start` 支持 `risk:complex`；slash 命令不再触发 auto activation。
- complex entry 补 `shortPlanDigest`。
- validator 强制 `--manifest`，并校验 environment 与 candidate/result.json 一致。
- routing fixture 增加 `writeAllowed`/`expectedGate`/`unacceptable`/`maxTurns`，并补 active-run/pin/mis-route。
- Host Dual-Pass 改为两个真实 reviewer 审同一 host artifact。
- 各探针报告增加 candidate/bundle/gate 绑定。
- 新增 abnormal check 与 long-task 证据。

## 验证证据

- `npm test`：222/222。
- `tsc --noEmit`：通过。
- preflight validator：`ok=true`，H7-03/H7-04 排除。
- 冻结候选 26f939a：
  - Feature/Bug：completed
  - Routing：64/64 ×2
  - Chat/Plan：allPassed
  - Managed Writing：completed，check evidence
  - Managed Investigation：completed，check evidence
  - Host Dual-Pass：complex risk，两 reviewer 记录
  - Direct Dual-Pass：两 verdict

## 已知限制

- Host Dual-Pass verdict 由两个独立 reviewer 子进程产生，再由父模型写入 host；host 校验 reviewer 名称与 artifact digest，不密码学证明来源。
- `checks.json` 仍是 agentDir 内用户配置，当前只做 run 内摘要冻结，不是 ApprovalStore 用户审批。
- non-coding check 的 workspace claim 为显式 N/A，仅使用 Gate lease。
- H7-04 未授权。

## 候选与仓库 HEAD

候选源码冻结于 `1607e8b`，tarball 由该提交产生。之后仅有测试探针/证据/文档提交（`650beff`），`npm pack` 不包含这些文件；tarball 内容仍对应 `1607e8b`。
