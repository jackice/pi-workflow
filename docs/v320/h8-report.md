# Pi Workflow v3.2.0 — H8 全量回归、安装包与性能实施报告

日期：2026-12-29  
基线：H7 已接受（`H7 ACCEPTED — OK TO ENTER H8`，`docs/v320/h7-review.md`）。  
范围：H8 统一验收 runner、真实 packed tarball 隔离安装与 Pi RPC、全量回归、benchmark、manifest/validator；版本升至 `3.2.0`。

## 1. 交付物

- `scripts/v320-acceptance.mjs`：统一 runner，执行 typecheck、全量 `npm test`、build、`test:packed`、`benchmark`、H7 真实 tmux 探针、`v320-packed`，生成 `manifest.json`（A01–A26 PASS、A27/A28 PENDING、raw log/hash/command/commit/version/environment）。
- `scripts/v320-packed.mjs`：`npm pack` 生成 `jackice-pi-workflow-3.2.0.tgz`，隔离 `npm install --prefix` 安装，核对 39 个文件/7 YAML/bundle 与 tarball 哈希；真实 Pi 1.9.1 RPC 加载安装后的 bundle，执行 Native 请求（无 workflow run/无 projection）与 `/workflow inspect writing`、`/workflow use investigation`、模型调用 `workflow submit` 完成 Investigation run；记录 `packed.json`/`packed-events.jsonl`/`packed-rpc-notes.json`。
- `scripts/v320-verify.mjs`：校验 schema、candidate/commit/tarball hash、A01–A28 唯一与阶段必选、证据存在/哈希、JSON 证据 failure marker 拒绝、命令退出码/日志哈希；当前校验 PASS（`verification.json`）。
- `docs/v320/h8-evidence/`：`manifest.json`、`verification.json`、`packed.json`、`pack/` tarball、全部命令日志与 benchmark 输出。
- `package.json`/`package-lock.json` version 升至 `3.2.0`。

## 2. 验证结果

| 命令 | 结果 | 证据 |
|---|---|---|
| `npm run typecheck` | exit 0 | `h8-evidence/typecheck.log` |
| `npm test`（全量 source 套件） | 235 pass / 0 fail | `h8-evidence/tests.log` |
| `npm run build` | exit 0 | `h8-evidence/build.log` |
| `npm run test:packed` | exit 0 | `h8-evidence/test-packed.log` |
| `npm run benchmark` | exit 0，旧预算无回归 | `h8-evidence/benchmark.log`、`benchmark/` |
| `node scripts/v320-h7-ui-probe.mjs` | exit 0，真实 tmux 11 checks true | `h8-evidence/h7-ui-probe.log` |
| `node scripts/v320-packed.mjs` | exit 0，11/11 checks true | `packed.json`、`pack/jackice-pi-workflow-3.2.0.tgz` |
| `node scripts/v320-verify.mjs` | `ok:true`，`evidenceChecked:33` | `verification.json` |

Packed 关键结果：安装版本 `3.2.0`；tarball SHA-256 `98629e2555a185ca524733c9f6f1b4064dee9d93197787cc1354941bc6e81c33`；bundle 与 tarball 内哈希一致；7 个 canonical workflows；Native 零 run/projection；Investigation 真实 Pi RPC run `completed`，projection 事件 2 次，无 usage/Error。

## 3. 已知限制与 H9 承接

- 本机为 macOS arm64；Linux CI 未在本轮 runner 执行，manifest `environment.linuxTested=false`。
- H8 packed 实装主路径覆盖 Native + Investigation 完成提交；Writing/Feature/Bug/Review 等真实模型多轮实装剧本与多模型质量矩阵属于 H9，需用户授权模型调用。
- Ghostty/Catppuccin/JetBrainsMono Nerd/CJK 实机截图、UI11 多扩展共装与 H<12 真实 overlay 留 H9/生产环境复核。
- 1Hz timer 设备级 RSS/handles、HUD 20Hz 实机压力未做专门设备测量；保留既有 benchmark 与 H7 UI14 单元覆盖。
- `v320-real-model.mjs`、`v320-freeze.mjs`、`v320-production-smoke.mjs` 尚未实现，留 H9。
- 当前工作树未提交；候选 commit 冻结/发布授权留 H9。
