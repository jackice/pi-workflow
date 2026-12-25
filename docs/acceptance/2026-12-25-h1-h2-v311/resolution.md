# H1/H2 首轮独立审查处置

首轮 reviewer（H1H2Reviewer）：**H1 Exit NO / H2 Exit NO**；2 P1、6 P2。
- 修复提交：pi-workflow `fa029ed`；pi-subagents `7c0440f`；证据提交 `6390815` / `5a16cb6`。

## P1 处置

### 1. `surf_oracle_ask` 允许未知 `bundlePath`，可外泄本地文件
- 状态：已修复
- 修复：研究模式改为字段白名单 `prompt/model/effort/follow`；`bundlePath/file/github/未知字段` 统一拒绝并记录拒绝原因；要求 prompt 非空。
- 证据：`pi-workflow/src/workflow/host.ts`；`tests/e2e/guard.test.ts`；`probes/h1-native-skill.json` `denialReasons`。

### 2. Q02 外部研究证据绕过 guard，未走受控 Pi 工具路径
- 状态：已修复
- 修复：
  - 新增受控 `research_read` 工具，`defaultActive:false`，仅在 Plan/Auto/Pinned/活跃受管 run 下可见。
  - 严格校验公开 http(s) URL，拒绝 loopback/private；固定 argv、无 shell、独立临时 cwd 调已批准的外部 Surf wrapper；输出 URL/title/bytes/sha256/content。
  - `h1-research` 在 Plan guard 下通过已注册 `research_read` 真实执行 `https://pi.dev/roam`，记录工具结果、项目零副作用、guard 拒绝。
  - last30days 本地脚本标记 **BLOCKED/FAIL**，删除 `PASS_` 结论。

## P2 处置

- **Q03 恶意 Skill 负测增强**：记录 denial reasons；增加 `bundlePath` 与 loopback 拒绝；Plan 下项目零副作用。
- **Q01 执行证据**：保留 native catalog/resource 验证与 YAML 未改证据；报告不再把未建立 writing 模型会话的部分称为完整执行（记录 residual）。
- **H2 optional diagnostics 暴露**：`AgentBinding.skillDiagnostics` 可选字段 + strict protocol 校验 + facade listAgents 输出；probe 断言缺失 optional 诊断可见。
- **H2 packed 构建/主会话 payload**：新增 `h2-packed-main-child.mjs` 加载 built `bundle/index.js`，真实 Pi 主会话 + child SDK 会话，捕获 main provider payload、child payload 和 tool records。
- **H2 父级权限传递**：Task 工具把 child agent tools 与父级 active tools 求交，revalidateAgent digest 同步使用 constrained agent；主会话只有 `read,task` 时 child 的 edit/write 被剥离；新增单测。
- **H2 drift 真 digest**：先取真实 `binding.agentDigest`，资源变更后使用该旧 digest 委托，断言 CONFLICT。
- **H2 standalone 回归**：修复后完整 `pi-subagents` 测试再次运行并记录。

## 剩余 residual

- last30days 本地脚本无 OS 隔离，按用户选项 2 保持 BLOCKED；受控 `research_read` 已提供外部研究替代路径。
- 真实付费模型 / H0-05 / R7 完整矩阵仍属 H6/H7。
- Pinned mismatch / 风险下限文本启发式属于 H3 已记录 residual。
- Q01 的 writing 模型会话执行路径未单独建立，本轮以 native discovery/resource + writing YAML 不变验证；是否阻塞 H1 Exit 由复审判定。

## 第二轮复审处置
- H1 Exit YES（无 P1）；Q01/Q03 证据边界作为 residual 记录。
- H2 P1：Task resume/follow_up 绕过父级工具权限 — 已修复；resume/follow_up 与 run 共用 parentToolSet/constrainAgentTools 及 digest 复核；补 follow_up 单测，最终 pi-subagents 601/601 PASS。

## 第三轮最终复审
- H1H2ReviewerFinal：0 P0 / 0 P1；H1 Exit YES / H2 Exit YES。
- 50887cf 已关闭 H2 resume/follow_up 父级权限绕过；H1 fa029ed 已验证。
- 非阻塞 residual：Q01 writing 模型会话执行、Q03 stub host 负测、Q02 last30days 脚本 BLOCKED、H2 packed probe 部分布尔断言/context 计数、runtime.ts 尚未消费 skillDiagnostics。
