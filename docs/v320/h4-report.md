# Pi Workflow v3.2.0 — H4 实施报告

日期：2026-12-29  
基线：H3 提交 `37fe10b45f`（H3 独立复审 `ACCEPTED`）。  
终态：**H4 独立复审 ACCEPTED（第五轮），见 `docs/v320/h4-review.md`，可进入 H5。**  
范围：H4-1 workspace-baseline、H4-2 document task-loop/Git/red-green 解耦与阶段边界、H4-3 document-validator（parse5）、H4-4 delivery-receipt、H4-5 artifact 元数据与审稿绑定；Gate A10–A15/A18 中 H4 负责的文档/非 Git 部分。

## 1. 交付摘要

### H4-1 workspace-baseline.ts / scope.ts

- `captureGitBaseline` 支持非 Git 与 Git 逐路径 entries（存在/size/sha256/realpath）；Git status/digest 保持，文档 delta 使用 baseline entries 对比，避免将既有 dirty/untracked 误判为本次写入。
- 新增 `workspace-baseline.ts`：
  - `normalizeProjectPath` / `resolveProjectPathStrict`：拒绝绝对外部路径、`..` traversal、symlink 父/末端越界。
  - `validateFormalWritePaths`：交付路径必须在 root、allowedPaths 与 requestedPaths（若给定）内。
  - `captureFileState`、`diffWorkspaceBaseline`、`captureWorkspaceDelta`、`captureScopedFiles`。
- Engine 对非 Git document 使用文件基线差异；Code workflow 在非 Git 项目创建时拒绝 `G0_GIT_REQUIRED`，保留 manifest/red-green 要求。

### H4-2 task-loop / stage boundary 解耦

- `compileVariant`：document write `project-file` 有效策略统一为 `inline`（complex code 仍 `serial-sdd`）。
- Engine 对 document `task-loop` 进入交付步（不做假 red-green/check 要求），document 不再执行代码 check manifest/red-green/integration 检查。
- 新增 `documentBoundaryViolation`：stage enter（`deliver-file` 之前）对可观测变更做 scope 检查，提前写入最终产物返回 `PREMATURE_DELIVERY_WRITE`；scope 外变更阻断。
- complete 阶段 document 校验交付、审稿绑定与回执；Code 原路径保持不变。

### H4-3 document-validator.ts

- 新增 `validateDocumentDelivery` / `validateHtmlDocument` / `extractDocumentBody`：
  - final-copy body 必须存在；reviewedDigests 绑定最终稿（禁止未复审润色稿通过）。
  - response target 生成 response receipt，不读/不写项目文件。
  - project-file target 要求 requestedPaths；读取实际文件，检查存在/非空/UTF-8/格式/内容与 final-copy 一致性；生成文件同内容摘要。
  - HTML 使用 **parse5 8.1.1** 解析（`sourceCodeLocationInfo`、`onParseError`、明确 html/body 源位置、body 可见文本、结构/标签闭合额外校验）；禁止仅靠正则冒充完整 parser。
  - 编码非法、空文件、内容不一致、HTML 损坏、路径越界/非 scope/未请求均阻断。

### H4-4 delivery-receipt.ts

- `buildFileDeliveryReceipt`：实际读回文件并记录 path/sha256/size/format/checkerIds/readback。
- `verifyFileDeliveryReceipt`：完成前复核 hash/size，写后漂移阻断 `DELIVERY_HASH_DRIFT/DELIVERY_SIZE_DRIFT`。
- `buildResponseDeliveryReceipt` / `buildReportDeliveryReceipt`：response/report 交付回执；response 交付在 Engine 持久化为 `finalizing` + pending receipt，`recordResponseDelivery` 成功后写 `FINALIZE_RECEIPT` 才进入 `completed`；report 回执标记 artifact digest 校验（`artifactId`、`readback:false`、`deliveryStatus:'pending'`），不声称消息已送达。
- project-file complete 同时复核 verify 阶段 receipt 与当前文件一致。
- Host response 交付：`pendingResponseDeliveryRun` 从持久化 activeRun 判断待交付状态；`message_end` 绑定真实 assistant 可见消息 `messageRef` 与内容 digest（`RESPONSE_DELIVERED`），支持带 tool call 消息中的最终正文，更新 activeRun 与投影；内容不匹配或 `agent_settled` 无可见消息则 failed/blocked（`RESPONSE_DELIVERY_FAILED`）；进程重启后从 session 恢复的 `finalizing` run 继续绑定。
- complete 始终记录 `DELIVERY_RECHECKED`（previous/current digest、文件与格式、formatChanged），并在 complete 重跑校验。
- 修复上一轮复审 P1/P2：Git 基线保存逐路径 entries，文档运行按 baseline delta 排除创建前既有 dirty/untracked 文件；symlink 父/末端/dangling 检测与 canonical scope 校验；document body 与文件内容严格一致；HTML 可选闭合标签支持并保留错误结构拒绝；Host inline write 使用严格路径校验；`validateBranch` 同步 document complex project-file inline；自定义 complex document project-file 可编译。
- 二次复审 P1 修复：Host inline write 仅对 document project-file 强制 requestedPaths；symlink 递归解析链并防护 cycle/depth；entries diff 仅用于 document/nonGit，code/report 恢复 Git status + committed 路径，Git document entries 使用 tracked/untracked 非 ignored 文件并补充 allowedPaths 下 ignored 文件；所有 UTF-8 文本格式执行严格内容对账/空文件检查并校验 JSON；空 Git 仓库保持 kind git/head null。
- 二次复审 P2 修复：HTML 标签结构改用属性/RCDATA/foreign-aware 扫描（非正则栈）并保留可选闭合；`agent_settled` 失败同步投影/通知；`session_start` 对 finalizing/blocked+finalize 执行 recover 并新增真实 Host 重启交付测试；document/report complete 记录 `DELIVERY_RECHECKED`；report 对 report/document 产物要求 body，兼容无 report 产物的自定义工作流。
- 三次复审 P1 修复：documentBoundaryViolation 移除进入 task-loop 时的提前返回，polish 等前置阶段提前写 requested 文件返回 `PREMATURE_DELIVERY_WRITE`（新增 polish 回归）；recordResponseDelivery 成功前重新采集 document baseline，发现响应目标写入或 finalize 快照漂移则 blocked 并清理 finalize；Host 在 finalizing response 期间阻断副作用工具，并统一 CRLF 比较。
- 三次复审 P2 修复：HTML 扫描器支持 p/内联子节点隐式闭合、noscript 等 raw/RCDATA 与错误结构拒绝；requestedPaths 归一化（`./docs/...`）；GitBaseline 保留 entryPaths 并用于 captureWorkspaceDelta，diff 比较 realpath；recover 对 blocked+finalize pending response 恢复为 finalizing；新增 HTML5、polish、finalizing 漂移、ignored delta、symlink 替换回归。
- 四次复审 P1 修复：Host `message_end` 在存在任意非 WORKFLOW_TOOLS/READ_ONLY_TOOLS toolCall 时不 seal response delivery，保持 finalizing 并让后续 `tool_call` 命中 finalizing 副作用阻断；新增同消息正文+write toolCall 回归。恢复 finalizing response 时在 session_start/before_agent_start 使用包含 final-copy 正文的交付提示，新增重启后 prompt 断言。
- 四次复审 P2 修复：HTML 显式闭合栈 off-by-one 修复，`html/head/body` 可选结束与 `<body>` 隐式关闭 `<head>`，补充 reviewer 五类合法 HTML5 样例回归；response target 基线 entries 覆盖全树（含 ignored 范围外写入）以检测 finalizing 漂移。

### H4-5 artifact 元数据与审稿绑定

- `ArtifactRecord` 增加 producer/stageId、runId、epoch、inputDigests；storeArtifact 写入并记录 ARTIFACT 事件。
- 文档 write 在 verify 先做文件/内容验证，complete 再做 `FINAL_COPY_UNREVIEWED` 检查；simple/standard 要求 reviewed draft digest 等于 final-copy；complex 支持 final-review snapshot 绑定。
- `package.json` 增加运行时依赖 `parse5@8.1.1`（精确版本）。
- response target 阶段/完成观测到任何项目文件写入返回 `RESPONSE_TARGET_FILE_WRITE`。
- 不自动 git commit/push；保留现有用户授权语义。

## 2. 验收映射

| 验收项 | 结果 | 证据 |
|---|---|---|
| A10/A11/A12 code 回归 | PASS | 全量回归 192/192（除 H6 red）；code 非 Git 必失败；现有 feature/bug/refactor/performance 测试通过 |
| A13 Writing 自然语言 HTML | PASS（H3+H4 衔接） | H3 目标/G0 + H4 file delivery receipt；`v320-h4 matrix` |
| A14 Writing 3×2 非 Git/错误/空/坏 HTML/过期 | PASS（H4 范围） | `v320-h4` 10/10：6 分支×Git/nonGit、坏 HTML/空/过期/错误路径/提前写/未复审/response 写文件、Git dirty 基线、ignored 写入、symlink 链/dangling、Host response receipt 成功/失败/重启/带 tool 消息/finalizing 漂移/副作用工具阻断、Host code requestedPaths、polish 提前写、HTML5 隐式闭合 |
| A15 Investigation/Review/report 交付 | PASS（H4 receipt 范围） | report 回执 + 既有 investigation/review 回归 |
| A18 non-Git HTML readback | PASS | nonGit matrix + delivery receipt readback/verify |

## 3. 验证证据

- `docs/v320/h4-evidence/h4.log`：`tests/unit/v320-h4.test.ts` **10 pass / 0 fail**
- `docs/v320/h4-evidence/regression.log`：全部测试除 `v320-invariants` red **192 pass / 0 fail**
- `docs/v320/h4-evidence/typecheck.log`：exit 0
- `docs/v320/h4-evidence/red-baseline.log`：`v320-invariants.test.ts` **8 pass / 1 fail**（剩余仅 H6 epoch/revision identity）

## 4. 未完成/后续

- H4 独立复审待执行（交接包 `docs/v320/h4-review-handoff.md`）。
- H5 Task/Review/check 证据绑定、H6 epoch/revision、H7 TUI/H8 安装性能/H9 跨模型。
- 当前 H4 改动在工作树未提交（H3 已提交为 `37fe10b45f`）。
