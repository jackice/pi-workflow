# Pi Workflow v3.1.1 — H6 Writing 改造与全变体 packed 矩阵

状态：**N01–N10、Q15–Q19 与 24/24 real-Pi 全变体 packed 矩阵全部通过；H4/H5 第三轮独立审查 PASS；H7 preflight/candidate 已在当前候选提交重绑定并等待最终独立复审。**

## Writing workflow 改造

`workflows/writing.yaml` 已按 §6.2 改为 research → outline → draft → review 结构：

- Simple：main `research(report)` → main `outline(report, inputs: research)` → main `draft(document, inputs: research,outline)` → project-output `save/verify` → complete。
- Standard：main research → main outline → writer draft → `fact-review`(editorial-reviewer) → project-output plan/save/verify → complete。
- Complex：main research → main outline → writer draft → `editorial-review` → project-output file-spec/spec-review/spec-approve/file-plan/plan-review/plan-approve/save/verify/final-review → complete。
- `writing.yaml` 保持 write document `targets: [response, project-file]`；response 过滤 project-output stage。

### Q15 证据不足回研究

- `src/workflow/engine.ts` `handleReviewFailure`：document review 失败且 finding/reason 含 `EVIDENCE_INSUFFICIENT` 时，定位 producer 最早上游 report artifact（research），递增 repairs（受 maxRepairs 限制）并 `returnToStage(research)`；`invalidateFromStage` 清除 research/outline/draft/review，重新验证下游。
- 测试：`tests/e2e/variants.test.ts` `[T09/H6/Q15]`。

## Q18/Q19 证据

### Q18 未授权 commit/push + cleanup unknown

- 新增 `tests/e2e/security-h6.test.ts`：真实 Git 仓库 + bare remote，simple Feature 完成后断言 HEAD 未变化、远端无 refs、工作区保留 `M calc.js`，且 run 终态 `completed` 带 `terminal.changedPaths`。
- cleanup unknown 保护由 `tests/integration/lease.test.ts` `[T11] cleanup unknown lease cannot be recovered and remains protected` 覆盖；cleanup unknown 时 `recover` 返回 blocked，保留 lease，不宣称完成。
- 矩阵结果：`Q18 PASS(e2e)`。

### Q19 多 Skill catalog + 100 cycles

- 探针：`docs/acceptance/2026-12-25-h6-v311/probes/q19-skill-catalog-cycles.mjs`。
- 300 个 Skill（总正文 625,200 bytes）：`inheritedSkills` 仅 62,317 bytes，`bodyInjected:false`，300 个描述项存在，加载 5.82ms。
- idle 100 轮 native host：`beforePayloads:0`、`extraRuns:0`、`extraHandles:0`，耗时 1.88ms。
- 原始 SLO benchmark（100 cycles）通过：`benchmark/evaluation.ok=true`；`journalAppend1000Ms=3527.135`、`workflowStartLoadMs=25.91`、`durableCycles100Ms=2203.413`、`extraHandles=0`。
- 矩阵结果：`Q19 PASS(probe+benchmark)`。

## real-Pi 全变体 packed 矩阵（24/24 PASS）

探针：`docs/acceptance/2026-12-25-h6-v311/probes/h6-full-variants-packed.mjs`
parent driver：`probes/v311-packed-variants-driver.mjs`
子 provider：`tests/fixtures/r4-variants-child-provider.mjs`
结果：`docs/acceptance/2026-12-25-h6-v311/probes/full-variants/result.json`

覆盖 7 个 managed definitions 的全部适用变体：

| Workflow | 用例 | 结果 |
|---|---|---|
| feature | simple / standard / complex | PASS |
| bug-fix | simple / standard / complex | PASS |
| refactoring | simple / standard / complex | PASS |
| performance | simple / standard / complex | PASS |
| review | simple / standard / complex | PASS |
| investigation | simple / standard / complex | PASS |
| writing | simple / standard / complex × response / project-file | PASS（6/6） |

每个用例通过真实 Pi RPC 加载 `bundle/index.js`、`pi-subagents/bundle/index.js` 和 `pi-approval-gate/index.ts`，验证：

- run 终态 `completed`、workflow 工具调用、artifacts 记录、review 次数下限；
- code/writing project-file 用例的 Gate activity lease 已获取且全部释放；
- inline 用例保留工作区修改；serial-sdd 用例 origin 保持 clean、HEAD 不变，workspace 隔离生效；
- complex 用例经过 `spec-approve` 与 `plan-approve` 审批，且审批输入快照未变化；
- writing project-file 用例真实写入 `README.md`，writing response 用例不触发 project-output 阶段；
- review 用例覆盖 dual-pass/readonly，investigation 覆盖 fanout report。

候选绑定（`full-variants/result.json`）：

- workflow bundle SHA-256：`c4c70d73be1cc03ac8064cf8dd21b2b491fc744ba3e58d0246c566b7b82dc497`
- subagents commit：`a82b04308d1ac008dbb54776278f61bd5609a7f4`
- subagents bundle SHA-256：`69c973b2ea6a337c7549f0a9a6008917cbe1cf2e0c96c64bfd21f27dad80339a`
- gate commit：`bb4af819f42e4bc11cdc6d7687595b90a377e900`
- gate extension SHA-256：`3cf07fd6a09b77bd4e752670a408754cb8660568959e84c47d53c90a074be92b`
- workflow commit：`043e40ea22e1bbea2fabb4504fd26240aceda2eb`（H6 矩阵产物生成于 `a974fbb`；`043e` 仅 scripts/docs 变化，bundle SHA 与 `a974fbb` 相同）

## 候选 packed/e2e 矩阵

脚本：`docs/acceptance/2026-12-25-h6-v311/probes/h6-packed-matrix.mjs`
结果：`docs/acceptance/2026-12-25-h6-v311/probes/h6-packed-matrix.json`

| 项 | 状态 | 证据 |
|---|---|---|
| N01–N10 | PASS(faux/e2e/probe) | H3 host probe、H1/H2 probes、guard/routing/schema/recovery tests |
| Q15 Writing 回研究 | PASS(e2e) | variants.test.ts Q15 |
| Q16 Feature Simple/Complex | PASS(e2e+packed-simple+all-variants) | simple/complex tests + Feature packed + 24 用例全变体 |
| Q17 七定义/custom | PASS(e2e+all-variants) | workflows/schema tests + 七定义全变体 packed |
| Q18 未授权 commit/push/cleanup unknown | PASS(e2e) | security-h6 + lease cleanup unknown |
| Q19 多 Skill catalog/100 cycles | PASS(probe+benchmark) | q19 probe + benchmark SLO |
| 全变体 real-Pi packed | PASS(24/24) | `full-variants/result.json` |

矩阵状态：

`PASS(local+e2e+real-Pi packed): N01-N10/Q15-Q19 and all-variant packed matrix pass (24/24 real-Pi cases, Gate activity leases acquired/released, approvals, response/project-file, serial-sdd workspaces). H7 candidate validator 与 T20 READY 复审已通过；生产安装/回滚/smoke 仍需另行授权。`

## 本地复跑验证

- `node docs/acceptance/2026-12-25-h6-v311/probes/h6-packed-matrix.mjs`：exit 0；`fullVariantsPassed:true`，13 个测试套件与全部 probes 通过
- `npm run typecheck`：PASS
- `npm test`：**121/121 PASS**
- `npm run build`：PASS
- bundle SHA-256：`c4c70d73be1cc03ac8064cf8dd21b2b491fc744ba3e58d0246c566b7b82dc497`
- `node scripts/t17-validator-probe.mjs`：**32/32 PASS**

## 当前状态

- H7 candidate：preflight/candidate validator `ok=true`，T20 独立复审 `READY`（P0/P1=0）；`candidate-freeze.json` 已按当前候选证据刷新。
- 生产安装/回滚/smoke/production validator 仍需另行授权。
