# H7 Exit 独立审查交接包

## 评审目标

确认 H7 Exit / 最终 DoD 是否满足计划 v2.5.1 要求：H7-01..H7-04 全部证据通过、候选与生产 validator 无 blocker、无未解决 P0/P1、已批准延期范围不阻断必做契约、生产安装/回滚与独立复审记录完整。

## 评审范围

- Files/evidence:
  - `docs/acceptance/2026-12-11-h7/expected-evidence.json`
  - `docs/acceptance/2026-12-11-h7/preflight/`（H7-01）
  - `docs/acceptance/2026-12-21-h7-02/`（H7-02）
  - `docs/acceptance/2026-12-21-h7-03/review/`、`closure-matrix.md`、`approved-deferrals.md`（H7-03）
  - `docs/acceptance/2026-12-23-h7-04/production-switch/`（H7-04）
  - `docs/acceptance/2026-12-23-h7-exit/`（本交接、summary、三个 validator 输出）
- Tasks: H7-01、H7-02、H7-03、H7-04、最终 DoD 聚合检查。
- Out of scope: 不修改代码/证据，不重新执行付费模型，不执行生产切换或 `npm publish`；评审为只读。

## 计划依据

- Plan: `/Users/jackice/dev/src/github.com/jackice/dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md`
- 关键条款：§11.11 生产执行链收敛、§12.5 分阶段 validator、§12.8 冻结证据/独立复审/延期、§13 发布边界、H7-01..04 放行条件与 A30/A32/V24。

## 实现摘要

- H7-01：候选 `b531c85d4b` 预检；workflow 272/272、subagents 589/589、tsc 0、架构 5/5、性能 12/12。
- H7-02：19 项真实模型/宿主 evidence（Feature/Bug/Complex、Chat/Plan、Managed Writing/Investigation、Routing 两模型、Dual-Pass/Conflict/Host Dual、Long-check、A27 SLO 等）全部绑定最终候选。
- H7-03：四路独立复审 READY；115 finding closure-matrix；P0/P1=0；已批准 P2/环境延期见 `approved-deferrals.md`。
- H7-04：按授权方案 A 备份并安装本地冻结 tarball；loader 0 error/warning；真实 standalone Task smoke 通过；Workflow smoke `feature-standard` ready → cancelled，owner/workspace closed、无 active/unknown；A30/A32/V24 production evidence 绑定；rollback plan 已校验。
- H7-04 后：production validator 114 PASS / 0 FAIL / 0 NOT_RUN；H7-04 提交 `4c8d8139d0` 已推送。

## 验证证据

- `node --experimental-strip-types src/validate-cli.ts --phase preflight --manifest docs/acceptance/2026-12-11-h7/expected-evidence.json --docs-root docs/acceptance` → `ok=true`，1 PASS / 0 FAIL / 0 NOT_RUN
- `node --experimental-strip-types src/validate-cli.ts --phase candidate ...` → `ok=true`，113 PASS / 0 FAIL / 0 NOT_RUN
- `node --experimental-strip-types src/validate-cli.ts --phase production ...` → `ok=true`，114 PASS / 0 FAIL / 0 NOT_RUN
- 输出保存在 `preflight-validator.json`、`candidate-validator.json`、`production-validator.json`。

## 已知残留与风险

- 已批准延期（P2/环境项）：R-SEC-08/R-SPEC-16、R-SEC-09/R-SPEC-15、R-EV-08/R-SPEC-14、历史 R-SPEC-08；无未关闭 P0/P1。
- 非阻断残留：R-SPEC-12 P2；R-EV-14/15/16 P3；R-IMPL-26 P3。
- H7-04 生产 smoke 新增一条 cancelled run（`06a2f5a9-82c4-4033-810e-4c624344fc71`）；无 active/unknown；settings/npm manifest 未改变；备份位于 `/Users/jackice/pi-workflow-backups/2026-12-23-h7-04`。
- 未执行 `npm publish`（方案 A 使用本地冻结 tarball，符合授权范围）。

## 请求 reviewer

请独立核对上述范围、计划条款、验证输出与生产证据，给出 H7 Exit / 最终 DoD 的 READY / NOT_READY 结论、发现列表（含严重度与关闭条件）及剩余风险。只读评审，不改文件。
