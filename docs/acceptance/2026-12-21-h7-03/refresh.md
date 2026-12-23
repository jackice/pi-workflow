# H7-03 旧候选证据绑定刷新记录（最终候选 28e8933530，2026-12-23）

## 候选身份

- 候选源码提交：`28e893353009fc8356463fcf3f34919341da4b74`
- workflow tarball SHA-256：`8b292491493984f2230ce11400f779f183e2456eed4c17744ba42ce1de342aac`
- workflow bundle SHA-256：`6e840f8558f722df9bb6195ea534738a4769296ad14367f78d5db1ac291fd3a4`
- subagents tarball：`32a5c07aaa7d0ef5ce8ccd5f1556274c305a0edd140571f31225d4b3d45c9ffe`（gitHead `47b535fc545cfc84a3eafc5d7c680190430fe9bf`）
- gate tarball：`a8b440a1e7a8af2d9958bd771381050c344a14f00076765c433a6dbfe9ca616d`（gitHead `bb4af819f42e4bc11cdc6d7687595b90a377e900`）
- session-todo tarball：`82b59e0e4005d4f4119328185f9d57b35d065cf052f912c0896d8ccf7685401d`
- candidate fixtures：`116` 项，覆盖全部 `probes/*.mjs` 与 `scripts/*.mjs` 及 expected-evidence.json；`sourceDirty=false`。

## 处理原则

- 旧候选证据原文件保留原路径、原 candidate 与 hash，不改写历史绑定；在最终候选上实际重跑后写入 `docs/acceptance/2026-12-21-h7-03/refreshed/<原相对路径>` 与 `docs/acceptance/2026-12-21-h7-02/<surface>`。
- 每个重跑结果带 `binding`（candidateHead / tarball / workflow+subagents bundle / gate / workflowLoaded / loaded bundle 路径与 SHA-256）。

## 本轮刷新项

| 原证据 | 刷新方式 | 结果 |
|---|---|---|
| H2 a34、v10-v12、v11-v13、v12-reverse、v20-ab | 重跑对应探针到 `refreshed/`；V11 autoInline 场景使用 `/workflow use bug-fix` + `/workflow start --risk simple` + 结构化 submit_scope，验证程序自动批准且未弱化 coding 写屏障 | 全部 `allPassed=true` |
| H4 fanout-dispatch | 重跑 `h4-02-fanout-probe.mjs` | 通过 |
| H5 h5-05 paired-bench、projection、UI、performance/current、long-300、crash 8 场景 | 重跑对应脚本；`current.json` 以 `baseline-675a641.json` 为基线；`long-300.json` 实测 300s | 全部通过；无回归 |
| H6 preflight、h6-02-packed、h6-04 rollback、h6-05 inspect、offline-close | 重跑对应探针；`offline-close` 在临时 agentDir 构造 7 active runs / 3 owners / 3 workspaces 后 `--apply` | 全部通过；未触碰生产目录 |
| H7-02 全部 surface | 在最终候选上重跑真实模型（deepseek-v4.1-flash / gpt-6-luna / gpt-6.1-sol）、routing 64/64 ×2、Dual-Pass/Host Dual、managed Writing/Investigation、long-check、packed/宿主/专项探针 | 全部通过并按最终候选绑定 |
| H7-01 preflight | 重跑 `h7-01-refresh.mjs` 并刷新 tests/tsc/performance/architecture 与 binding | `architecture/performance` 通过 |
| H7-01 candidate tests | workflow 271/271；subagents 589/589；workflow/subagents `tsc --noEmit` exit 0 | 通过 |

## 刷新后校验

- `node probes/h7-05-candidate-denominator.mjs`：重新生成全部分母与 `expected-evidence.json`。
- `node --experimental-strip-types src/validate-cli.ts --phase candidate ...`：110 PASS / 0 FAIL / 3 NOT_RUN（仅 H7-03、A32、V24 等待独立复审）。
- `node --experimental-strip-types src/validate-cli.ts --phase preflight ...`：PASS。
- 独立复审原始记录写入 `docs/acceptance/2026-12-21-h7-03/review/`（不修改既有历史报告语义）。

## 未在刷新范围

- 不修改生产安装/发布/切换；不 push。
- H7-04 production 证据保持 NOT_RUN。
