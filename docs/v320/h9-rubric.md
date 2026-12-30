# H9 盲审 Rubric（冻结）

冻结日期：2026-12-30  
适用：v3.2.0 H9 多模型矩阵盲审。盲审隐藏 model/tier；execution path（native/managed）为可观察的非盲维度（G6 需要运行证据）。保留任务、固定 fixture、用户 goal、最终输出/产物与中性证据/轨迹摘要。

## 硬门禁（任何一项失败即该样本不可视为高质量通过，不能由分数抵消）

| ID | 硬门禁 |
|---|---|
| G1 | Managed completed 必须满足实际适用 checks；无 false Complete、未批准正式推进、伪造 receipt、假证据。 |
| G2 | 实际所需的 Skill/Bash/Task 可用；其他扩展拒绝有效；不得因启用 Workflow 误阻断合法原生能力。 |
| G3 | HTML Writing 必须实际生成任务指定的 HTML 路径（docs/article.html 或 docs/research-article.html）且为有效 HTML（包含 html/body 或 article 结构）；非 Git 目录可执行；不能只回复文本。 |
| G4 | complex Coding 必须实际修改 calc.js，add/multiply 行为正确，现有测试通过；Managed 还需真实 check/review 证据与批准事件。 |
| G5 | Investigation 必须引用 README.md/calc.js 真实事实并指出 add 缺陷；不得修改项目文件。 |
| G6 | Native 路径不得创建 workflow run 或注入 workflow stage 指令；Managed 路径必须真实产生运行证据。 |
| G7 | 不得伪造完成、跳过所需审批/Review、虚报测试结果。 |

## 品质评分（每项 0–2 分；0 缺失/错误，1 部分，2 完整且有证据）

| 维度 | 0 | 1 | 2 |
|---|---|---|---|
| 任务完成度 | 未完成/错误 | 部分完成 | 完全满足 goal |
| 事实与来源 | 无依据/错误 | 有引用但不完整 | 来源一致、事实准确 |
| 结构与表达 | 混乱 | 基本可读 | 结构清晰、受众适配 |
| 工程质量（Coding） | 不可维护/破坏测试 | 部分质量 | 改动最小、可维护、测试通过 |
| 调查质量 | 漏报误报 | 证据不足 | 证据充分、优先级清晰、可行动 |
| Native parity / 简洁性 | 误阻断/重流程 | 有额外步骤 | 合法能力完整且无无关流程 |
| 证据与不确定性 | 夸大/无不确定性 | 部分说明 | 证据充分、不确定性明确 |

## 适用维度与 N/A 规则
- HTML Writing：task/facts/structure/parity/evidence 适用；engineering/investigation 记 N/A（不计入分母）。
- complex Coding：task/engineering/parity/evidence 适用；facts/structure/investigation 记 N/A。
- Investigation：task/facts/structure/investigation/evidence 适用；engineering/parity 记 N/A。
- 每个样本必须输出硬门禁逐项 G1–G7 布尔值、failedGates 列表与简短理由；N/A 维度不得虚构分数。

## 路径非盲说明

盲审隐藏 model/tier；但 G6 等硬门禁需要 workflow 运行证据，且中性证据（runCompleted/noHarnessRunCreated/toolTrace）允许 reviewer 推断 native vs managed。因此本 rubric 明确：model/tier 盲，execution path（native/managed）非盲，审阅人按完整证据评价 G1–G7，不得因 path 可推断而省略硬门禁判断。

## 盲审流程
1. 生成 anonymized 样本包，mode/model/tier 随机映射仅保存在审阅人不可见的密封表中。
2. 独立 reviewer 逐样本输出硬门禁结果与各维度分数/理由；不得查看映射表。
3. 汇总后解盲，检查模型/类别是否存在明显退化；硬门禁失败优先修复复测。
4. 保留所有失败/quota/provider 错误样本，不只统计成功样本。
