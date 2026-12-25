# Pi Workflow v3.1.1 — H6 Writing 改造与候选 packed 矩阵进展

状态：**Writing §6.2 已改造；候选 packed 矩阵 PARTIAL（N01–N10/Q15–Q17 通过，Q18/Q19 与全真实 Pi 全变体 packed 仍 NOT_RUN）。**

## Writing workflow 改造

`workflows/writing.yaml` 已按 §6.2 改为 research → outline → draft → review 结构：

- Simple：main `research(report)` → main `outline(report, inputs: research)` → main `draft(document, inputs: research,outline)` → project-output `save/verify` → complete。
- Standard：main research → main outline → writer draft → `fact-review`(editorial-reviewer) → project-output plan/save/verify → complete。
- Complex：main research → main outline → writer draft → `editorial-review` → project-output file-spec/spec-review/spec-approve/file-plan/plan-review/plan-approve/save/verify/final-review → complete。
- `writing.yaml` 保持 write document `targets: [response, project-file]`；response 编译时过滤 project-output stage，保持只读响应路径。

### Q15 证据不足回研究

- `src/workflow/engine.ts` `handleReviewFailure`：document 的 review 失败且 finding/reason 含 `EVIDENCE_INSUFFICIENT` 时，定位 draft（producer）最早上游 report artifact（research），递增 repairs（受 maxRepairs 限制）并 `returnToStage(research)`；`invalidateFromStage` 清除 research/outline/draft/review，重新验证下游。
- 测试：`tests/e2e/variants.test.ts` `[T09/H6/Q15]`：第一次 editorial review 返回 `EVIDENCE_INSUFFICIENT`，research 被重新提交，第二次 review pass 后完成。

## 候选 packed/e2e 矩阵

脚本：`docs/acceptance/2026-12-25-h6-v311/probes/h6-packed-matrix.mjs`
结果：`docs/acceptance/2026-12-25-h6-v311/probes/h6-packed-matrix.json`

矩阵当前结果：

| 项 | 状态 | 证据 |
|---|---|---|
| N01–N10 | PASS(faux/e2e/probe) | H3 host probe、H1/H2 probes、guard/routing/schema/recovery tests |
| Q15 Writing 回研究 | PASS(e2e) | variants.test.ts Q15 |
| Q16 Feature Simple/Complex | PASS(e2e) | simple/complex tests（真实 Git/checks/faker reviewer） |
| Q17 七定义/custom | PASS(e2e) | workflows/schema tests |
| Q18 未授权 commit/push/cleanup unknown | NOT_RUN | 待补 packed 负测 |
| Q19 多 Skill catalog/100 cycles | NOT_RUN | 待补性能/catalog 矩阵 |
| 真实 Pi 全变体 packed | PARTIAL | built bundle probes + e2e；尚未完整 all-variant real-Pi packed |

## 本地验证

- `npm run typecheck`：PASS
- `npm test`：106/106 PASS（含 H4/H5/Q15 新测试）
- `h6-packed-matrix`：N01–N10/Q15–Q17 PASS；Q18/Q19 NOT_RUN
- bundle SHA-256：`17ebb8df007342893b5662cb33b766e1e97a9549b401bedd7952f7127a1b4ed3`

## 剩余

- 补 Q18/Q19 与真实 Pi 全变体 packed 矩阵（包括 Writing response/project-file、其他五定义变体、UI/性能/清理）。
- H6 未达到 Exit；H7 candidate validator 需要完整 H6 分母和真实模型授权，不能作为最终候选 PASS。
