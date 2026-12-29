# H1 契约证据映射（关闭版）

日期：2026-12-29  
状态：**H1 CONTRACT FROZEN — OK TO ENTER H2**（第三轮独立复审 P0=0/P1=0，`docs/v320/h1-rereview.md`）；fixtures/契约/证据缺口已关闭。产品实现 H2–H9 尚未完成，不得冒充。  
证据清单与哈希：`docs/v320/h1-evidence-manifest.json`（由 `node scripts/v320-h1-manifest.mjs` 生成）。

## 1. 原缺口逐项关闭

| H1 要求 | 冻结契约/实现边界 | 证据/测试 | 状态 |
|---|---|---|---|
| Native 100 请求无 workflow run/注入 | `contract.md` N01/§2；默认 `enabled=true+native+default` | `v320-invariants.test.ts` Native 100（逐请求 before）；`docs/v320/h1-evidence/red.log`；H0-02 real RPC | **CLOSED（H1）**；H3/H5/H8 产品复验 |
| Managed 原生工具能力保持 | N02/§4；不用工具白名单替代权限 | `v320-invariants.test.ts` research Bash/unknown tool（red baseline 复现旧缺陷）；H0-02 guard 证据；`contract.md` | **CLOSED（red frozen）**；H3 实现修复 |
| external gate deny 保持 | N02/§4；外部 deny 不可被 Workflow 吞掉 | H0-04 真实 tmux TUI `Esc` deny + `Enter` allow + lease 阻断：`docs/v320/h0/h0-04-tui-summary.json`、`h0-04-lease-summary.json`；`v320-h1-contract.test.ts` 仅做 H0 证据快照校验（非当前代码行为回归） | **CLOSED（H0 real evidence + H1 快照校验）**；H3/H5 必须补真实/可注入 Gate 行为回归 |
| Code 不能早过门禁 | N03/N06；Code 不降 Git/manifest/red-green | `tests/e2e/simple.test.ts`（13 pass）、`tests/e2e/complex.test.ts`（5 pass）；日志 `docs/v320/h1-evidence/simple.log`、`complex.log`；`v320-h1-contract.test.ts` Plan/same-batch | **CLOSED（H1 baseline mapped）** |
| Document nonGit | N06/§5.4；Document 不强制 Git/TDD | `v320-invariants.test.ts` 非 Git baseline/project-file（red baseline）；H0-09 真实非 Git fatal；`contract.md` | **CLOSED（red frozen）**；H4 实现修复 |
| 同批次 evidence race | N03/§2.3；select/submit 同批 barrier | `v320-h1-contract.test.ts` select+submit+bash/write 双向必须阻断（10/10 pass）；`guard.test.ts` 11 pass；`guard.log` | **CLOSED（H1）+ 回归** |
| request identity | N01/§2；真实 host identity，模型不可伪造 | `routing.test.ts` 19 pass（T03/Q06/P1-04 duplicate leaf/new leaf/extension/steer）；H0-06 真实 input 无 requestId；`h1-receipt-signature.md` | **CLOSED（H1）+ real H0** |
| 旧回执/租约不能推进新 epoch | N07/§3/§4.1；旧 epoch 证据失效，lease 未对账不得推进 | `v320-h1-contract.test.ts` goal revision 清空旧 approvals/artifacts/review/check 且 inflight 拒绝；`v320-invariants.test.ts` 断言新 epoch/revision 并清空旧 approval（red：当前缺 epoch）；`goal.test.ts` 12 pass；`recovery.test.ts`/`lease.test.ts` 既有测试；H0-04 lease | **CLOSED（H1 contract + baseline + red）**；完整跨 epoch receipt 拒绝由 H6 A16 验证 |
| custom role/角色映射 | N04/N05/§5.2；角色由 pi-subagents 管理，reviewer/verifier 不能 main | `v320-h1-contract.test.ts` 自定义 role 接受、main reviewer/fanout verifier 拒绝；`agent-binding.test.ts` 3 pass（required/optional manifest/digest）；`contract.md` | **CLOSED（H1 schema freeze）**；H2 activation 角色校验 |
| writing 六分支 | §5.4 3×2 精确 stage/质量 | `v320-invariants.test.ts` 断言六分支精确 stage ID 集合（red）；V03/V11 fixtures；`contract.md` §5.4 | **CLOSED（contract/red/fixture）**；H2/H4 实现 |
| H1-1 契约文档 | N01–N10、A01–A28、模式/状态/Goal/epoch/能力权限质量/artifact/receipt/stage/预算/TUI | `docs/v320/contract.md`；`adr/0001-h1-contract-freeze.md` | **DONE** |
| H1-2 真实旧缺陷复现 | writing target/readonly/guard/nonGit/CHECK_MANIFEST | H0-02/H0-09 real evidence + `v320-invariants.test.ts` red（1 pass/8 fail，`red.log`） | **DONE** |
| H1-3 red 测试集合 | Native 100、Managed capability/external deny、Code gate、Doc nonGit、same-batch、request identity、old epoch、custom role、writing 6 branches | `v320-invariants.test.ts` + `v320-h1-contract.test.ts` + 既有基线日志（simple/complex/goal/guard/routing/agent-binding） | **DONE** |
| H1-4 schema/旧 journal/loader/角色/Plan/回执签名 | ui.icon/review.inputs 冻结与 red；旧 v1 journal 可读、结构不安全 active run 明确 blocked；loader 优先级/snapshot/trust/invalid；Plan read-only；实际 Pi RPC 字段/签名规则 | `test` `v320-h1-contract.test.ts`（legacy/loader/roles/Plan）；`v320-invariants.test.ts` ui.icon/review.inputs red；`registry.log`、`guard.log`；`h1-receipt-signature.md`；引擎 `legacyRunProblem` | **DONE（H1 contract/fixtures）**；H2 实现 schema 扩展 |
| H1-5 manifest/场景矩阵/性能阈值/fixtures/映射 | 证据 manifest、R01–R09、A01–A28、UI01–UI15、26 snapshots/style、tokens、performance freeze | `h1-evidence-manifest.json`；`h1-scenario-matrix.md`；`performance-budget-v320.json`；`v320-h1-fixtures.test.ts` 3/3、`v320-h1-manifest.test.ts` 3/3 | **DONE（fixture/视觉参考已冻结；独立视觉/最终复审见 H1-6）** |
| H1-6 独立规格审查/ADR/snapshot | 高优先级缺陷关闭后提交 ADR 与 snapshot | `adr/0001-h1-contract-freeze.md`；`h1-rereview.md`（三轮独立复审，最终 `H1 CONTRACT FROZEN — OK TO ENTER H2`）；`h1-review.md`（首轮 findings 与修复） | **DONE / FROZEN** |

## 2. 已运行验证命令（详见 manifest commands）

- `node --test tests/contracts/v320-h1-contract.test.ts`：10 pass / 0 fail
- `node --test tests/contracts/v320-h1-fixtures.test.ts`：3 pass / 0 fail
- `node --test tests/contracts/v320-h1-manifest.test.ts`：3 pass / 0 fail
- `node --test tests/contracts/v320-invariants.test.ts`：1 pass / 8 fail（**red baseline 预期**，不是通过证据；已补 exact branches/new epoch 断言）
- `node --test tests/e2e/{simple,complex,goal,guard,routing,registry}.test.ts`、`tests/contracts/agent-binding.test.ts`、`tests/unit/performance-budget.test.ts`：全 PASS（日志在 `docs/v320/h1-evidence/`）
- `npm run typecheck`：PASS

## 3. 明确未在 H1 实现/验收

- H2 schema/YAML/Registry 实现（ui.icon/review.inputs 目前 red）；
- H3 Host 去全局 guard、自然语言 target、G0 回执；
- H4 Document 非 Git 交付/parse5/交付回执；
- H5 Task/Review/真正证据绑定；
- H6 revision/recovery 产品实现；
- H7 TUI renderer/真实终端/交互；
- H8 全量回归/安装包/性能实测；
- H9 多模型质检；
- 真实截图/recording 与 UI09–UI15 独立视觉审核（按计划 H7/H8）。
