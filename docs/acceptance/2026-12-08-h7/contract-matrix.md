# H7 Full Acceptance & Release（H7-01 切片）

## H7-02 真实模型（已授权 deepseek）

授权：all fixtures，模型 `opencode-go/deepseek-v4.1-flash`；无额外预算上限。

| Fixture | 结果 | 成本 |
|---|---|---|
| Feature simple | PASS | ~0.00019 |
| Bug fix | PASS | 实测 |
| Writing | PASS | 实测 |
| Investigation | PASS | 实测 |
| Complex two dependent Task（managed workspace） | PASS | ~0.00032 |
| 总成本 | 约 0.00046 |  |

证据：`probes/real-model/result.json` + 每 fixture JSONL/stderr。  
**补齐 managed SDD**：`probes/managed-sdd/result.json` 记录真实模型 Serial SDD 闭环——Feature Simple 单 Task、Complex 两 Task 依赖（A 修复 add，B 新建 multiply 测试/实现），真实 Red/Green、B 前置产物重建 Red、真实 fresh review、integration/final review 全部 completed。H7-02 记为 **FAIL（FIXTURE_NOT_PACKED）**：managed SDD 直接 import src 引擎,未加载 packed workflow 扩展；真实成本约 0.028 managed + 0.0036 direct。

同时修复真实产品缺陷：mutating Task 在 v2 operation 下不再被 generic read-only 守卫误拦；生产 agentDir 已重装修复包。

## H7-01 阶段预检

- 验证器：`npm run validate -- --phase preflight|candidate|production`
- 正/负测试：`tests/unit/release-validate.test.ts`
- 预检报告：`preflight-report.json`（PASS）
- 候选报告：`candidate-report.json`（blocked）

| 检查 | 证据 | 结果 |
|---|---|---|
| workflow tests | `probes/preflight/workflow-tests.log` | 164/164 |
| subagents tests | `probes/preflight/subagents-tests.log` | 397/397 |
| workflow tsc | `probes/preflight/workflow-tsc.log` | exit 0 |
| subagents tsc | `probes/preflight/subagents-tsc.log` | exit 0 |
| performance | `probes/preflight/performance.json` | pass |
| packed load | `probes/preflight/packed.json` | 0 errors；workflow tool/command |
| 证据 hash | `expected-evidence.json` | H7-01 6 个证据 SHA256 校验通过 |
| H7-02 | 真实模型 5 fixture + managed SDD 2/2 completed，但未走 packed workflow | FAIL |

后续阶段明确 NOT_RUN，不伪造 PASS：

- H7-02：FAIL（FIXTURE_NOT_PACKED；真实模型证据仅库级）。
- H7-03：依赖 H7-02 与独立最终 review。
- H7-04：依赖 H7-03 候选与生产授权证据。

注：H6 阶段已在用户授权下做过生产切换，但该操作早于 H7-03 候选评审，不能计为 H7-04 PASS。
