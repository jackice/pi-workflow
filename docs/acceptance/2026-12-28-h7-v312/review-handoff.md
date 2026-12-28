# H7 v3.1.2 Candidate T20 Independent Review Handoff

## Review Handoff

**Goal**
- 独立只读终审 pi-workflow v3.1.2 candidate 证据，判断 preflight、T14、H3/H6、T17、T18、T19、模型授权与验证器绑定是否真实可复跑，输出 READY/NOT_READY 与 P0/P1 findings。

**Scope**
- Source commit: `3ec084bdf05b962caf60b63bcdf1b555fee1ac08`
- Bundle SHA-256: `a9ed8f216edfaab94441bff732464f5e5138a78180951e9adad1979a222b1a06`
- Preflight: `docs/acceptance/2026-12-28-h7-v312/preflight.json` + `preflight/evidence/*` + `preflight/preflight-validator.json`
- T14-LONG: `probes/t14-long-task.json`（3ec084bd，300s/100 cycles，longTask ran=true actualMs=300037.204 cleanup=confirmed evaluation.ok=true）
- T14-UI: `probes/t14-ui-result.json`（3ec084bd，bundle a9ed8f，Ghostty widths 40/64/80/120/240 captured=true overflow=false crash=false）
- H3/H6/q19/packed fresh probes:
  - `probes/h3-host-probe.json`（bundle a9ed8f，requestIdentity 新语义 differentTextSameLeafRejected=true）
  - `probes/h6-packed-matrix.json`（workflowCommit 3ec084bd，bundle a9ed8f，subagents 83b876b5）
  - `probes/packed-simple/result.json`（bundle a9ed8f，subagents 83b876b5）
  - `probes/full-variants/result.json`（24/24 allPassed，3ec084bd/a9ed8f/83b876b5）
  - `probes/q19-skill-catalog-cycles.json`（3ec084bd/83b876b5，passed=true）
- T17: `probes/t17-validator.json`（40/40 PASS，3ec084bd）
- T18: `probes/t18-install-drill.json`（allPassed=true，11 roles，3ec084bd）
- T19: `probes/t19-real-model.json`（9/9 PASS，真实模型 opencode-go/deepseek-v4.1-flash，bundle a9ed8f，commit 3ec084bd，179 assistant messages）
- Model authorization: `model-authorization.md`（本轮 179，累计 418/539）
- 相关代码与测试：`src/workflow/*.ts`, `scripts/validate.mjs`, `scripts/t17-validator-probe.mjs`, `tests/e2e/*.ts`, `tests/integration/lifecycle.test.ts`
- Out of scope: npm publish、生产安装/切换。

**Plan Basis**
- `dotfiles/docs/pi-workflow/pi-workflow-v3.1.1-final-implementation-baseline.md` H7/T17-T20/Q20 要求、candidate validator 规则、真实模型授权约束、不得伪造证据。
- 此前 StabilityP0P1Review/StabilityReReview 修复复审结论：`overall_correctness: correct`，无新增 P0/P1；v3.1.2 代码修复已提交 `5f49d1f2`、`3ec084bd`。

**Known state**
- 代码修复：142/142 tests、typecheck、test:packed、benchmark、request identity probe 全部通过。
- 前一轮 T20 复审指出 T14-LONG/T14-UI、h3-host-probe、H6 packed/full-variants/q19 为旧候选复用；现已全部以 3ec084bd/bundle a9ed8f 重跑并重建 preflight（80 evidence / 45 required IDs，validator ok=true）。
- 前一轮 P2 的 freeze 文案已修正；生成/装配脚本将在本轮 READY 后随 candidate/review/Q20 证据一并提交。
- T19 首次 3.1.2 运行 9/9 PASS，未追加失败重试。
- Q20 与 candidate manifest 将在本次 T20 输出 READY 后按证据哈希组装并运行 candidate validator；此前未伪造 T20/Q20。

**Requested output**
- 只读；不修改文件。
- 输出 READY/NOT_READY；如有 findings 给出 P0/P1/P2、文件/证据与影响；记录已验证项。请用中文。
