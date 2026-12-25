# Pi Workflow v3.1.1 — H0 重新收口报告

状态：**H0 重新收口 PASS（基于当前 H1/H2/H3 实现与复跑证据）；仍记录 v3.1.1 H0 基线的历史 NOT_READY 报告。**

## 基线

- 设计：`dotfiles/docs/pi-workflow/pi-workflow-v3.1.1-final-implementation-baseline.md`
- H0 初版：`pi-workflow/docs/acceptance/2026-12-25-h0-v311/H0-report.md`
- 当前 pi-workflow HEAD：H4 实现待提交（基于 `8321ecb`）
- 当前 pi-subagents HEAD：`a82b043`
- 当前 bundle：`docs/acceptance/2026-12-25-h0-reclosure/bundle-sha256.txt`

## H0-01 原生 Skill 能力（PASS）

证据：`probes/h0-01-skills-reclosure.json` + `pi-subagents/docs/acceptance/2026-12-25-h2-v311/probes/h2-packed-skills.json`

- 隔离 agentDir/project：Pi `loadSkills` + `formatSkillsForPrompt` 可见 fixture、last30days、optional、project Skill；fixture 资源可读；last30days Skill 31,689 bytes。
- 当前 `pi-subagents` resolver：
  - `inheritSkills` 默认 `true`（显式 `false` 保留）；
  - fixture required manifest/资源可加载；
  - optional 缺失仅诊断、不阻断；
  - required 缺失明确拒绝；
  - digest 随资源变化；
  - last30days 作为 required 因 32 KiB 资源上限按设计明确阻断（不截断），可通过 inherited catalog / 较小可信 role 使用；H2 packed probe 验证 optional/inherited 路径。
- 历史 H0-01 中“inheritSkills 默认 false / optional 缺失抛错 / 大资源语义”缺口已由 H1/H2 修复并由 H2 单测/probe 覆盖。

## H0-02 研究脚本隔离（外部服务路线 PASS）

证据：`pi-workflow/docs/acceptance/2026-12-25-h1-h2-v311/probes/h1-research.json`、`h1-native-skill.json`

- 无 OS 隔离的 last30days 本地脚本明确保持 **BLOCKED/FAIL**，不开放任意 bash。
- 用户批准的选项 2 外部研究服务路线：Plan guard 下受控 `research_read` 真实读取 `https://pi.dev/roam`，URL/title/content hash 可追溯，项目零副作用；loopback/private 与额外参数被拒绝。
- `surf_oracle_ask` 字段白名单（prompt/model/effort/follow），阻断 bundlePath/file/github/未知字段。

## H0-03 Native/Auto/request identity（PASS）

证据：`probes/h3-host-probe.json`

- 默认 Native：before_agent_start 无注入、workflow 工具 defaultActive:false/defaultInactive 且不可见、write 不受限制。
- 请求身份：同 leaf 同文本重复事件拒绝；同文本新 leaf 接受；同 leaf 不同文本接受；显式 requestId 优先。
- Auto pending 路由、same-batch select+write 双向屏障、native 单请求回落、自动复杂度升级均验证。
- Registry snapshot 不可变与 7 managed 定义由 H3 测试覆盖。

## H0-04 G0 交互/模型逃逸/恢复（PASS）

证据：`probes/h3-host-probe.json` + `pi-flow/docs/acceptance/2026-12-25-h3-v311/H3-report.md`

- G0 无预授权：`ui.select`/`ui.confirm` 交互批准/拒绝，无 UI 不假批准；风险升级后按新风险审批；G0 保留窄 preauthorized allowedPaths。
- 模型不能 cancel/recover/resume/切模式/批准；真实用户命令保留。
- active run 模式切换确认/取消并安全对账；blocked reconcile/inflight/finalizing 启动恢复保持 guard。
- H3 三轮独立复审结论：0 P0 / 0 P1，H3 Exit YES。

## H0-05 packed 跨包链（PASS）

证据：
- `probes/h2-packed-main-child.json`（built pi-subagents bundle + 真实 Pi 主/子会话）
- `pi-workflow/docs/acceptance/2026-12-25-h3-v311/probes/h3-host-probe.json`（built pi-workflow bundle）
- `pi-workflow` e2e：真实 Git + 真实 Red/Green + fake reviewer + finalization；H2 main/child 验证父级权限传递、工具过滤与 payload。
- 历史 `probes/h0-05-packed-r3-gate.json` 证明 loading approval-gate + `PI_APPROVAL_ACTIVITY=1` 时 packed simple red/green/reviewer 链可达；本轮 H1/H2/H3 改动未引入兼容协议或第二 runtime。

## H0 Exit 结论

**H0 PASS（重新收口）**：五项可行性与当前实现逐项有新鲜证据，独立 H1/H2/H3 reviewer 均给出 Exit YES 或 0 P0/P1；无未决实现阻塞。

非阻塞残余：
- 真实付费模型与完整 N01–N10/H6 全流程仍待 H6/H7。
- last30days 本地脚本因无 OS 隔离永久 blocked，使用受控外部研究替代路径。
