# H7 Full Acceptance & Release（H7-01 切片）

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
| 证据 hash | `expected-evidence.json` | 6 个证据 SHA256 校验通过 |

后续阶段明确 NOT_RUN，不伪造 PASS：

- H7-02：`model_authorization_required`（未授权真实模型花费）。
- H7-03：依赖 H7-02 与独立最终 review。
- H7-04：依赖 H7-03 候选与生产授权证据。

注：H6 阶段已在用户授权下做过生产切换，但该操作早于 H7-03 候选评审，不能计为 H7-04 PASS。
