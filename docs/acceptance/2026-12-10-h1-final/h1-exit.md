# H1 Exit 汇总（候选 `004abc7`，2026-12-10）

## 候选与基线

| 项 | 值 |
|---|---|
| H1 candidate | `004abc70aed4ed9a29f8a8044f46d8271bc4ae0c` |
| 基线 | `d992029` |
| 关键修复 | `1e02366` bundle minify、`905308c` 持久化优化、`004abc7` stage Skill 资源绑定 |

## H1 任务状态

| 任务 | 状态 | 证据 |
|---|---|---|
| H1-01 RuntimePaths/protocol | PASS | 协议/路径/无副作用导入测试；packed hello |
| H1-02 delegate/getByOperation | PASS | packed delegate/getByOperation、operation receipt |
| H1-03 exact control / owner fence / 跨进程 | PASS | controls 19/19；父进程 SIGKILL 后新父进程恢复 same run |
| H1-04 generic schema/read-only delegation/input staging | **PARTIAL** | schema/只读派发通过；Facade `inputs` 仍显式 `UNAVAILABLE` |
| H1-05 packed Task/Facade/性能 | PASS | 八 action、真实模型、性能 +6.4% p95 |
| H1-06 agent digest/stage Skill/资源 | PASS | Skill 资源冻结、manifest digest、stage packed 资源断言 |

## H1-03 跨进程 crash/restart

`crash/result.json`，单测/验收结果：

| 检查 | 结果 |
|---|---|
| 父进程 SIGKILL 后 exact inspect 原 run/attempt | PASS |
| detached run 在新父进程终态为 succeeded | PASS |
| 原输出 `H1_CHILD_OK` 保留 | PASS |
| list 仅一条同一 run，无重复派发 | PASS |
| confirmCleanup -> confirmed | PASS |
| owner.release + close | PASS |

场景：父进程 RPC 持真实 detached runner，SIGKILL；新父进程用同一 session id/branch 恢复；不重跑旧 spawn。

## H1-06 stage Skill 资源

- `SKILL.md` 相对资源（`reference.md`）进入 `SkillContent.resources`，资源 bytes 参与 `contentDigest`；`agentDigest` 包含 resolved `requiredSkillManifest`。
- Facade 已提交 operation 的重放先于 Skill 重新解析：资源变化后同 operation 仍返回原 receipt；新 operation 用旧 digest 返回 `CONFLICT`。
- packed stage 断言：`childPromptContainsFixture=true`、`childPromptContainsResource=true`。
- 单测：`tests/unit/skill-resources.test.ts` + facade 资源/重放测试，随全量通过。

## 验证

| 检查 | 结果 |
|---|---|
| `tsc --noEmit` | PASS |
| subagents 全量 | 587/587 |
| packed Task 八 action | PASS |
| packed Facade controls/lost ACK | 19/19 |
| stage Skill fixture + resource | PASS |
| 真实模型 spawn | PASS，`H1_CHILD_OK` |
| 性能 p50 | 679 ms vs 644 ms，+5.43% |
| 性能 p95 | 695 ms vs 653 ms，+6.43%（<=10%） |

## H1 Exit 结论

**H1-03/H1-06 已关闭，性能已通过；完整 H1 Exit 仍不能宣称 PASS。**

唯一剩余项是 H1-04 的 Facade 只读附件 `inputs`：当前返回 `UNAVAILABLE`（按 H3 managed artifact-input 实现），而 A10 包含附件路径。已有 `input-staging` 单测/路径 guard，但没有 packed attachment 交付链。要满足完整 H1 Exit，需要补最小只读 ArtifactRef resolver/staging 并加上 packed A10，或在计划中明确将该项移出 H1；不能把 `UNAVAILABLE` 当作已通过。
