# H7 v3.1.2 Production T20/Production Independent Review Handoff

## Review Handoff

**Goal**
- 独立只读复审 pi-workflow v3.1.2 production 阶段证据，判断 production 安装、smoke、rollback 演练、quiescence、backup 与 production validator 绑定是否真实可复跑，输出 READY/NOT_READY 与 P0/P1/P2 findings。

**Scope**
- Candidate/prereq:
  - `docs/acceptance/2026-12-28-h7-v312/candidate.json`
  - `docs/acceptance/2026-12-28-h7-v312/candidate-freeze.json`
  - `docs/acceptance/2026-12-28-h7-v312/preflight.json`
  - `docs/acceptance/2026-12-28-h7-v312/review/t20-independent-review.json`
- Production evidence:
  - `docs/acceptance/2026-12-28-h7-v312/production.json`
  - `docs/acceptance/2026-12-28-h7-v312/probes/production-validator.json`
  - `docs/acceptance/2026-12-28-h7-v312/probes/production-switch-v312.json`
  - `docs/acceptance/2026-12-28-h7-v312/probes/backup-v312.json`
  - `docs/acceptance/2026-12-28-h7-v312/probes/quiescence-v312-before.json`
  - `docs/acceptance/2026-12-28-h7-v312/probes/quiescence-v312-after.json`
  - `docs/acceptance/2026-12-28-h7-v312/probes/rollback-v312.json`
  - `docs/acceptance/2026-12-28-h7-v312/probes/production/production-smoke.json`
  - `docs/acceptance/2026-12-28-h7-v312/probes/production/task-real-events.jsonl`
  - `docs/acceptance/2026-12-28-h7-v312/probes/production/workflow-real-events.jsonl`
- Scripts:
  - `scripts/r7-v312-production-switch.mjs`
  - `scripts/r7-v312-production-smoke.mjs`
  - `scripts/r7-v312-production-finalize.mjs`
- Production target (actual):
  - `/Users/jackice/.pi/agent` -> `/Users/jackice/dev/src/github.com/jackice/dotfiles/pi/.pi/agent`
  - 安装包：`docs/acceptance/2026-12-28-h7-v312/preflight/pack/jackice-pi-workflow-3.1.2.tgz` (sha256 `49a0eecd2ef47ebcd3b2ccdce1af90ee51e94d1727e03266ca9c1a93969ae1bc`)
  - Installed path: `/Users/jackice/.pi/agent/npm/node_modules/@jackice/pi-workflow`
  - Settings diff: `dotfiles/pi/.pi/agent/settings.json` 的 `npm:@jackice/pi-workflow@3.1.1` -> `@3.1.2`（dotfiles 工作树还有用户已有无关改动）

**Plan Basis**
- `dotfiles/docs/pi-workflow/pi-workflow-v3.1.1-final-implementation-baseline.md` R7 生产切换/回滚要求及 production validator 规则。
- 用户授权：`user 2026-12-28: 按冻结的 3.1.2 tarball 执行生产安装、smoke 和回滚演练，生成 production 证据后再复审`
- 3.1.2 candidate T20 READY；source commit `3ec084bd`；bundle `a9ed8f21…`；candidate manifest hash 绑定在 production evidence。

**What was done**
- 备份：`/Users/jackice/.pi/agent/backups/r7-pre-v312-20261228-171716`，manifest sha256 `9ac93be51698f9ececefbaac1b4cb41d8bfb6c8e41b7d940d9a58adfb9cd957d`，3997 files；已逐文件校验。
- 安装：以冻结 tarball 解包覆盖 production `node_modules/@jackice/pi-workflow`；26 个安装文件与 tarball 一致；settings 包声明更新为 `npm:@jackice/pi-workflow@3.1.2`。
- Smoke：`r7-v312-production-smoke.mjs` 在 production agentDir 实际运行真实模型 `zkdn-ds-proxy/deepseek-v4.1-flash`：
  - Task smoke：`started=1, ended=1, error=false, matched=true, activeOwners=0, activeWorkspaces=0`
  - Workflow smoke：新 run `c21cb1b7-fe61-4ef2-99ab-83412a2f2bac`，completed，artifact `report`，invalid inspect rejected，`allPassed=true`
- Rollback：`rollback-v312.json` 绑定 production backup 完整校验与 T18 隔离安装+回滚演练（allPassed=true，rollback 4 项 true）。
- Production validator：`node scripts/validate.mjs --phase production --manifest docs/acceptance/2026-12-28-h7-v312/production.json` -> `ok=true`，95 evidence checked，50 required IDs，blockers=[]。

**Known caveats / review focus**
1. `quiescence-v312-before.json` 记录安装开始时存在 2 个 live `pi` 进程（`74903 pi`、`37885 pi`）和 1 个 `running` writing run（`15803572-85f0-4593-bb32-3b1b0b071190`）；安装后为安全静止已终止两个旧 Pi 进程，`quiescence-v312-after.json` 中 `livePiProcesses=[]`。
2. 该 writing run 为只读（`strategy=readonly`），无 active owner/workspace/gate lease；为避免破坏用户内容，已保留原状态未自动取消/归档，因此 `production.quiescence.activeWorkflowRuns=1`。请判断这是否为 production READY 的阻断项。
3. 安装采用冻结 tarball 直接替换 package 目录；生产 `npm/package.json`/`package-lock.json` 仍保留 3.1.1 的 registry 状态（未跑 npm registry 安装，因 3.1.2 尚未发布）。当前实际加载由 settings exact 3.1.2 与 node_modules 中 3.1.2 bundle 保证。
4. 回滚演练沿用 v3.1.1 的 production evidence 模式：T18 隔离 tarball 安装+回滚 + production backup 完整性验证，未在真实 production 上执行回滚后再重装。
5. `production.json` 及 production 证据当前未提交。

**Requested output**
- 只读；不修改文件；不运行付费模型。
- 输出 `READY` 或 `NOT_READY`，按 P0/P1/P2 列出 findings（附文件:行号/证据与影响），并记录已验证项。请用中文。
