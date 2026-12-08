# pi-workflow

Pi Engineering Workflow 实施仓库。唯一设计基线：`../dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.4.md`（SHA-256 见 `docs/acceptance/2026-12-07-h0/manifest.json`）。

当前阶段：**H2 工程工作流**（H2-01 完成；H2-02 完成；H2-03 Inline Coding 完成；H2-04 Review package/fresh reviewer/G0–G5 门禁评估与 Host handoff 接线完成，有界修复循环与审批 store/UI 协议已完成；Host approve 接线完成；H2-05 packed E2E 通过；H3 完成（两 Task 前置 Red 重建、delivery retain）；H4-01 完成；H4-02 完成；H4 完成；H5-01 完成；H5-02 workflow journal/lock + runtime claim/control/operation 离线恢复完成）。

## 目录

```text
probes/h0-host-probe.mjs        # 真实 Pi 扩展探针（事件/闸门/命令/Gate 入口）
scripts/h0-collect-env.mjs      # H0-01 环境 manifest
scripts/h0-host-probe.mjs       # H0-03/04 场景矩阵（13 场景）
scripts/h0-sdk-probe.mjs        # H0-04 SDK 双 Session + worktree + 独立 reviewer
scripts/h0-check-probe.mjs      # H0-05 五语言真实 Red/Green + 进程组
scripts/h0-regression-probe.mjs # H0-05 RegressionBinding / 弱化断言 / 重建 Red
scripts/h0-ui-inventory.mjs     # H0-05 pi-ui 导出与解析清单
scripts/h0-expected-evidence.mjs# H0-06 验收分母冻结
scripts/h1-acceptance.mjs      # H1-05 packed 候选/基线场景与性能
probes/h1-*.mjs                # H1 packed 验收父探针/子 provider
docs/acceptance/2026-12-07-h0/  # H0 manifest、迁移清单、契约矩阵、原始证据
docs/acceptance/2026-12-08-h1/  # H1 packed 验收结果与矩阵
docs/acceptance/2026-12-08-h2/  # H2-01 契约矩阵与 transition-matrix
src/{core,playbooks,storage}/    # H2 Core、Playbook、Journal/Store/Lock
tests/{unit,contracts}/          # H2-01 单元与架构契约测试
tests/fixtures/checks/          # Node/Bun/Python/Rust/Java 检查 fixture
```

## 复现

```bash
node scripts/h0-collect-env.mjs
node scripts/h0-host-probe.mjs
node scripts/h0-sdk-probe.mjs
node scripts/h0-check-probe.mjs
node scripts/h0-regression-probe.mjs
node scripts/h0-ui-inventory.mjs
node scripts/h0-expected-evidence.mjs
node scripts/h1-acceptance.mjs
node --test tests/unit/*.test.ts tests/contracts/*.test.ts
```

探针使用临时 agentDir 与 `fauxProvider`，不调用真实模型、不写用户生产配置。

## H0 当前结论

| 项 | 状态 |
|---|---|
| H0-01 环境/安装/配置/仓库 | 完成 |
| H0-02 subagents 逐调用点审计 | 完成，风险清单见迁移清单 §6 |
| H0-03 宿主公开接缝 | 13/13 探针通过；Gate 审批在途/无 guard 分支仅冻结补丁计划（H2-02 实测） |
| H0-04 端到端可行性 | 通过（原生写→真实检查→fresh reviewer→worktree） |
| H0-05 UI/检查/回归 fixture | 4 语言通过；Go 未安装（NOT_RUN）、Maven 报告契约延后 H2-03 |
| H0-06 冻结与审查 | `expected-evidence.json` 已生成；独立审查原 P1 已修，复核见 `review/h0-arch-review.md` |
| H1-01～H1-04 | 协议/路径、operation receipt、exact controls、generic schema/只读作用域/输入暂存，单元+集成 376/376 |
| H1-05 packed 验收 | 候选 `abf8777` vs 基线 `d992029`：Task/Facade 通过，p95 692 vs 711 ms；见 `docs/acceptance/2026-12-08-h1/` |
| H2-01 Core | reducer/transition matrix、Playbook registry、journal/checkpoint、controller lock、doctor；17/17 测试 |

复核通过后才进入 H1 生产重构。
