# H7-03 旧候选证据绑定刷新记录（2026-12-21）

## 候选身份

- 候选源码提交：`64d757fba408101fb391e7d41e79d92023d90e42`
- workflow tarball SHA-256：`5262563674f9db1138310f1479e629881d6b6ca1406ca974871cc798f04d9209`
- workflow bundle SHA-256：`f9fd84017b87c3eac70054a369aa5fc511c8a6dc27d3d304c1a9fd48577ee42e`
- subagents tarball：`e579fef2931b266e18ea33e68136bb8ee4b3893886b40c0d1e8f7afe43ada27c`
- gate tarball：`a8b440a1e7a8af2d9958bd771381050c344a14f00076765c433a6dbfe9ca616d`
- session-todo tarball：`82b59e0e4005d4f4119328185f9d57b35d065cf052f912c0896d8ccf7685401d`

刷新工作只修改探针、测试夹具与证据，不修改产品源码/bundle/tarball；当前工作区重新 `npm pack` 的 workflow/subagents tarball 与上述冻结候选字节一致。

## 处理原则

- 旧候选证据原文件保留原路径、原 candidate 与 hash，不修改旧记录绑定字段伪造新运行。
- 旧 H2/H4/H5/H6 证据在最终候选上实际重跑，写入 `docs/acceptance/2026-12-21-h7-03/refreshed/<原相对路径>`；H1/H3 受影响表面通过 H5 crash 场景（h1-parent-crash / managed-check）及 H2/H4/H5/H6 场景重跑覆盖，未单独重建旧 `2026-12-10-h1*`/`h3` 目录。每个重跑结果带 `binding`（candidateHead / tarball / workflow+subagents bundle / gate）。
- 旧 H7-02 证据在最终候选上补齐到 `docs/acceptance/2026-12-21-h7-02/<surface>`；此前已在最终候选完成的真实模型证据保持不变。

## 刷新项

| 原证据 | 刷新方式 | 结果 |
|---|---|---|
| `2026-12-10-h2/a34`、`v10-v12`、`v11-v13`、`v12-reverse`、`v20-ab` | 直接重跑对应 H2 探针到 `refreshed/` | 全部 `allPassed=true` |
| `2026-12-11-h4/fanout-dispatch` | 重跑 `h4-02-fanout-probe.mjs` | 通过；A36 |
| `2026-12-11-h5/h5-05` | 重跑 `h5-05-paired-bench.mjs` | 通过；V01–V13 |
| `2026-12-11-h5/performance/current.json`、`long-300.json` | 重跑 `scripts/h5-performance.mjs`（current 带旧基线比较；long-300 实际等待 300s） | 均 `pass=true`、无回归 |
| `2026-12-11-h5/projection` | 重跑 `h5-01-projection-probe.mjs` | 通过；A35 |
| `2026-12-11-h5/ui/result.json` | 重跑 `h5-01-ui-gallery.mjs` | 通过；A25/A26/UI01–15 |
| `2026-12-11-h5/crash/matrix.json` 及子场景 | 重跑 `h5-02-crash-matrix.mjs`：8 场景全部执行；A23 场景改用 `h9-convergence-packed-e2e.mjs` 标准路径（真实 review fail→repair→fresh review） | 8/8 场景通过；A01–A20/A23/A33 |
| `2026-12-11-h6/preflight.json`、`h6-02-packed.json`、`h6-04/result.json`、`h6-05-inspect.json`、`offline-close.json` | 重跑对应 H6 探针；`offline-close` 在临时 `agentDir` 上以 2026-12-11 旧备份构造活跃 7 run/3 owner/3 workspace 夹具后 `--apply`，不触碰生产目录 | 全部通过；A28/A29/A31/ARC/V23 |
| 旧 H7-02 `a23-pack`、`a23-scope`、`a24-matrix`、`a27-pi-slo`、`a30-candidate`、`complex-variant`、`hc-*` | 在最终候选上重跑对应探针到 `2026-12-21-h7-02/` | 全部通过 |

## 探针适配（不改产品契约）

- 旧探针读取候选路径统一支持 `H7_CANDIDATE_RESULT`，默认解析到 `docs/acceptance/2026-12-21-h7-convergence/candidate/result.json`；`h7-candidate-binding.mjs` 生成完整绑定。
- V10 新目标提示改为 `fix the calc bug`、V11/V13 使用 `fix the calc bug`，与当前确定性路由（需工程名词）一致；V11 autoInline 断言接受当前 `CODING_NATIVE_WRITE_BLOCKED` coding 写屏障。
- `h3-managed-check-driver` 的 lease release 返回 Gate 确认值，满足 C-10 的 releaseConfirmed fail-closed 契约。
- `h7-02-a24-matrix` 与 `h7-02-hc05-check-runner` 的 Red 夹具补充 JSON/JUnit 报告契约（C-05 删除无报告 Red 退路后旧夹具过期）。
- `h7-05-candidate-denominator.mjs` 切换到最终候选、刷新证据路径与 H7-02 新证据路径；旧候选证据目录保持原样。

## 刷新后校验

- `node --experimental-strip-types probes/h7-05-candidate-denominator.mjs`：重新生成全部分母与 `expected-evidence.json`。
- `node --experimental-strip-types src/validate-cli.ts --phase candidate ...`：
  - 刷新前 766 blockers；
  - 刷新后仅剩 `H7-03:NOT_RUN`、`A32:NOT_RUN`、`V24:NOT_RUN`（均等待独立复审），其余 110 项 PASS，0 FAIL。
- `npx tsc --noEmit`：EXIT 0。
- `node --test tests/unit/release-validate.test.ts`：12/12 PASS。

## 未在刷新范围

- 不修改生产安装、不发布、不切换生产。
- H7-03 独立四路复审结果与 P0/P1 关闭见 `docs/acceptance/2026-12-21-h7-03/review/`。
