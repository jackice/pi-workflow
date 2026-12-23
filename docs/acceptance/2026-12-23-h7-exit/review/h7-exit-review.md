# H7 Exit 独立审查报告

- Reviewer: `H7ExitReviewer`（OMP reviewer，只读）
- Review scope: `docs/acceptance/2026-12-23-h7-exit/review-handoff.md`
- Date: 2026-12-23

## Overall verdict: **NOT_READY**

Manifest 与 validator 输出内部一致：143 个 expected-evidence 引用哈希匹配并绑定候选 `b531c85d4b`；保存的 validator 输出为 preflight 1 PASS、candidate 113 PASS、production 114 PASS，均为 0 FAIL / 0 NOT_RUN。108-item candidate denominator 与 H7-04 production package/settings/npm 哈希一致；backup manifest 2440 文件 0 坏哈希。

但仍有未关闭 release-gate 问题。

## Findings

### 1. P1 — H7-04 production smoke 未完成要求的普通自然语言完整交付

- 证据：
  - 计划 `pi-workflow-implementation-plan-v2.5.1.md:1477`：`H7 实际候选与真实授权后的生产 smoke 必须至少一条普通自然语言完整交付，而非仅 ready。`
  - `docs/acceptance/2026-12-23-h7-04/production-switch/result.json:229-239` 仅记录 workflow `ready → cancelled`。
  - `smoke-result.json:107-140` 与 `probes/h7-04-production-smoke.mjs:178-206` 通过 `/workflow start` 启动，等待 `ready`，随后取消，并以此判定 `workflowSmokePassed=true`。
  - `smoke-events.jsonl` 仅包含 standalone task 调用与 workflow start/cancel 通知。
  - `smoke-result.json:139` 记录 approval gate 未激活、bash 被阻塞（`--tools task,workflow` 未启用 Gate/bash 路径）。
- 关闭条件：在授权的生产环境执行并归档至少一条从普通自然语言开始、经过 Gate/check/review/finalization/owner-cleanup 的完整 managed workflow delivery；原始证据绑定 H7-04/A30/A32/V24，并重新生成 production validator 输出。

### 2. P1 — 已批准延期项含 mandatory contract 缺口，却在未关闭前执行了生产切换

- 证据：
  - `docs/acceptance/2026-12-21-h7-03/approved-deferrals.md:8-9` 对 R-SEC-08/R-SPEC-16 和 R-SEC-09/R-SPEC-15 的关闭条件明确写有“生产发布前”。
  - 既有 `review/spec-final-b88fb0.md:70-75` 指出 R-SPEC-15 影响 mandatory §8.5/A16/HC04 lease contract，R-SPEC-16 与 §11.11 的“正式包不能注册 `autoBugFix`”冲突；§12.8 仅允许不影响 mandatory 契约的延期。
  - H7-04 于 2026-12-23 完成生产安装，但上述关闭条件未满足。
- 关闭条件：修复两处契约缺口，补所需负测/并发测试、独立复审、重建/重冻结/重装候选；或由用户明确批准修订计划以缩小这些 mandatory 契约，并同步更新验收证据。

### 3. P2 — R-SPEC-12 仍未解决且未被批准延期

- 证据：
  - `review/spec-delta-b531.md:26` 记录 R-SPEC-12 P2：`model-authorization.json` 上限为实施方自记，批准引文仅覆盖三模型。
  - `closure-matrix.md:94` 标为“非阻断 P2”，未标 resolved/accepted-deferred。
  - `approved-deferrals.md` 未列入 R-SPEC-12。
  - 计划 §12.8 要求未批准 P2 继续处理；`h7-02-authorization-scope.md` 要求明确 request/token/cost limits 与 start/stop window。
- 关闭条件：取得用户对预算/时间窗字段的明确批准并记录到授权证据，或修复并更新 manifest/绑定；若延期则加入 approved-deferrals 并补影响分析/独立复核。

### 4. P2 — closure-matrix 中 R-SPEC-02 仍显示待复核并引用旧报告文本

- 证据：
  - `closure-matrix.md:84` 状态为 `已修正 closure-matrix；待 Spec delta 复核`，并引用 `spec-delta-b531.md#L17: ### 三、R-SPEC-02 — 仍未关闭（P1）`。
  - 当前 `spec-delta-b531.md:3,21` 已为 READY 且写明 R-SPEC-02 已关闭；`summary-b531.json` 也一致。
- 关闭条件：更新 closure-matrix 该行为 resolved 并引用当前 spec-delta hash/citation，重算 `summary-b531.json` 的 closureMatrix hash 及依赖该 summary 的 manifest hash。

## Residual risks / notes

- 非阻断残留：R-EV-08/R-SPEC-14（Collector metadata 缺失）、历史 R-SPEC-08 归档改写、R-IMPL-26 P3、R-EV-14/15/16 P3（授权元数据时间戳/binding、HC09 二进制路径/hash、captured sourceCommit 差异）。
- H7-04 rollback evidence 是经校验的备份与回滚计划，未执行切换后回滚；production smoke 未覆盖 active Gate/bash 路径。
- 上述 blocker 关闭后，这些 residual 应作为显式 release residual 记录。
