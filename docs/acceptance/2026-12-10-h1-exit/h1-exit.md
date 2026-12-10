# H1 Exit 汇总（候选 `dba4739`，2026-12-10）

## 结论

**H1 Exit PASS（H1 范围）。**

候选：`dba4739068c68a1ca64159051e7c51616cfcb1e5`

| 任务 | 状态 | 关键证据 |
|---|---|---|
| H1-01 RuntimePaths/protocol | PASS | 协议/路径测试、packed hello |
| H1-02 delegate/getByOperation | PASS | packed delegate/getByOperation、operation receipt |
| H1-03 exact control / owner fence / 跨进程 | PASS | controls 19/19；父进程 SIGKILL 后新父进程恢复 same run |
| H1-04 generic schema/read-only delegation/inputs | PASS | packed A10：staging、tamper、path、replay、前后台 |
| H1-05 packed Task/Facade/性能 | PASS | 八 action、真实模型、p95 +5.14% |
| H1-06 agent digest/stage Skill/资源 | PASS | 资源 digest/staged brief、stage packed 资源断言 |

## H1-04 最小只读附件

- `DirectoryArtifactResolver` 只读取 `<agentDir>/subagents/artifacts/<ownerRef>/` 下的普通文件；owner 绑定、相对 ID、拒绝 symlink/越界、SHA-256 校验。
- `stageInputs` 复制到 Attempt 私有目录，支持受信输入根，持久 `manifest.json`（atomic/fsync）后才 admission。
- Facade `requestDigest` 绑定 `inputs`；已提交 operation 重放先于 resolver，因此附件被删/改后原 receipt 仍可重放；新 operation 用旧 digest 返回 `CONFLICT`。
- hello 声明 `readOnlyArtifactInput=true`，同时保持 `managedArtifactInput=false`（managed workspace 附件仍属 H3）。

packed A10 检查：`capability / accepted / staged / stagedContent / foreground / replaySame / tamperRejected / pathRejected / background` 全部 PASS。

## H1-03 跨进程 crash/restart

父进程持 detached run 时 SIGKILL；新父进程用同一 session/branch 恢复：
`exactInspect / runTerminal / outputPreserved / singleRun / cleanupConfirmed / ownerClosed` 全部 PASS。

## H1-06 Stage Skill 资源

- `SKILL.md` 相对资源进入 `SkillContent.resources` 与 `contentDigest`；`agentDigest` 包含 resolved `requiredSkillManifest`。
- packed stage：`childPromptContainsFixture=true`、`childPromptContainsResource=true`。
- 资源缺失/symlink/超限测试通过。

## 验证

| 检查 | 结果 |
|---|---|
| `tsc --noEmit` | PASS |
| H1 附件/协议/Facade 定向 | 57/57 |
| subagents 全量 | 589/589 |
| packed Task 八 action | PASS |
| packed controls/lost ACK | 19/19 |
| packed A10 附件 | 9/9 checks |
| stage Skill + resource | PASS |
| 真实模型 spawn | PASS，`H1_CHILD_OK` |
| 性能 p50 | 686 ms vs 643 ms，+6.69% |
| 性能 p95 | 716 ms vs 681 ms，+5.14%（<=10%） |

全量 `node --test tests/unit/*.test.ts tests/integration/*.test.ts` 通过。

## 证据

- `actions/result.json`
- `controls/result.json`
- `a10/result.json`
- `crash/result.json`
- `stage/result.json`
- `real/result.json`
- `perf/result.json`
- `scripts/`
