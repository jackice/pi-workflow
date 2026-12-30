# H4 独立复审交接包

## Review Handoff

**目标**
- 只读复审 H4 实现是否满足 v3.2.0 实施计划 H4-1..H4-5 与 Gate A10–A15/A18 中 H4 负责的文档/非 Git 交付部分。
- 重点核查：非 Git baseline/路径 symlink/traversal 安全；document task-loop 是否真正解耦假 red-green 与 Git、code 是否仍保留 Git/red-green 门禁；document-validator 实际文件读回、parse5 HTML 校验、审稿/final-copy 一致性、路径/scope/requestedPaths；delivery-receipt 文件 hash/size drift、Host response 真实 assistant 消息绑定与失败阻断；artifact producer/run/epoch/input digest；是否存在绕过或回归。
- 非目标：H5 Task/Review/check 证据绑定、H6 epoch/revision、H7 TUI、H8/H9；`v320-invariants` 剩余 N07/A16 red 属 H6。

**范围**
- 实现：
  - `src/workflow/workspace-baseline.ts`（新增）
  - `src/workflow/document-validator.ts`（新增）
  - `src/workflow/delivery-receipt.ts`（新增）
  - `src/workflow/scope.ts`（非 Git baseline）
  - `src/workflow/schema.ts`（document project-file inline）
  - `src/workflow/engine.ts`（document 交付、task-loop、boundary、artifact 元数据、response 录制、report receipt）
  - `src/workflow/host.ts`（response message_end/agent_settled 绑定）
  - `package.json` / `package-lock.json`：`parse5@8.1.1`
- 测试：
  - `tests/unit/v320-h4.test.ts`（新增）
  - 适配：`tests/unit/v320-branches.test.ts`（document project-file inline）、`tests/e2e/workflows.test.ts`（真实文件交付）
- 文档/证据：
  - `docs/v320/h4-report.md`
  - `docs/v320/h4-evidence/*`（h4/regression/red-baseline/typecheck）
  - `README.md` H4 说明
- 基线：H3 已提交 `37fe10b45f`；H4 变更在工作树未提交。

**计划依据**
- Plan：`../dotfiles/docs/pi-workflow/pi-workflow-v3.2.0-declarative-quality-harness-implementation-plan.md` §7 H4、§11 Gate A10–A15/A18。
- Design：`../dotfiles/docs/pi-workflow/pi-workflow-v3.2.0-declarative-quality-harness-design.md` §5/§6.1/§11。
- Contract：`docs/v320/contract.md` §5.4/交付 receipt/§10/A14。

**实现摘要**
- 非 Git baseline：`captureGitBaseline` 返回 `kind:'non-git'` + 文件 entries/digest；`workspace-baseline.ts` 拒绝绝对外部路径、`..` traversal、symlink 父/末端逃逸，校验 allowedPaths/requestedPaths，并提供文件状态/基线 diff。
- 文档交付：document write `project-file` 有效策略 inline；document task-loop 不再要求代码 red-green/check manifest；stage boundary 提前写最终文件返回 `PREMATURE_DELIVERY_WRITE`，scope 外变更阻断；code 非 Git 返回 `G0_GIT_REQUIRED`，manifest/red-green 保持。
- document-validator：final-copy body/审稿 digest 绑定；project-file 要求 requestedPaths，实际读取文件校验存在/非空/UTF-8/格式/内容匹配；HTML 使用 parse5 8.1.1 解析+结构/闭合/可见文本校验；response 不读/不写项目文件。
- delivery-receipt：文件 receipt path/sha256/size/format/checkerIds/readback，完成前复核 hash/size；response/report receipt；Host response 在 `message_end` 绑定真实 assistant messageRef/contentDigest，内容不匹配或 agent_settled 无可见消息则 failed/blocked；complete 复核变化记录 `DELIVERY_RECHECKED`。
- artifact：ArtifactRecord 增加 producer/runId/epoch/inputDigests。
- 测试覆盖：6 writing branches×Git/nonGit 12 场景；坏 HTML/空文件/过期文件/错误路径/提前写/未复审润色/response 写文件/code 非 Git；Host response receipt 成功/失败/缺少消息；路径 symlink/traversal/scope/overwrite。

**上一轮复审发现处理（H4 二次复审依据）**
- P1-1 Git dirty 基线：`captureGitBaseline` 为 Git 也记录逐路径 entries（git digest 不含 entries 以保持 worktree 兼容）；`diffWorkspaceBaseline` 按 entries 比较，文档 delta/complete/response 检查排除创建前既有 dirty/untracked 文件；新增 `baseline-dirty` 回归测试覆盖 Git dirty README/未跟踪文件与既有 dirty 目标文件。
- P1-2 symlink：`resolveProjectPathStrict` 逐段 lstat/readlink 检测父/末端/dangling symlink，返回 `canonicalRelative`；`validateFormalWritePaths` 同时校验 lexical 与 canonical 路径的 allowed/requested scope；Host inline write 改用严格校验；新增 alias-dir/alias-file/dangling 回归。
- P1-3 文件内容：document-validator 改为按换行归一化后严格相等，拒绝截断/包含子串；新增截断 markdown 回归。
- P1-4 response 生命周期：Engine response complete 进入 `finalizing` 并持久化 `RESPONSE_DELIVERY_PENDING`，`recordResponseDelivery` 成功后写 `FINALIZE_RECEIPT` 才 completed；失败清理 finalize 并 blocked；重复/终态投递不修改回执；Host 移除内存 pending 变量，从持久化 activeRun 判定待交付并在 `message_end`/`agent_settled` 更新 activeRun、投影与工具可见性；session_start 恢复 finalizing run。新增持久化 load 断言、带 toolCall 可见正文绑定测试。
- P1-4 report：`buildReportDeliveryReceipt` 使用独立 `artifactId`、`deliveryStatus:'pending'`、`readback:false`，不声称消息送达。
- P1-4 DELIVERY_RECHECKED：complete 始终记录复验事件（digest/files/formatChanged）；matrix 断言事件存在。
- P1-5 Host 失败活跃状态：message_end/agent_settled 失败时 activeRun 更新为 blocked，同步投影/工具可见性。
- P2 HTML parser：支持 HTML5 可选闭合标签（p/li/dt/dd/tr/td/th/thead/tbody/tfoot/option/rt/rp）并保留错误标签结构拒绝；移除 raw-text 预检误杀。
- P2 schema：`validateBranch` 同步 document complex project-file inline，complex code 才要求 serial-sdd/spec-plan；新增自定义 complex document project-file 编译测试。
- P2 Host 文本：带 toolCall 消息若包含完整最终正文也绑定交付。
- 保留限制（非阻断）：非 Git 全树 baseline 每次阶段边界扫描存在性能成本；simple/standard polish 改动 digest 若未复审会 `FINAL_COPY_UNREVIEWED` 阻断（不自动回退复审）。

**二次复审发现处理（第三次复审依据）**
- P1-1 Host inline requestedPaths：`inlineWriteBlocked` 仅在 `delivery==='document' && target==='project-file'` 时施加 requestedPaths；code/report 只校验 root/allowedPaths；新增 Host feature 回归（目标只提 `calc.js`，允许写 `test/calc.mjs`）。
- P1-2 两级 dangling symlink：`resolveTreePath` 递归解析 symlink target 链并带 depth 40 防护，任一段逃出 root 即失败；新增两级 chain（requestedPaths 有/无）回归。
- P1-3 entries diff：`changedPathsFrom` 仅 document/nonGit 使用 entries delta；code/report 恢复 H3 `git status + committed` 路径；Git document entries 通过 `git ls-files --cached --others --exclude-standard` 排除 ignored，并合并 allowedPaths 下文件系统条目以捕获 allowed 范围内 ignored 写入；Complex worktree 测试增加 origin ignored 文件与运行期 ignored cache 写入回归；空 Git 仓库保持 kind git/head null。
- P1-4 非 textual 格式：document-validator 对所有可 UTF-8 解码文件执行空文件与严格内容一致性；JSON 执行结构校验；新增 CSV stale/blank、JSON invalid 回归。
- P2：HTML 标签结构改为属性/RCDATA/foreign-aware 字符扫描（无正则栈）并支持可选闭合；新增属性含标签、textarea、script 回归；`agent_settled` 失败同步投影/通知；`session_start` 对 finalizing 执行 recover，新增真实 Host 重启恢复 finalizing 并完成交付测试；document/report complete 均记录 `DELIVERY_RECHECKED`；report 对 report/document 产物校验 body，并保留无 report 产物自定义工作流 fallback（非阻断兼容限制）；`host.ts` 与 `engine.ts` 相关改动全部纳入回归。
- 保留限制（非阻断）：report 自定义 fallback 产物仍按 digest 校验而非正文；真实 Pi message 无 id/entryId 时 `messageRef` 回退到 `getLeafId`/session 引用（H6/H7 真实事件验证项）；simple/standard polish 改动 digest 未复审会 `FINAL_COPY_UNREVIEWED`；非 Git 全树扫描性能成本。

**第三次复审发现处理（第四次复审依据）**
- P1-1 polish 提前写：`documentBoundaryViolation` 不再豁免进入 task-loop 的 enter 检查，仅在已进入 task-loop 之后的阶段跳过；polish 阶段写 requested 文件在 deliver-file enter 返回 `PREMATURE_DELIVERY_WRITE`；新增 polish 回归。
- P1-2 response finalizing 漂移：`recordResponseDelivery` 成功前重新 `captureRunBaseline` 并与 finalize snapshot/changedPaths 比对；不一致或写入返回 blocked（`RESPONSE_TARGET_FILE_WRITE` / `FINALIZE_RECONCILE_REQUIRED:snapshot_drift`），清理 finalize；Host finalizing response 状态阻断非只读工具；新增 finalizing 窗口外部写入、Host 工具阻断回归；CRLF 在 Engine 与 Host 对正文比较前统一归一。
- P2：HTML 扫描器支持 p/内联子节点隐式闭合与 noscript/raw/RCDATA，补充 reviewer 三类 HTML5 样例回归；GitBaseline 记录 entryPaths，`captureWorkspaceDelta` 透传，diff 比较 realpath；新增 ignored allowed 文件未变/新建/修改与同内容 symlink 替换回归；create 归一化 requestedPaths，新增 `./docs/article.md` polish 回归；recover 对 blocked+finalize pending response 置回 finalizing 并清理 blockReason。
- 保留限制：report 自定义 fallback 仅 artifact digest；真实 Pi messageRef 回退；polish 未复审阻断；非 Git/`**` 全树扫描成本；进程内 Host 重启模拟而非 OS 进程崩溃注入。

**第四次复审发现处理（第五次复审依据）**
- P1 Host 同消息副作用 toolCall：`message_end` 仅在无副作用 toolCall（排除 WORKFLOW_TOOLS/READ_ONLY_TOOLS）时允许绑定交付正文；存在 write/bash 等 toolCall 时保持 `finalizing`，后续 `tool_call` 命中 finalizing 副作用阻断；新增 message_end(正文+write toolCall) 保持 finalizing、工具阻断、后续干净消息完成的回归。
- P2 恢复交付提示：`session_start`/before_agent_start 对 pending response 恢复使用包含 approved final-copy 正文的 prompt；Host 重启测试新增 before_agent_start 提示包含正文断言。
- P2 HTML5：修复显式闭合标签栈 off-by-one；`html/head/body` 支持可选结束；`<body>` 打开时隐式关闭 `<head>`；新增 reviewer 五个合法 HTML5 样例回归。
- P2 ignored 范围：response target 基线 entries 使用全树 `entryPaths:['**']`（排除 .git），范围外 ignored 写入在 finalize 校验与 complete delta 可见；finalizing 漂移测试覆盖允许路径外写入。
- 保留限制：非 Git/`**` 全树扫描成本；报告自定义 fallback；真实 Pi messageRef 回退；polish 未复审阻断；进程内重启模拟。

**验证证据**
- Run: `npm run typecheck` → PASS
- Run: `node --test tests/unit/v320-h4.test.ts` → 10 pass / 0 fail（`docs/v320/h4-evidence/h4.log`）
- Run: 全量除 `v320-invariants` → 192 pass / 0 fail（`docs/v320/h4-evidence/regression.log`）
- Run: `node --test tests/contracts/v320-invariants.test.ts` → 8 pass / 1 fail（仅 H6 epoch/revision red；`docs/v320/h4-evidence/red-baseline.log`）

**Reviewer 请重点核查**
- 上一轮 P1/P2 修复是否真实关闭：Git dirty 基线、symlink alias/dangling、严格内容一致、response 持久化 finalizing/Host 绑定与重启恢复、report 诚实回执、schema inline、HTML 可选闭合。
- baseline entries/diff 与 scope 判断是否会被初始文件/外部修改/删除/符号链接绕过。
- document 策略从 serial-sdd 改 inline 是否影响原有 complex writing/阶段/approval/final-review；H2 测试已适配，检查是否掩盖质量问题。
- parse5 校验是否真实有效（是否存在仅靠额外正则误杀/漏判；HTML 片段/doctype/可选闭合标签边界）。
- response message_end 绑定是否可能在多轮 assistant/tool 消息、失败、重复投递、无消息时误判；是否会重复正文或错误将 completed 转 blocked。
- 文件交付是否存在 tool 参数伪造、写后修改、requestedPaths 多路径/覆盖已有文件、symlink 母/末端逃逸、nonGit 下 scope 漏检。
- artifact 审稿绑定 `FINAL_COPY_UNREVIEWED` 是否会允许/阻止错误路径（simple/standard polish change、complex final-review snapshot）。
- 测试/证据是否可信、旧 baseline 调整是否弱化契约。

**产出要求**
- 只读复审（第五次复审）；按 P0/P1/P2 列出文件:行号、证据、建议；若无 P0/P1 阻断，请明确写出 `H4 ACCEPTED — OK TO ENTER H5` 并列出非阻断限制。
- 不要修改文件；不要运行完整 suite（单文件测试或只读检查可按需少量执行）。
