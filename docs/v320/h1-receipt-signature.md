# H1 实际 Pi 回执签名冻结（H1-4）

日期：2026-12-29  
来源：`docs/v320/h0/h0-06-identity-receipt.json`、`docs/v320/h0/h0-06-summary.json`（真实 Pi 1.9.1 RPC 实机证据）。  
结论：Pi RPC envelope 是可观测传输/宿主回执，不是 Workflow 业务 receipt；Workflow 业务 receipt 必须由受信适配器生成并绑定实际事件与内容 digest。

## 1. 实际观测到的 Pi RPC 字段

- 响应 envelope：`{ id, type: "response", command, success, data }`
  - `id` 由 Pi 生成，模型不能提供。
  - `get_last_assistant_text`：`data.text = "RECEIPT_TWO"`（实际 assistant 文本回执）。
  - `get_entries`：`data.entries[]` 每项有稳定 `id`、`parentId`、`timestamp`、`type`；message entry 的 `message` 含 role/content。
  - `get_messages`：`data.messages[]` 为实际对话消息；assistant message 有 `api/provider/model/usage/stopReason/timestamp`。
  - `fork`：`data = { text, cancelled }`；`clone`：`data = { cancelled }`。
  - `compact`：`data = { summary, firstKeptEntryId, tokensBefore, estimatedTokensAfter, usage, details }`（H0 实测 6485 → 2678）。
- `input` 事件（H0-06 实测）：字段为 `type,text,images,source,streamingBehavior`，**没有稳定 requestId**；因此 Host 身份不能取模型字段。
- H0-06 身份策略基线：使用 `ctx.sessionManager.getLeafId()` + session generation 形成 host identity；`session_tree` 增加 generation；同 leaf 重复事件忽略、同文本新 leaf 接受；显式 `requestId` 若存在优先，但属于宿主/适配器字段，模型不可伪造。

## 2. H1 冻结的 Workflow receipt 签名规则

1. **ApprovalReceipt**：必须绑定 `runId + epoch + stageId + artifactDigest + scopeDigest + decision + userIdentitySource`；只接受真实 Host/Gate 用户决定，拒绝/超时不生成批准回执，外部 Gate `allow_once` 不等于 Workflow G0/spec/plan 批准。
2. **ReviewerReceipt**：必须绑定 `runId + epoch + stageId + target/artifactDigest + inputsDigest + reviewerRole + reviewerAgentDigest + attempt {runId,attemptId} + fresh + reportDigest`；`reviewer` 不得为 `main`，旧 epoch/过期输入不可复用。
3. **ValidatorReceipt**：必须绑定 `runId + epoch + stageId + checkId + checkDigest + inputDigests + actualExitCode + cleanup + startedAt/endedAt + outputDigest`；`cleanup != confirmed` 或环境故障不得记为通过。
4. **DeliveryReceipt**：必须绑定 `runId + epoch + target + speckDigest + deliveryEvidence`：response 绑定真实 assistant message 回执/文本 digest；project-file 绑定真实读取的 path/size/sha256/encoding/parser checker IDs；report 绑定实际内容 digest 与验证证据。
5. **签名与持久化**：receipt digest = SHA-256(canonical JSON of typed receipt)；receipt 先 append journal（含 event 与 state hash 链），后允许推进 cursor；早到/未 journal/未知字段/错误 epoch/重放回执只记录并忽略，不得推进。
6. **传输层不冒充业务层**：Pi RPC response id、tool 参数、模型报告文本均不能单独作为业务 receipt；适配器必须验证来源、实际执行证据和内容 digest 后生成 typed receipt。

## 3. 已验证与未验证边界

- 已验证：真实 Pi RPC response envelope、entry stable id、assistant visible text、fork、clone、真实 compaction、无 input requestId。
- 未验证（保留到 H6/H7/H8）：真实终端 response 发送回执与最终 human-visible message 的唯一绑定（需要在真实 TUI/GUI 观察一次发送且不重复正文）；跨进程/断线后 receipt 重放对抗；真实 provider 下多模型 receipt 绑定；以上在 H1 只冻结规则，不宣称实现完成。

## 4. 对应测试/证据

- H0-06：`docs/v320/h0/h0-06-identity-receipt.json`、`docs/v320/h0/h0-06-summary.json`
- H1 回归：`tests/contracts/v320-h1-contract.test.ts`（legacy journal、Plan、角色、revision/epoch）
- H1 red：`tests/contracts/v320-invariants.test.ts`（epoch 字段缺失为当前旧实现缺陷）
- Manifest：`docs/v320/h1-evidence-manifest.json`（文件哈希绑定）
