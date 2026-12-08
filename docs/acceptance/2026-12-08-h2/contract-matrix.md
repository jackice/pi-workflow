# H2-01 Core、Playbook、Journal 与恢复

状态：完成。实现于 pi-workflow，无宿主 import；单元/契约测试 17/17。

## 交付

| 模块 | 内容 |
|---|---|
| `src/core/reducer.ts` | `WorkflowRun`/Event/Status 模型、有限 transition matrix、revision 守卫、effect intent、预算预留/准入/结算、终态不可改写 |
| `src/playbooks/schema.ts` | 线性 Playbook schema、严格校验、digest、只读 Registry；新增合法 Playbook 不改 Engine |
| `src/storage/journal.ts` | canonical JSONL + hash chain、append+fsync、checkpoint、半行/中段损坏区分 |
| `src/storage/controller-lock.ts` | 单 controller 锁、token 精确释放、旧 token 不能释放新锁 |
| `src/storage/store.ts` | journal 为事实源，transition 后 checkpoint，可重启恢复 |
| `src/doctor.ts` / `src/doctor-cli.ts` | 只读诊断 journal/checkpoint/lock；仅 `--dry-run` |
| `docs/acceptance/2026-12-08-h2/transition-matrix.json` | 有限状态矩阵产物 |

## 验收映射

| ID | H2-01 证据 | 备注 |
|---|---|---|
| A16 | store 先 journal 后 checkpoint；终态不可改写；controller lock 精确 token（unit） | approval/owner close/finalize 实际编排属 H2-02 |
| A17 | journal 半行 `JOURNAL_TAIL_CORRUPT`、中段 hash `JOURNAL_CORRUPT`、checkpoint 不匹配拒绝、doctor 只读（unit） | 离线 repair 属 H5 |
| A18 | Playbook schema/重复 ID/未知 kind/缺字段拒绝；Registry 新增不影响 Engine（unit） | YAML 文件解析与用户定义属 H4 |
| A33 | 预算 reserve/admit 幂等、超限 blocked、显式增额（unit） | 真实派发预算接线属 H2-02 |

## 验证

```bash
node --test tests/unit/*.test.ts tests/contracts/*.test.ts   # 17/17
node scripts/gen-transition-matrix.mjs
# tsc（使用 pi-subagents 提供的 typescript 与 @types/node）
/Users/jackice/dev/src/github.com/jackice/pi-subagents/node_modules/.bin/tsc -p tsconfig.json --noEmit \
  --typeRoots /Users/jackice/dev/src/github.com/jackice/pi-subagents/node_modules/@types
```

## 边界

- H2-01 不接宿主：H2-02 才实现 Host adapter、命令、workflow tool、handoff barrier、Gate activity。
- 未实现 Gate quiescence lease、命令 Plan、真实 Inline Coding、review package。
- 未推送。
