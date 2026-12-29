# Pi Workflow v3.2.0 — H3 实施报告

日期：2026-12-29  
范围：H3-1 原生能力与 Managed 门禁边界、H3-2 target.ts、H3-3 Host 激活/路由/Goal 冻结、H3-4 G0 授权与回执；Gate A01–A06/A09/A13 中 H3 负责的激活与能力部分。  
基线：H2 提交 `4471d81c`；H3 工作树变更待复审/提交。

## 1. 交付摘要

### H3-1 Native 与 Managed 能力边界

- `src/workflow/capabilities.ts`
  - 状态仅表达 `available | missing | external-denied | formal-action-unauthorized`，不形成第二张全工具 allowlist。
  - 明确 Plan 例外（显式 Plan 只读工具集）、Auto 待选择正式动作拒绝、激活失败/pinned mismatch/blocked/reconcile 状态拒绝、外部 policy deny 保持。
- `src/workflow/host.ts`
  - 移除原 blanket guard：Managed 活动阶段（如 Writing Research / Feature Discover）不再按工具名全局阻断 Bash、未知扩展工具、Task、Skill 工具。
  - 保留同批次 select/submit barrier、Plan 模式限制、inline 写入路径前置 scope 检查、外部 Gate/宿主审批回归归属；Workflow 不批准也不吞掉外部 deny。
  - Auto 低置信度只读/普通请求直接保留 Native，无 workflow prompt、无 run、无工具 guard；高风险/写意图/不确定请求仍进入 Auto routing。
  - 配置 blocked、pinned mismatch、失败显式 use、reconcile blocked run 保持正式动作门禁；结束/取消或 Native 恢复后还原原生能力。

### H3-2 target.ts

- 新增 `src/workflow/target.ts`：
  - 优先级：显式 target > 清晰自然语言意图 > 合法默认。
  - 覆盖中英文保存/写入/生成/输出、路径扩展名、否定语境（`别保存 HTML`）、仅解释 HTML、多文件路径、URL 内路径排除、无路径/歧义文件需求、越界路径仍归 project-file 不静默 response。
  - 明确文件目标缺路径或歧义返回 `requiresClarification` / `ambiguous`；Host 在 G0 前返回 `TARGET_CLARIFICATION_REQUIRED` 且不创建 run。
  - 合法 target 由 workflow definition 的 `targets` 决定，不硬编码 writing ID；未声明显式 target 返回 `TARGET_NOT_DECLARED`。
  - 修复 URL 中 `.html` 被误提取为本地路径的问题。

### H3-3 Host 激活、Goal 冻结与路由

- `src/workflow/engine.ts`
  - `ManagedRun` / `RUN_CREATED` 持久化 `goalSnapshot` 与 `g0Receipt`。
  - `GoalSnapshot` 绑定 `goal/intent/delivery/target/requestedPaths/source/reason/risk/scope/revision/definitionDigest/planDigest`。
- `src/workflow/host.ts`
  - activation 前解析 target 并冻结 GoalSnapshot；G0 回执绑定 workflow/definitionDigest/planDigest/risk/target/requestedPaths/allowedPaths/root/decision/source/approvedAt。
  - settings preauthorized scope 必须同时满足 risk 上限与 requestedPaths 覆盖；越界路径不会因 preauth 降级为 response。
  - request identity 去重沿用真实 host identity；重复事件不重复 G0、不重复创建 run；active managed follow-up 不新建 run。
  - `/workflow use|pin|unpin|auto|plan|target|off|on` 等既有命令与 alias 保持不变；use 不再隐式默认 `response`。
  - document project-file 不再因代码 Red-Green `CHECK_MANIFEST_REQUIRED` 被强制阻断（真实文档交付/verifier 仍属 H4）。

### H3-4 G0 授权与防伪

- G0 真实用户提示包含 goal、allowedPaths、risk、target、targetSource/reason、requestedPaths、definitionDigest、planDigest、root。
- 设置 preauthorization 生成 `source=settings-preauthorized` 回执；真实交互选择批准生成 `source=interactive-user` 回执。
- 交互拒绝/取消/超时（`PI_WORKFLOW_G0_TIMEOUT_MS`，默认 300000ms）不创建 run；模型通过工具参数传入 `approved=true` 直接拒绝（`approved is user-only; model cannot authorize G0`）。
- 外部 gate 批准不替代 G0；G0 不依赖/不伪造外部审批。

## 2. H3 验收映射

| 验收项 | 结果 | 证据 |
|---|---|---|
| N02/A02 Managed 原生能力保留 | PASS（H3 范围） | `v320-h3.test.ts` capabilities + `v320-invariants` N02 转绿；真实 Pi `use-writing-project-file` Bash `V320_H3_BASH_OK` 与 `probe_unknown_tool` 均执行；H0-04 外部 gate deny/lease 真实证据 |
| N01/A01 Native 100 请求 | PASS | `v320-invariants` N01；真实 Pi 无扩展 100 请求 20528ms vs 安装三扩展 20940ms，均 0 run、0 workflow 注入、全部成功 |
| A05 Plan 与真实权限语义 | PASS（H3 范围） | `v320-h3.test.ts` Plan 状态分类；`guard.test.ts` Plan 工具/用户 bash 阻断；真实 Pi Plan 状态 `plan=plan` 且 0 run |
| A06 Auto/Native/Use/Pin/去重/自然语言目标 | PASS（H3 范围） | `v320-h3.test.ts` target/G0/重复身份/显式 target；`routing.test.ts`；真实 Pi use→project-file、active follow-up 单 run、pin investigation、Auto 低置信 Native / 路由后 select investigation |
| A09 G0/scope/审批 digest | PASS（H3 范围） | `v320-h3.test.ts` GoalSnapshot/G0Receipt/越界/拒绝/模型伪造；same-batch barrier 留在 `guard.test.ts`；提前实施观测归 H4 |
| A13 Writing 自然语言 HTML | PASS（激活/目标部分） | 真实 Pi `use writing` + 自然语言 HTML 保存 README.md 进入 `target=project-file` 且 G0 回执/planDigest 生成；真实文件交付与 HTML 校验归 H4 |

## 3. 验证证据

- `docs/v320/h3-evidence/h3.log`：`tests/unit/v320-h3.test.ts` **17 pass / 0 fail**
- `docs/v320/h3-evidence/contracts.log`：contracts（不含 red baseline）**39 pass / 0 fail**
- `docs/v320/h3-evidence/unit.log`：unit **33 pass / 0 fail**
- `docs/v320/h3-evidence/regression.log`：全部测试除 `v320-invariants` red baseline **182 pass / 0 fail**
- `docs/v320/h3-evidence/typecheck.log`：exit 0
- `docs/v320/h3-evidence/red-baseline.log`：`v320-invariants.test.ts` **6 pass / 3 fail**（H3 将 N02 与自然语言 target 转绿；剩余 3 项为 H4 nonGit/CHECK_MANIFEST、H4 non-Git baseline、H6 epoch/revision identity）
- `docs/v320/h3-evidence/real-probe.json`：真实 Pi CLI RPC 探针（隔离 agentDir、faux provider；`scripts/v320-h3.mjs`）：
  - Native 100 请求（无扩展 20.528s / 安装扩展 20.940s）均 0 run、0 workflow prompt、100/100 成功；
  - `use writing` 自然语言保存 README.md → 1 个 run、`target=project-file`、`g0Receipt.source=settings-preauthorized`、`planDigest` 64 hex；Bash 与未知扩展工具真实执行；active follow-up 不重复建 run；
  - pin investigation 持续运行；Auto 低置信度 Native + 写意图 Auto routing 后 select investigation 建 run；Plan 模式 `plan=plan` 且 0 run；
  - 所有场景 errors 为空。
  - `native100NoWorkflowInjection` 使用现有 H0 driver 的 before_agent_start 事件观测；真实宿主中 driver 监听顺序不能完整观察其他扩展返回的 systemPrompt 变换，因此 Native 无注入结论同时依据 `h0-02-*-summary.json`、`v320-invariants` N01 及真实 0 run/0 工具影响证据，不单独夸大该字段。

## 4. 已调整的旧 baseline 测试

H3 明确移除 blanket guard 与 Auto 低置信度 Native 语义后，以下旧测试仅更新与新契约冲突的断言，未删除质量门禁断言：

- `tests/e2e/guard.test.ts`：Auto 路由输入改为 `route this`；Auto 低置信度普通/礼貌只读请求断言保持 Native、无提示、工具可用；同批次 barrier 与 P0-01 写/复杂目标禁 native 断言保留。
- `tests/e2e/routing.test.ts`：Auto 模式默认输入改为需路由文本。
- `tests/e2e/simple.test.ts`：discover 阶段不再断言 write/Bash 被 blanket guard 阻断；inline 阶段 scope 写入、越界阻断、Red/Green、off 取消/恢复断言保留；off 未确认时改为断言 run 未取消且 Native 工具可用。
- `tests/e2e/integrations.test.ts`：read-only managed 阶段不再断言 write/unknown 被 blanket 阻断；审批 pending 与无重复 workflow 工具断言保留。

## 5. 未完成 / 后续阶段

- `v320-invariants` 剩余 3 项 red：N06/A14 document nonGit、N06/A18 non-Git baseline（H4）；N07/A16 epoch/revision identity（H6）。
- H4：真实 document verifier、HTML 检查、response delivery seal、文件交付回执、非 Git baseline、提前/越界写入 stage boundary 对账。
- H5：真实 Task/Review/Check 证据绑定与跨进程/租约；A03 last30days/Surf 真实技能执行归 H5/H9（H3 已验证原生 Bash/未知工具不被阻断，H0-05 验证技能发现）。
- H6：revision/epoch、goal continuation、crash/recovery。
- H7/H8/H9：TUI、全量安装/性能、跨模型质量。
- 独立 H3 复审最终结论：`H3 ACCEPTED — OK TO ENTER H4`（无 P0/P1；第七轮复审通过，详见 `docs/v320/h3-review.md`；保留 3 项非阻断 P2 与探针/外部 gate 限制）。

## 6. 首轮独立复审问题与修复

| 编号 | 级别 | 问题 | 修复与证据 |
|---|---|---|---|
| P1-1 | P1 | Pinned 激活失败未设置正式动作门禁 | `host.ts` activation 失败分支设置 `selectionBlockedGuard` 并同步工具可见性；新增 `v320-H3 pinned-guard` |
| P1-2 | P1 | 模型 `workflow.select` 的 `target` 参数覆盖自然语言/用户命令 | 移除模型参数对 `selectedTarget`/`selectedTargetPath` 的写入；显式 target 仅来自用户 `/workflow target`；新增 `v320-H3 model-target` |
| P1-3 | P1 | preauth 覆盖检查可被 `.`/`**` + `../`/绝对路径/代码路径绕过 | activation 前 `normalizeProjectPath` 拒绝 root 逃逸；覆盖检查基于规范化相对路径，code workflow 与 project-file 强制 requestedPaths 覆盖；新增 target-scope/preauth-code 测试 |
| P1-4 | P1 | 明确保存/写入意图因无扩展名、无路径、Unicode 或解释/否定语境静默降级 response | `target.ts` 重写路径 token/保存动作/解释优先/子句级否定/response-only 报错；新增 target 回归 |
| P2-5 | P2 | Auto 只读请求因 `file/code/test/run` 词被误路由 | `autoNativeBlockReason` 优先识别只读句式，保留混合写意图拦截；guard 测试覆盖 |
| P2-6 | P2 | GoalSnapshot/G0Receipt 的 goal 使用模型参数 | activation 冻结 `frozenGoal = trustedGoal`；model-target 测试断言 goal/receipt 等于真实用户请求 |
| P2-7 | P2 | 解释型/带间隔否定被误判 project-file | 解释优先与子句级否定覆盖；target 回归覆盖中英文 |
| P2-8 | P2 | 未声明显式 target 不返回 TARGET_NOT_DECLARED | 显式 target 对所有 workflow 校验合法集合；response-only 文件意图返回 `TARGET_NOT_DECLARED:project-file` |
| P2-9 | P2 | 非 reconcile blocked run 在 Native 静默阻断工具且无提示 | `runIsUnresolved` 统一将 blocked 视为未解决；保留 active/blocked prompt、workflow 工具和正式动作门禁；新增 `blocked-native` 测试 |

## 7. 第二轮独立复审问题与修复

| 编号 | 级别 | 问题 | 修复与证据 |
|---|---|---|---|
| R2-P1-1 | P1 | 路径 token 过宽，中文无空格/技术名词（CI/CD、Node.js、HTTP/HTTPS）与 `/etc/hosts` 被误判路径 | 重写 PATH_TOKEN 与上下文过滤：ASCII 边界、拒绝无扩展 Unicode 粘连与全大写 slash 术语、跳过 about/关于 主题及参考/阅读输入路径、`..\` 统一归一化；新增对应 target 回归 |
| R2-P1-2 | P1 | 解释优先分支吞掉后续保存/写入子句 | `EXPLAIN_ONLY` 仅在没有后续文件操作子句时返回 response；`Read/Explain ... and write/save ...` 与中文“解释…然后保存…”走 project-file；新增混合测试 |
| R2-P2-3 | P2 | 中文解释问句（如何/怎么/我想了解）误判 project-file | EXPLAIN_ONLY 增补中文问句前缀并测试 |
| R2-P2-4 | P2 | Auto 混合只读+保存子句仍保持 Native | 混合子句检测新增 saveIntent（save/export/store/dump/保存/另存/写入等）；新增 Auto 混合测试 |
| R2-P2-5 | P2 | `/workflow target` 设置后 code/report 永久 `TARGET_NOT_DECLARED` | 仅 document-write 应用用户 target；每次 activation 尝试开始即消费并清除 target；新增 `/workflow target clear`；新增 target 生命周期测试 |

## 8. 第三轮独立复审问题与修复

| 编号 | 级别 | 问题 | 修复与证据 |
|---|---|---|---|
| R3-P1-1 | P1 | 路径识别把技术名词/主题引用当交付目标（Node.js 教程、Vue/React、说明/mention /etc/hosts） | `extractRequestedPaths` 改为按交付语境识别（保存/写入/to/into/save/write/fix 等目的语境 + 后续 `和/and` 续路径），不再仅凭任意 `Name.ext`/`A/B`；裸代码扩展名必须有路径/前缀或交付/代码语境；多个 reviewer 样例均返回 response 且 0 路径 |
| R3-P1-2 | P1 | 中文标点/礼貌前缀解释问句被误判 project-file | `EXPLAIN_ONLY` 允许前缀后标点并补 `我想知道`；后续子句若由 `如何/怎么/how/what/why` 等问句词引导且没有独立祈使保存，返回 response；新增中英文标点问句回归 |
| R3-P2-3 | P2 | 裸 Unicode 文件名/unbounded Unicode 无扩展路径无法提取 | 交付语境路径 token 支持 Unicode 文件名与 slash Unicode 段；`保存到 文章.md`、`保存到 docs/文章` 测试通过 |
| R3-P2-4 | P2 | 中文解释句的输入路径混入 requestedPaths | 仅交付语境路径进入 requestedPaths；`解释 README.md 并保存到 docs/result.md` 只保留 docs/result.md，`说明 README.md 然后写入 docs/out.md` 只保留 docs/out.md；新增中英文对称测试 |
| R3-补充 | P2 | 中文“提到 /etc/hosts”可能被“写…到”误匹配 | 中文 `到` 语境排除 `提到/说到/看到/找到/想到/得到/达到/收到/遇到/听到`；新增回归 |

## 9. 第四轮独立复审问题与修复

| 编号 | 级别 | 问题 | 修复与证据 |
|---|---|---|---|
| R4-P1-1 | P1 | 英文独立 `to/into/as/at` 与中文宽泛“写…到”仍把 `introduction to Node.js`、`guide to Vue/React`、`涉及到 /etc/hosts`、`谈到 docs/a.md` 当交付路径 | 移除英文独立介词分支，改为交付动词 + 受限交付对象 + 可选介词（to/into/in/as/at）+ 路径；中文仅保留明确交付复合动词（含 写进/保存进）及“写/撰写 + 可选产物 + 到/至/进”，不再泛化 `…到`；裸代码扩展名仍要求路径/前缀或代码动作语境；新增回归并做 preauth Host 不启动 project-file 断言 |
| R4-P2-2 | P2 | 英文 `in`、`create a file`、中文“写进”路径无法提取 | 支持 `write/save ... in <path>`、`create a file <path>`、中文 `写进|保存进` 等交付语境；新增对应路径提取测试 |
| R4-P2-补充 | P2 | `selectedTargetPath` 无赋值点遗留状态 | 移除 Host 中 `selectedTargetPath` 及相关死分支 |

## 10. 第五轮独立复审问题与修复

| 编号 | 级别 | 问题 | 修复与证据 |
|---|---|---|---|
| R5-P1-1 | P1 | 常见 code 任务无法提取 requestedPaths，preauth 下跳过 G0 | target 解析改为通用交付/代码语境识别（英文代码动词 + 对象 + in/from/to/into；中文 在/给/对 框架、添加…到；支持 add/remove/copy/move 等）；Host 对 code 空 requestedPaths 使用 `extractFileLikeTokens` 弱候选兜底并要求覆盖，否则不满足 preauth；新增 8 个 code 目标 preauth Host 测试 |
| R5-P1-2 | P1 | 写作交付对象封闭词表导致 proposal/paper/essay/散文/放入文件 等静默 response | 废弃封闭对象词表，改为路径形态 + 交付/代码语境判别；新增 proposal.rst/paper.tex/essay.md/散文到/放入文件/保存在/写入文件/写到文件/存到文件 等回归 |
| R5-P2-3 | P2 | 中间名词/介词变体（data.json、new file、in the file、保存在、写入文件）缺路径澄清 | 放开明确路径的修饰词（new/file/the/a 等）与中文“保存在|写入文件|写到文件|存到文件|放入”组合；新增对应路径提取测试 |
| R5-补充 | P1/P2 | 路径候选机制系统化 | 统一候选 token + 交付语境/代码语境/引用语境 + 续路径（和/and）判定；删除重复的英文/中文宽泛分支；新增 host writing-delivery 与 code preauth 回归 |

## 11. 第六轮独立复审问题与修复

| 编号 | 级别 | 问题 | 修复与证据 |
|---|---|---|---|
| R6-P1-1 | P1 | `draft/generate/produce/put` 与中文 `起草/产出` 未纳入交付语境，明确路径静默 response | 交付语境动词集合纳入这些已声明写作动作（英文 + 中文通用“动词+…+到/至/进”）；新增 8 个对应 project-file 回归 |
| R6-P2-2 | P2 | 同一路径先引用后交付时被 Map 首位置去重吞掉 | candidateTokens 保留全部出现位置（按 index:token 去重），上下文判定后再按 token 去重；新增中英文“引用+保存同路径”回归 |
| R6-P2-3 | P2 | 无扩展 slash 路径与 Makefile 等无扩展代码文件仍缺路径/可绕过 preauth | 放开交付语境下任意小写相对 slash 路径；候选识别新增常见无扩展文件（Makefile/Dockerfile/README 等）并受交付/代码语境约束；新增 `mydir/note`、`drafts/note`、`chapters/chapter1` 与 `fix bug in Makefile` Host preauth 回归 |
