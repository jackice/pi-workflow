# H9 模型授权与缺口清单

日期：2026-12-30  
状态：仅汇总，尚未开始 H9 付费模型调用、push、发布或生产切换。

## 1. 需要用户授权的模型矩阵

按 v3.2.0 实施计划 §12.1：至少三档模型（较弱/常用/强）× 3 类任务（HTML Writing、complex Coding、Investigation/Review）× Native/Managed 两种路径。

### 1.1 建议模型档位

当前环境配置的可用 provider（来自 `~/.pi/agent/models.json` / `models-store.json`，不读取密钥）：

| 档位 | 建议模型 | 当前状态 | 备注 |
|---|---|---|---|
| 较弱 | `zkdn-ds-proxy/deepseek-v4.1-flash` | 3.1.2 已使用，本地代理可用 | 与生产常用配置一致 |
| 常用 | `openai-codex/gpt-6-luna` | 当前生产默认模型（`defaultProvider/defaultModel`） | 也可改 `gpt-6.1-sol` |
| 强 | `openai-codex/gpt-6.3-astra`（候选：`gpt-6.2-astra` / `gpt-6.1-terra`） | models-store 已列出，尚未授权 H9 使用 | 需确认账号/额度可用 |

可选替代：`opencode-go/*`（auth 已配置，含 `glm-5.3`、`deepseek-v4-pro`、`gpt-6-luna` 等）或 `gpt5-proxy/*`；如你指定其他三档模型，以你的名单为准。

### 1.2 需要授权的额度与边界

- [ ] 确认三档模型准确 ID（上表或你的替代）。
- [ ] 运行规模：最低 18 run（每格 1 次）或推荐 54 run（每格 3 次）。
- [ ] 总模型调用/assistant message 上限，建议先按最低矩阵 **不超过 500 条 assistant message**，失败每场景最多重试 1 次；达到上限停止并报告，不自动扩量。
- [ ] 真实 provider 网络/代理访问权限（`openai-codex` 需外网；`zkdn-ds-proxy` 走本地内网）。
- [ ] `last30days` 真实安装与至少一轮实际研究：允许脚本运行、临时文件写入、外网检索；若需要 X/YouTube/Reddit 登录 cookie 或额外凭据，需用户提供或授权降级来源路径。
- [ ] Surf 外部研究服务调用是否纳入本轮（H0 已发现 wrapper 存在，但未做真实服务验收）。
- [ ] 盲审 reviewer：使用独立 reviewer 模型/agent 评分（约 54 份评分调用），还是由用户人工评分/只做独立终审。若使用付费 reviewer，需一并授权额度。
- [ ] 是否授权后续候选 push/发布/生产切换；H9 当前仅做候选冻结，push/publish/production 仍需单独授权。

## 2. 当前缺口清单（按 H9 门禁）

### 2.1 脚本与规范产物缺失

- [ ] `scripts/v320-real-model.mjs`（真实模型矩阵 runner）
- [ ] `scripts/v320-freeze.mjs`（候选 commit/tarball/bundle/evidence 冻结）
- [ ] `scripts/v320-production-smoke.mjs`（生产安装后 smoke）
- [ ] `docs/v320/model-matrix.json`（模型×任务×路径、随机顺序、固定 fixture/goal/权限/评分规则）
- [ ] 冻结 rubric（品质项 0–2 分、最低质量条、硬门禁不可被分数抵消、失败/quota 全量记录）
- [ ] `docs/v320/evidence-schema.json`（当前 verify 仅内嵌 schema 校验）
- [ ] 独立盲审材料包（去 mode 标识、样本/轨迹/产物/评分表）

### 2.2 证据与验证器缺口

- [ ] H8 manifest 中 `A03`、`A13` 目前 `PASS` 仅绑定 `tests.log`（source 单元测试），不是 `last30days` 真实研究/真实 Writing HTML；`v320-verify.mjs` 当前未强制真实证据类型，H9 candidate/H9 phase 必须拒绝 source-only PASS。
- [ ] `A27` PENDING（无真实模型矩阵、盲审结论）；`A28` PENDING（无 H9 独立复审、候选冻结、授权生产）。
- [ ] A28 需拆为 candidate / 用户授权 / production 三子项，未授权不得填生产 PASS。
- [ ] H8 manifest `candidate.worktreeDirty: true`，当前 commit `37fe10b` 不包含工作树中的 H3–H8 改动，尚无干净候选 tarball。
- [ ] H8 packed 实装仅覆盖 Native + Investigation；Writing/Feature/Bug/Review、真实工具/审批、compaction/fork/kill 重启、外部拒绝未在 packed/H9 主机路径完成。
- [ ] A03 真实 `last30days` 执行证据、A13 真实 `use writing` 自然 HTML 交付证据、A14/A18 真实路径证据、A24 真实 compaction/fork/restart 证据、UI11 多扩展共装证据、Ghostty/Catppuccin/Nerd/CJK 实机截图、H<12 真实 overlay、1Hz RSS/handles 测量。
- [ ] Linux CI 未运行；H8 manifest `environment.linuxTested: false`。

### 2.3 CI、文档与发布缺口

- [ ] `.github/workflows/ci.yml` 仍引用旧 `scripts/validate.mjs` 和 3.1.2 `docs/acceptance/2026-12-28-h7-v312/*.json`；需切到 v3.2.0 acceptance/verify 并在 Linux+macOS 全绿。
- [ ] `README.md` 仍写当前版本 3.1.2 / 3.1.2 生产状态；无 v3.2.0 README/CHANGELOG/安装说明。
- [ ] 当前工作树 70 个未提交/未跟踪路径，版本已改 3.2.0 但未提交；`docs/v320/h8-evidence` 为 dirty build 证据，候选冻结前需干净 commit 并重跑受影响验收。
- [ ] 尚未完成 H9 独立 spec/code/UI 复审与 adversarial review（N01–N10、A01–A28 逐项、源码+packed+TUI+文档+运行证据）。
- [ ] 生产仍是 3.1.2；需授权后备份、隔离安装候选、切换、production smoke、失败回滚并保留新 journal/不擅删产物。

## 3. 建议下一步

1. 用户确认三档模型、调用上限、last30days/Surf 网络与凭据边界、盲审方式。
2. 实施 `v320-real-model.mjs` + 冻结 rubric/model-matrix + 真实证据校验强化。
3. 先跑最低 18 run（或经授权 54 run），保存全部失败/quota/重试轨迹。
4. 独立盲审与 H9 终审；修 P0/P1 后复跑受影响样本。
5. 干净提交并冻结 3.2.0 候选；另获授权后再 push/发布/生产切换与 smoke。
