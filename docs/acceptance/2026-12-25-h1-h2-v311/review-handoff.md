## Review Handoff

**最终结论：H1 Exit YES / H2 Exit YES（第三轮独立复审 0 P0 / 0 P1；详见 final-review.md）**

**目标**
- 对 pi-workflow v3.1.1 **H1 原生能力**与 **H2 子代理能力**收口做只读独立审查，确认 Q01–Q05 设计合同、安全边界与证据是否满足 H1/H2 Exit；给出明确 H1/H2 Exit 结论。

**范围**
- H1 repo: `/Users/jackice/dev/src/github.com/jackice/pi-workflow`
  - commits: `5698da4`（Surf 外部研究工具权限）、`28dac7d`（当前 HEAD，含 H3 bundle）
  - `src/workflow/host.ts` guard / Surf 研究工具白名单
  - `docs/acceptance/2026-12-25-h1-h2-v311/probes/h1-native-skill.{mjs,json}`
  - `docs/acceptance/2026-12-25-h1-h2-v311/probes/h1-research.{mjs,json}`
- H2 repo: `/Users/jackice/dev/src/github.com/jackice/pi-subagents`
  - commit: `f73726b`（inheritSkills 默认 true、optional 缺失诊断、optional manifest 不解析完整资源）
  - `src/definitions/agents.ts`
  - `tests/unit/agent-definitions.test.ts`
  - `docs/acceptance/2026-12-25-h2-v311/probes/h2-packed-skills.{mjs,json}`
- Out of scope:
  - 生产 `~/.pi/agent` 安装/发布切换
  - H4/H5/H6/H7 全量验收与付费真实模型
  - H3 Native/Auto/G0（已由 H3 报告/审查收口）

**计划依据**
- `dotfiles/docs/pi-workflow/pi-workflow-v3.1.1-final-implementation-baseline.md`（§3.1 能力发现与执行授权、§4 父级权限传递、§15.4 H1/H2、Q01–Q05）
- `pi-workflow/docs/acceptance/2026-12-25-h0-v311/H0-report.md`
- `pi-workflow/docs/acceptance/2026-12-25-h3-v311/H3-report.md`
- 用户历史决定：H0-02 选择选项 2 **使用外部 Surf 研究服务**，不开放无隔离任意 bash/last30days 脚本。

**实现摘要**
- H1：
  - Native Pi `loadSkills/formatSkillsForPrompt` 发现新 Skill；`writing.yaml` 不改动（SHA-256 一致）。
  - Surf 外部研究工具（`surf_read`/`surf_oracle_*`）在受控研究路径允许；本地 `file`/`github`/任意浏览器动作/Plan 下 bash/write/edit/task/debug/unknown 阻断。
  - 恶意 Skill 仅被 catalog 发现，不执行其脚本；Plan 下项目零副作用。
  - last30days 本地脚本仍 blocked；按用户批准的选项 2 用外部 Surf 真实读取作为替代证据。
- H2：
  - `inheritSkills` 缺省 true，显式 false 保留。
  - 多 required（alpha,beta）正文与资源注入；optional 描述注入、不注入正文、不解析大资源；缺失 optional 仅 `skillDiagnostics` 不阻断。
  - manifest 只暴露 ID/source/digest/optional；digest 变更和 expectedAgentDigest 漂移拒绝。
  - packed SDK child（faux provider）实际 payload 与 tool records 验证；read delegation 过滤 edit/write schema；Plan guard 阻断 task/bash/write。
- 刻意不做：不新增第二套 Skill Registry；不开放无隔离 bash；不测算真实付费模型；不暴露 optional 诊断到 facade binding（记录为 residual）。

**首轮审查处置**
- `resolution.md`：P1/P2 修复、证据与 residual（pi-workflow `fa029ed` / pi-subagents `7c0440f`）

**验证证据**
- H1 probe: `node docs/acceptance/2026-12-25-h1-h2-v311/probes/h1-native-skill.mjs docs/acceptance/2026-12-25-h1-h2-v311/probes/h1-native-skill.json`
  - Result: PASS
- H1 research probe: `node docs/acceptance/2026-12-25-h1-h2-v311/probes/h1-research.mjs docs/acceptance/2026-12-25-h1-h2-v311/probes/h1-research.json`
  - Result: SCRIPT_BLOCKED_GUARDED_RESEARCH_TOOL_VERIFIED
- H2 packed probe（pi-subagents cwd）: `node docs/acceptance/2026-12-25-h2-v311/probes/h2-packed-skills.mjs docs/acceptance/2026-12-25-h2-v311/probes/h2-packed-skills.json`
  - Result: PASS
- pi-subagents: `npm run typecheck` PASS；`npm test` 601/601 PASS
- pi-workflow: `npm run typecheck` PASS；`npm test` 101/101 PASS（本轮新鲜运行）
- pi-workflow bundle SHA-256: `5ea1110721d73cddfb9b5ddaa0b061f555584253041b0d1627e6b8f317e5b1d7`
- Remaining risks / 请重点审查：
  - H1 Q02 本地 last30days 脚本 blocked + 外部 Surf 替代是否符合已批准的选项 2 及设计 §3.1；是否阻塞 H1 Exit。
  - H1 malicious skill 是否真的覆盖“权限诊断/拒绝/无项目副作用/越权网络”所有要求。
  - H2 resolver 默认继承、optional 缺失诊断、resource 上限、digest 稳定性与 manifest 安全路径。
  - H2 packed child payload 是否足以证明主/子 payload、工具记录、父级只读约束传递；standalone 601 是否充分。
  - H2 optional 诊断未进入 AgentBinding/facade 是否阻塞 Q04。
  - H1/H2 报告是否过度声明（faux vs 真实模型、bundle vs 生产安装）。
