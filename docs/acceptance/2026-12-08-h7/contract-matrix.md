# H7 Final Acceptance & Release

## 结果

| 条目 | 状态 | 证据 |
|---|---|---|
| H7-01 preflight | PASS | `preflight-report.json`;workflow 166/166、subagents 398/398、双 tsc 0、packed load 0 error |
| H7-02 packed 真实模型 | PASS | `probes/packed-sdd/result.json`;Feature Simple/Complex 两 Task completed |
| H7-02 direct 真实模型 | PASS | `probes/real-model-gpt6/result.json`;Feature/Bug Fix/Writing/Investigation/Complex Task |
| H7-03 独立 review | PASS | `reviews/h7-candidate-review-3.md`;无 P0/P1 |
| H7-04 生产切换 | PASS | `probes/production-switch/result.json`;Task/Workflow smoke |
| candidate validator | PASS | 3 PASS / 0 FAIL / 0 NOT_RUN |
| production validator | PASS | 4 PASS / 0 FAIL / 0 NOT_RUN |

## H7-02

模型：`openai-codex/gpt-6-luna`。

- packed workflow `bundle/index.js` + subagents bundle + RPC。
- managed workspace、四类内容绑定批准、`runComplexSdd`、fresh reviewer、nested worker/reviewer。
- Feature Simple completed；Complex 两 Task completed。
- direct fixtures 5/5 PASS，成本约 `0.00222`。
- approval-gate 明确 `not_loaded`；fixture implementer 无 bash。

## H7-04 生产

| 包 | 安装 bundle SHA256 |
|---|---|
| pi-workflow | `afa95349513922c3cb50bbcc56c8ff42130f8fa560aab60be20b36437b4a7a00` |
| pi-subagents | `0dcde62e423b5abfbf7f8bf497d0d5939d409cdbbc2a42226ce9958a2c9b0069` |

- `pi list` exit 0。
- 真实 standalone Task：taskStart 1/taskEnd 1/error false。
- Workflow smoke：managed workspace 创建，status ready。
- 回滚备份：`pi-workflow-backups/2026-12-08-h7`，含切换前 hash 与 settings。

## H7 Exit / DoD

- H7 Exit：PASS（H7-01..04 与 candidate/production validator 全部通过）。
- 最终 DoD：以 H0–H7 累计证据与 production validator 为放行口径。
- 残余覆盖说明：
  - 本轮未重新视觉验收交互式 TUI 全矩阵；生产 UI 通过 `pi list`、packed load、RPC/workflow smoke。
  - approval-gate 在途 bash 审批未由 packed SDD fixture 覆盖；fixture 明确不加载 gate、worker 无 bash。
  - H7-02 四次批准为 RPC UI 自动确认，内容绑定且不可由模型自批；独立 H7-03 判定非 P1。
