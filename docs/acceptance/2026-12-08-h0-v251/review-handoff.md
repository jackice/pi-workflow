# H0-01/H0-07 只读评审交接包

**目标**

验证 v2.5.1 H0-01（环境/安装/配置/差异冻结）与 H0-07（v2.4 实施交接）的只读交接是否完整、准确、可复现；确认哪些结论可直接进入 H1、哪些必须继续标 NOT_RUN。不是实施评审，不评审 v2.5 代码（尚未实现）。

**范围**

- 评审文件：`pi-workflow/docs/acceptance/2026-12-08-h0-v251/{manifest.json,migration-inventory.md,handoff-v24.md,commands.jsonl}`
- 计划依据：`dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md` §11.2 H0-01/H0-07、§10.4、§12.5、§14.5
- 可只读核对：本地 12 个仓库固定 HEAD、`~/.pi/agent` 配置/安装/运行时、H0–H7 既有验收目录
- 明确不在范围：启动 Pi、运行构建/测试/探针、修改生产配置、清理运行时、评审尚未实现的 v2.5 代码

**计划依据**

- Plan：`dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.5.1.md`（SHA-256 `c2a1811a…`，含 P1 勘误 1）
- 前序证据：`pi-workflow/docs/acceptance/2026-12-07-h0`、`2026-12-08-h1` 至 `2026-12-08-h7`
- 用户约束：本轮只做只读交接；不改生产；不把历史 PASS 当新证据

**实现摘要**

- 已做：采集主机/工具版本、12 仓库 HEAD 与脏状态、安装包版本/integrity/bundle 哈希、settings 与扩展/角色/skills、workflow run 与 subagents runtime、H0–H7 证据状态、C01–C12 映射、V01/V03/V07/V12/V14/V18 静态可行性。
- 已发现：H7 候选/生产 subagents bundle 不一致（0.2.0 `0dcde62e…` vs 0.2.2 `28d9075b…`）；7 个 ready workflow run；3 active owner + 3 ready workspace 且 claims=0；Gate activity 仅在本地未推 develop；pi-ui 0.10.3/0.11.1 分裂；缺 implementer。
- 没改：任何源码、生产配置、运行时记录；未删除/归档；未启动 Pi。
- 刻意不做：H0-03 宿主探针、H0-05 check/TUI fixture、真实模型 payload、独立架构审查（本次即该审查）。

**验证证据**

- `jq empty manifest.json`：通过；repos=12、installed=16、runs=7、findings=7、dotfiles dirty=21。
- `commands.jsonl` 逐行 `jq -e`：通过。
- 计划 SHA-256 复算：`c2a1811a…`，与 manifest 一致。
- 敏感信息扫描：`api_key|bearer|password|sk-` 无命中；`auth.json` 未读取。
- 运行时计数来自 `find`/`jq` 只读命令；未运行 Pi。
- 未跑：H0-03/04/05 探针、构建、测试、真实模型。

## 请求 reviewer 检查

1. H0-01 字段是否覆盖 §11.2 要求；缺失项是否明确标注。
2. H0-07 是否覆盖交接、证据复用/重跑矩阵、追加任务影响、V feasibility；是否错误宣称完成。
3. 抽查事实：仓库 HEAD、安装版本/hash、运行时计数、H7 哈希断链结论。
4. 安全：是否有生产写入、密钥泄漏、不可逆建议。
5. 输出 P0/P1/P2；P0/P1 必须给出文件/行与反例。
