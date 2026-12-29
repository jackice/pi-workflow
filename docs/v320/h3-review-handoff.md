# H3 独立复审交接包

## Review Handoff

**目标**
- 只读复审 H3 实现是否满足 v3.2.0 实施计划 H3-1..H3-4 与 Gate A01–A06/A09/A13 中 H3 负责的激活/能力部分。
- 重点验证：Managed 阶段是否真正移除全局工具白名单且保留 Plan/同批次/外部 policy 边界；target.ts 是否可能静默降级文件目标；Goal/G0 receipt 是否在 activation 前冻结且不可由模型伪造；Auto 低置信度 Native、use/pin/active follow-up、重复 request identity 是否符合设计；真实 Pi 探针结论是否被证据支持且没有被夸大。
- 非目标：H4 document verifier/non-Git 交付、H5 Task/Review/check 证据、H6 epoch/revision、H7/H8/H9；`v320-invariants` 剩余 3 项 red 属于后续阶段。

**范围**
- 实现：
  - `src/workflow/host.ts`
  - `src/workflow/engine.ts`
  - `src/workflow/target.ts`（新增）
  - `src/workflow/capabilities.ts`（新增）
- 测试：
  - `tests/unit/v320-h3.test.ts`（新增）
  - `tests/e2e/guard.test.ts`
  - `tests/e2e/routing.test.ts`
  - `tests/e2e/simple.test.ts`
  - `tests/e2e/integrations.test.ts`
- 真实探针与证据：
  - `scripts/v320-h3.mjs`
  - `docs/v320/h3-report.md`
  - `docs/v320/h3-evidence/*`（`h3.log`、`contracts.log`、`unit.log`、`regression.log`、`typecheck.log`、`red-baseline.log`、`real-probe.json`）
- 文档：`README.md` H3 章节。
- 当前状态：上述变更在工作树未提交；基线提交 `4471d81c`（H2 完成）。

**计划依据**
- Plan：`../dotfiles/docs/pi-workflow/pi-workflow-v3.2.0-declarative-quality-harness-implementation-plan.md` §6 H3、§11 Gate A01–A06/A09/A13。
- Design：`../dotfiles/docs/pi-workflow/pi-workflow-v3.2.0-declarative-quality-harness-design.md` §4.1 target、§5 能力继承与门禁边界、§11 验收。
- Contract：`docs/v320/contract.md` §2/§4/§5/§10。
- 实现报告：`docs/v320/h3-report.md`。

**实现摘要**
- 改了什么：
  - `capabilities.ts`：四态能力分类（available/missing/external-denied/formal-action-unauthorized），Plan 只读工具集作为显式例外，不作为第二张全工具 allowlist。
  - `host.ts`：移除原 Managed blanket guard；Managed 活动阶段允许原生 Bash、未知扩展工具、Task/Skill 工具；保留 Plan、同批次 select/submit barrier、inline 写入 scope 检查、Auto 待选择正式动作门禁、pinned mismatch/failed activation/blocked run 门禁。
  - `host.ts`：Auto 低置信度只读/普通请求直接保留 Native（无 prompt/run/tool guard）；需路由/写意图/复杂目标仍进入 Auto routing。
  - `target.ts`：显式 > 清晰自然语言 > 合法默认；覆盖中英文、否定、解释型 HTML、多文件、URL 内路径排除、缺路径/歧义澄清、越界不降级 response、未声明显式 target 报 `TARGET_NOT_DECLARED`。
  - `engine.ts` + `host.ts`：`goalSnapshot` 与 `g0Receipt` 在 activation/G0 前生成并持久化；包含 `definitionDigest`、`planDigest`、risk、target、requestedPaths、allowedPaths、scope、source；settings preauth 必须同时满足 risk 与 requestedPaths 覆盖；交互批准生成 `interactive-user` 回执，模型 `approved=true` 被拒绝，交互拒绝/超时/取消不建 run；`PI_WORKFLOW_G0_TIMEOUT_MS` 控制超时（默认 300000ms）。
  - document project-file 不再因代码 Red-Green `CHECK_MANIFEST_REQUIRED` 被阻断（仅解除该强制要求；真实文档交付/verifier 留 H4）。
- 没改什么/刻意边界：
  - 未实现 H4 non-Git baseline、document verifier/HTML 检查、response delivery seal、stage boundary 提前/越界写入对账。
  - 未实现 H5 真实 Task/Review/check 证据绑定与 A03 last30days/Surf 真实技能执行。
  - 未实现 H6 epoch/revision identity 与旧回执拒绝。
  - 未修改外部 `pi-approval-gate`；外部 gate deny 保留依赖 H0-04 真实证据与本实现不覆盖 deny 的设计。
  - 旧 baseline 测试中与新契约冲突的 blanket guard/Auto 断言已更新；未删除质量门禁断言。

**验证证据**
- Run: `npm run typecheck`
  - Result: PASS
- Run: `node --test tests/unit/v320-h3.test.ts`
  - Result: 17 pass / 0 fail（`docs/v320/h3-evidence/h3.log`）
- Run: contracts（不含 `v320-invariants.test.ts`）
  - Result: 39 pass / 0 fail（`docs/v320/h3-evidence/contracts.log`）
- Run: `node --test tests/unit/*.test.ts`
  - Result: 33 pass / 0 fail（`docs/v320/h3-evidence/unit.log`）
- Run: 全量测试排除 `tests/contracts/v320-invariants.test.ts`
  - Result: 182 pass / 0 fail（`docs/v320/h3-evidence/regression.log`）
- Run: `node --test tests/contracts/v320-invariants.test.ts`
  - Result: 6 pass / 3 fail（预期 red：H4 nonGit/CHECK_MANIFEST、H4 non-Git baseline、H6 epoch/revision；`docs/v320/h3-evidence/red-baseline.log`）
- Run: `node scripts/v320-h3.mjs`（真实 Pi CLI RPC + faux provider，隔离 agentDir）
  - Result: 10 项断言全部 PASS，场景 errors 均为空（`docs/v320/h3-evidence/real-probe.json`）
  - Native 100 请求：无扩展 20528ms / 安装扩展 20940ms，均 0 run、100/100 成功；Managed writing 自然语言 HTML 目标进入 `project-file` 且生成 G0 receipt/planDigest；Bash `V320_H3_BASH_OK` 与 `probe_unknown_tool` 真实执行；active follow-up 单 run；pin investigation 单 run；Auto 低置信 Native + 写意图路由后 select investigation；Plan `plan=plan` 且 0 run。
- Remaining risks / reviewer 请重点核查：
  - 真实探针的 Native 无注入字段依赖 H0 driver 的 `before_agent_start` 观测；driver 监听顺序可能看不到其他扩展返回的 systemPrompt 变化，请核对报告是否已限制表述，以及 `v320-invariants` N01/真实 0 run 是否足以支撑该结论。
  - `autoNativeBlockReason` 的 readOnlyIntent 与 writeIntent 词典是否会把普通只读请求误送入 Auto routing（例如包含 `file`/`code` 单词的解释性请求）。
  - target.ts 的 URL 排除、否定语境、多文件、缺路径、越界路径、显式 target 优先级是否存在遗漏或歧义降级。
  - G0 receipt 绑定范围、settings preauth 覆盖、交互超时、模型伪造 `approved=true`、active follow-up 不重复 G0/run 是否有绕过。
  - 旧测试断言调整是否保留原质量要求，是否存在为过测试而弱化契约。
  - `syncToolVisibility` 仍按状态切换 `research_read`/`workflow` 工具可见性是否符合 H3「工具注册不变」边界。

**首轮复审后修复（第二轮复审重点核查）**
- P1-1：Pinned activation 失败分支现设置 `selectionBlockedGuard` 并同步工具可见性；`v320-H3 pinned-guard` 覆盖 write/bash/unknown/user_bash。
- P1-2：移除模型 `workflow.select` 参数对 `selectedTarget/selectedTargetPath` 的写入；显式 target 仅来自用户 `/workflow target`；`v320-H3 model-target` 覆盖目标不被降级。
- P1-3：`normalizeProjectPath` 拒绝 root 逃逸（`../`、绝对外部路径）；preauth 覆盖按规范化相对路径检查，code workflow 与 project-file 强制 requestedPaths 覆盖；新增 target-scope/preauth-code 测试。
- P1-4：`target.ts` 重写：保存动作本身触发 project-file/澄清；支持无扩展名与 Unicode 路径；解释优先；子句级否定；response-only/未声明显式 target 返回 `TARGET_NOT_DECLARED`；新增对应 target 回归。
- P2-5：Auto 只读句式优先 Native，混合写意图仍阻断；guard 测试新增 `explain this code` / `what does this file do?` / `how do I run the tests?`。
- P2-6：activation 冻结 `frozenGoal = trustedGoal`，`goalSnapshot.goal` / `g0Receipt.goal` / run goal 使用真实用户请求；model-target 测试断言。
- P2-7：解释型/带间隔否定已覆盖并测试。
- P2-8：显式 target 对所有 workflow 校验合法集合；response-only 文件意图报 `TARGET_NOT_DECLARED:project-file`。
- P2-9：`runIsUnresolved` 将全部 blocked 视为未解决，保留 active/blocked prompt、workflow 工具与正式动作门禁；新增 `blocked-native` 测试。
- 最新验证：`v320-h3.test.ts` 15 pass / 0 fail；contracts 39 pass / 0 fail；unit 31 pass / 0 fail；回归 180 pass / 0 fail；typecheck PASS；`v320-invariants` red-baseline 6 pass / 3 fail（H4/H6 预期）；真实探针 10/10 PASS 且 errors 全空（`docs/v320/h3-evidence/real-probe.json`）。证据日志已在本轮源码最终修改后刷新。

**第二轮复审后修复（第三轮复审重点核查）**
- R2-P1-1：重写 `PATH_TOKEN`/上下文过滤：ASCII 边界、拒绝无扩展 Unicode 粘连路径与全大写 slash 术语（CI/CD、HTTP/HTTPS），跳过 about/关于 主题及参考/阅读输入路径，`..\` 归一化；新增中文无空格、技术主题、参考路径、反斜杠测试。
- R2-P1-2：`EXPLAIN_ONLY` 命中后检查后续子句是否存在保存/写入动作；`Read/Explain ... and write/save ...` 与中文“解释…然后保存…”走 project-file；新增混合测试。
- R2-P2-3：中文解释问句前缀（如何/怎么/怎样/我想了解/想知道等）纳入 response 解释识别并测试。
- R2-P2-4：Auto 混合子句检测新增 saveIntent（save/export/store/dump/保存/另存/写入等）；新增 `v320-H3 auto-mixed` 回归。
- R2-P2-5：仅 document-write 应用用户 `/workflow target`；每次 activation 尝试开始即消费清除 target；新增 `/workflow target clear`；新增 `v320-H3 target-lifecycle` 回归验证 code/report 不被 target 锁死。

**第三轮复审后修复（第四轮复审重点核查）**
- R3-P1-1：`extractRequestedPaths` 改为交付语境解析（保存/写入/to/into/save/write/fix 等目的语境 + 后续 `和/and` 续路径）；裸代码扩展名需显式路径/前缀或交付/代码语境；`Node.js 教程`、`Vue/React 对比`、`说明 /etc/hosts`、`mention /etc/hosts` 均返回 response 且 0 路径。
- R3-P1-2：`EXPLAIN_ONLY` 允许前缀后中文/英文标点并补 `我想知道`；后续子句由问句词（如何/怎么/how/what/why）引导且无独立祈使保存时返回 response；新增中英文标点问句测试。
- R3-P2-3：交付语境路径 token 支持裸 Unicode 文件名与 slash Unicode 无扩展段（`保存到 文章.md`、`保存到 docs/文章`）。
- R3-P2-4：仅交付语境路径进入 requestedPaths；中文解释句输入路径不再混入（`解释 README.md 并保存到 docs/result.md` 只保留 docs/result.md）。
- R3-补充：中文 `到` 语境排除 `提到/说到/看到/找到/想到/得到/达到/收到/遇到/听到`，避免 mention 类输入路径误判。
- 最新验证：`v320-h3.test.ts` 17 pass / 0 fail；contracts 39 pass / 0 fail；unit 33 pass / 0 fail；回归 182 pass / 0 fail；typecheck PASS；`v320-invariants` red-baseline 6 pass / 3 fail；真实探针 10/10 PASS 且 errors 全空（`docs/v320/h3-evidence/real-probe.json`，已在本轮最终源码与 bundle 上重跑）。

**第四轮复审后修复（第五轮复审重点核查）**
- R4-P1-1：移除英文独立 `to/into/as/at` 路径触发，改为交付动词 + 受限交付对象 + 可选 in/to/into/as/at + 路径；中文删除泛化 `…到`，仅保留明确交付复合动词（含 写进/保存进）与“写/撰写 + 可选产物 + 到/至/进”；裸代码扩展名仍需路径/前缀或代码动作语境。
- R4-P2-2：支持 `write/save ... in <path>`、`create a file <path>`、中文 `写进|保存进`；新增对应路径测试。
- R4-P2-补充：移除 Host `selectedTargetPath` 无赋值点遗留状态。
- 新增回归：`introduction to Node.js`、`guide to Vue/React`、`migrating to Node.js`、`涉及到 /etc/hosts`、`谈到 docs/a.md` 均 response/0 paths，且 preauth `.` 下 Host 不启动 project-file run；英文 in/create file/中文写进路径全部提取。
- 最新证据：`v320-h3.test.ts` 17 pass；contracts 39 pass；unit 33 pass；回归 182 pass；typecheck PASS；red-baseline 6 pass/3 fail；真实探针 10/10 PASS 且 errors 空（已在最终源码/bundle 重跑）。

**第五轮复审后修复（第六轮复审重点核查）**
- R5-P1-1：`target.ts` 改为统一候选 token + 交付语境/代码语境/引用语境识别：英文代码动词 + 对象 + in/from/to/into/on/for/at 与 add/move/copy 等；中文 `在/给/对 <path> 中/里/上 添加...`、`添加...到 <path>`、`修复 <path>` 等；Host 对 code 空 requestedPaths 使用 `extractFileLikeTokens` 弱候选兜底并要求覆盖或 G0；新增 8 个 code 目标 preauth 拒绝创建 run 测试。
- R5-P1-2：移除封闭交付对象词表，写作路径由形态 + 交付语境判定；`write a proposal to docs/proposal.rst`、`paper.tex`、`essay.md`、`写一篇散文到 docs/a.md`、`把结果放入文件 docs/a.md` 等均 project-file；Host 新增 writing-delivery 测试。
- R5-P2-3：支持 `create a new file`、`in the file`、`save data to`、`把结果保存在`、`把结果写入文件`、`写到文件`、`存到文件` 等明确路径；新增路径提取测试。
- R5-补充：统一续路径（和/and）与候选去重，新增代码/写作路径回归。

**第六轮复审后修复（第七轮复审重点核查）**
- R6-P1-1：交付语境动词集合纳入 `draft|generate|produce|put` 与中文 `起草|产出`，并补“英文动词+对象+in/to + 路径”和中文“起草/产出一份报告到”回归。
- R6-P2-2：`candidateTokens` 保留全部出现位置（按 index:token 去重），上下文判定后再按 token 去重；新增 `解释 README.md 并保存到 README.md`、`参考 docs/a.md ... 保存到 docs/a.md` 中英文回归。
- R6-P2-3：交付/代码语境允许任意小写相对 slash 路径；新增常见无扩展文件（Makefile/Dockerfile/README 等）候选并受语境约束；新增 `mydir/note`、`drafts/note`、`chapters/chapter1`、Makefile preauth Host 回归。
- 最新证据：`v320-h3.test.ts` 17 pass；contracts 39 pass；unit 33 pass；回归 182 pass；typecheck PASS；red-baseline 6 pass/3 fail；真实探针 10/10 PASS 且 errors 空（已在最终源码/bundle 重跑；Native 20528ms / 20940ms）。

**产出要求**
- 只读复审；按 P0/P1/P2 列出文件:行号、证据、建议；若无阻断项，请明确写出 `H3 ACCEPTED — OK TO ENTER H4` 并列出非阻断限制。
- 不要修改文件；不要运行完整 suite（单文件测试或只读检查可按需少量执行）。
