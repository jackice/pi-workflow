# R0 冻结：长期测试清单与命令注册（T01–T20）

依据：方案 §13.1–13.2。当前仅 R0 探针与 RED 回归已落地；下表是 R1–R6 的长期测试落点，执行时必须按此登记到 README/package scripts，不得以一次性探针替代长期测试。

## 命令接口（R1 起逐步落地，R6 前全部存在）

```bash
npm ci
npm run typecheck
npm test
npm run test:contracts
npm run test:integration
npm run test:architecture
npm run build
npm pack --json
npm run test:packed -- --bundle ./candidate/binding.json --suite all
npm run benchmark -- --baseline ./baseline/binding.json --out-dir ./artifacts/perf
npm run validate -- --phase preflight --manifest ./artifacts/manifest.json
npm run validate -- --phase candidate --manifest ./artifacts/manifest.json
npm run validate -- --phase production --manifest ./artifacts/manifest.json
```

## T01–T20 映射

| ID | 长期测试文件/命令 | 最迟阶段 | R0 当前状态 |
|---|---|---|---|
| T01 | `tests/contracts/schema.test.ts`（+ packed index） | R1 | RED 已写：`tests/r0/v3-schema-red.test.ts`（旧 parser 失败）；R1 迁移为 contracts 并注册 |
| T02 | `tests/e2e/registry.test.ts` | R1/R4 | 未实现（R1） |
| T03 | `tests/e2e/routing.test.ts` | R1/R4 | R0 已有 input source `rpc/extension` 实际探针；完整路由待 R1 |
| T04 | `tests/e2e/guard.test.ts` | R1/R3 | R0 host guard 探针部分：cover write/bash；edit/task/debug/unknown 需 R1 完整负测 |
| T05 | `tests/contracts/agent-binding.test.ts`（+ packed custom role 多 skill） | R2 | R0 `listAgents` 实际返回 4 内置 AgentBinding；完整 multi-skill 待 R2 |
| T06 | `tests/contracts/delegate.test.ts`（同 service/owner/epoch/operation/claim） | R2 | R0 已测 hello/listAgents/owner + owner mismatch/stale epoch/invalid delegate/write-without-workspace 拒绝；实际 delegate 正例待 R2 |
| T07 | `tests/e2e/simple.test.ts` | R3 | 未实现 |
| T08 | `tests/e2e/complex.test.ts` | R4 | 未实现 |
| T09 | `tests/e2e/variants.test.ts` | R4 | 未实现 |
| T10 | `tests/e2e/readonly.test.ts` | R4 | 未实现 |
| T11 | `tests/integration/lease.test.ts` | R3/R5 | R0 Gate lease 探针 7/7（真实 Gate 0.2.3 + user_bash/tool_bash） |
| T12 | `tests/integration/recovery.test.ts` | R5 | 未实现（旧 H5 证据仅历史参考） |
| T13 | `tests/e2e/integrations.test.ts` | R5 | 未实现 |
| T14 | `scripts/benchmark.mjs` + UI fixture | R5 | 性能门槛已冻结于 `contract-freeze.md`；旧 H5 benchmark 仅历史 |
| T15 | `tests/contracts/architecture.test.ts` + pack manifest | R5 | 未实现 |
| T16 | clean clone + pack + evidence extraction + validator | R5/R6 | R0 clean clone `npm ci`/tsc/旧测试复跑已记录；v3 pack/validator 待 R5/R6 |
| T17 | `scripts/validate.mjs` preflight/candidate/production 负测 | R6 | 未实现（旧 validator 仅历史） |
| T18 | 安装新包/role drift/旧生产回滚演练 | R6/R7 | 未实现；生产状态隔离已盘点（含 3 条 quarantine unknown） |
| T19 | 冻结 packed 真实模型场景（授权前 faux） | R6 | 未实现 |
| T20 | 独立 reviewer（设计/实现/安全/证据/最终包） | R6/R7 | R0 独立审查 READY 见 `review/r0-review.md` |

## R0 已落地命令

- `node scripts/r0-inventory.mjs` → `inventory.json`
- `H0_EVIDENCE_ROOT=$PWD/docs/acceptance/2026-12-23-r0/probes/host node scripts/h0-host-probe.mjs` → 16/16
- `H2_EVIDENCE=$PWD/docs/acceptance/2026-12-23-r0/probes/gate-lease H2_SCENARIO=lease node probes/h2-gate-lease-probe.mjs` → 7/7
- `node scripts/r0-runtime-probe.mjs` → 8/8（含 4 个 admission negative）
- `node scripts/r0-trust-probe.mjs` → 4/4（trusted/untrusted + rpc/extension provenance）
- `node --test tests/r0/v3-schema-red.test.ts` → 预期 RED（R1 转 GREEN 后迁入 `tests/contracts/schema.test.ts`）

## 证据规范

每条记录至少包含：`{id, phase, scenario, sourceCommit, dependencies, packageHashes, actualLoadedPathsAndHashes, environment, configDigest, definitionDigest, agentBindings, command, cwd, toolSource, providerMode, timestamps, result, assertionResults, artifactRefsAndHashes, collectorVersion}`；N/A 由预冻结适用性矩阵确定；缺项/未授权/失败必须显式 FAIL/NOT_RUN/blocked。
