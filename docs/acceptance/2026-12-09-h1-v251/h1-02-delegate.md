# H1-02 facade delegate / getByOperation（2026-12-09）

状态：H1-02 的公共 Facade 接线完成；H1-06 尚未开始。工作树未提交。

## 变更

| 文件 | 内容 |
|---|---|
| `pi-subagents/src/api/facade-v2.ts` | 新增 `delegate`、`getByOperation`；hello 增加方法、capabilities、limits；`delegate` 为变更方法 |
| `pi-subagents/tests/integration/facade.test.ts` | 新增 delegate 契约测试；使用真实 `OperationStore` 验证持久 receipt/replay |

## 行为

- `delegate` 只接受 H1 允许的 read-only 委派：`workspace`、`access:write`、`inputs` 均显式 `UNAVAILABLE`，不静默忽略。
- 请求由 `parseDelegateRequest` 严格校验（operationId UUID、batch 1..4、writer 独占、schema/inputs 限制）。
- `requestDigest` 绑定 goal/mode/tasks/access/name/schema；相同 operationId + 不同请求返回 `CONFLICT`。
- 首次调用经 `service.admitBatch` 提交 admission/operation receipt；重放直接返回原 receipt，不重新派发。
- `getByOperation` 只允许当前真实 session 的 owner；返回 `found + receipt`、`unknown`（prepared/admission 缺失）或 `proven_absent`。
- `hello` 现在返回 `delegate`/`getByOperation` 方法、`buildHello()` 的 capabilities/limits。

## 验证

| 命令 | 结果 |
|---|---|
| `node --test tests/integration/facade.test.ts` | 19/19 pass（attempt-control 落地后重跑，含新增 delegate 测试） |
| `node --test tests/unit/protocol-v2.test.ts tests/unit/admission-service.test.ts tests/unit/operation-store.test.ts tests/unit/runtime-paths.test.ts tests/integration/facade.test.ts` | 63/63 pass |
| `tsc -p tsconfig.json --noEmit` | 仅 `tests/unit/dashboard.test.ts` 的既有错误；facade 无类型错误 |

全量 `node --test tests/unit/*.test.ts tests/integration/*.test.ts` 仍有既有失败（`dashboard.test.ts`、`inspect-command.test.ts`）；相关 `src/integration/inspect-command.ts` 与测试均为用户工作树中的未提交修改，本切片未改动。`git diff` 仅包含上述两个文件。

## 未完成

- H1-06：`listAgents` 单 ID/digest、`expectedAgentDigest` admission 校验、stage Skill 绑定；通用 implementer 已加入 `builtin-agents.ts`（2/2 测试通过）。
- H1-05：packed Task 八 action 与新 Facade 候选复测。
- H1-02 的 managed workspace/artifact inputs 留到 H3；H1 只支持 read-only delegate。

## 并发工作树说明

另一路 UI H1 工作新增了 `src/integration/attempt-access.ts`、`src/integration/attempt-control.ts` 与对应测试。合并后 facade 19/19 pass，subagents 全量 437/437 pass，tsc 通过。两路对 `facade-v2.ts` 的修改仍需合并审阅后提交。
