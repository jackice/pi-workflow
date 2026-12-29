# H1 真实场景矩阵（冻结）

日期：2026-12-29  
依据：实施计划 §11.2、TUI 专项 §12–13、设计 A01–A28；H1 只冻结验收场景与证据阶段，不把 H0 探针或 Engine 单测冒充最终产品验收。

| # | 真实场景（用户视角） | 冻结验收条件 | H1 当前证据 | 完成阶段 |
|---|---|---|---|---|
| R01 | `/workflow use writing` + 自然语言“基于开源项目研究并写公众号文章保存 docs/article.html”，不给显式 target，在非 Git 目录 | 自动识别 project-file；research 阶段可发现并执行合法 Skill/Bash/未知扩展；不得出现只读 Native 误报；真实 outline/draft/independent review/polish；真实文件、HTML parser 校验、交付回执；缺 skill 明确阻断 | H0-02 复现 `target=response`/旧 guard 阻断/`CHECK_MANIFEST_REQUIRED`；H0-09 非 Git baseline 失败；H1 red tests 与 V03/V11 fixture | H3/H4/H5/H8/H9 |
| R02 | Feature Simple 实际小改 + 测试 | 真实 red→green、最终 check、独立 review、G5 完成；无 check manifest/Git 不得降级通过 | H1 contract + `tests/e2e/simple.test.ts` 基线；H0-03 local provider task | H4/H5/H8 |
| R03 | Feature Complex 真实 spec/plan 双批准 + Task/TDD/独立 review/集成 | 任意 gate 拒绝/缺失不可 complete；Task lease/claim/最终证据真实绑定 | `tests/e2e/complex.test.ts` 基线；H0-03 role/task；H0-04 lease/审批 | H4/H5/H8 |
| R04 | Bug Fix reproduce/regression/失败路径 | 失败复现先于修复，回归证据绑定实际命令/输入 digest，缺证据阻断 | H1 contract + 既有 bug/quality 测试映射；H0-04 Gate deny/approval | H4/H5/H8 |
| R05 | Refactoring equivalence / Performance benchmark / Investigation report / Review 不改项目 / custom YAML+role | equivalence/benchmark 同环境真实对照；report 有取证；custom role 无 TS 改动；缺失角色阻断 | H1 contract + `tests/e2e/registry.test.ts`、`tests/contracts/agent-binding.test.ts`、`tests/contracts/v320-h1-contract.test.ts` 角色测试；H0-03 | H2/H4/H5/H8 |
| R06 | Research/Draft 后 response→file，保留有效材料并重新 G0；file→response 保留原文件；kill/restart/compaction/late callback | revision 再授权；旧 epoch 回执/租约拒绝；不伪转换旧 active run；状态可恢复且不重复副作用 | H1 contract §2/3/5/6/8；V12/V14 fixture；H0-06 fork/clone/compact；`v320-h1-contract.test.ts` legacy/epoch | H6/H8 |
| R07 | TUI 实际操作：HUD→show→select current→inspect children→真实 Host approve/deny/cancel→return；窄宽/主题/stream | 30–160 列布局、focus/current 独立、真实动作走 Host、Esc 不授权、headless 不阻塞；UI01–UI15 全部通过 | H0-07 真实 tmux widget/overlay；V01–V15 + tokens/26 snapshots + style metadata；`v320-h1-fixtures.test.ts` | H7/H8 |
| R08 | Gate 拒绝原生命令不得被 Workflow 放行；允许的 Bash/Task/unknown 工具不被 Workflow 拦截；无伪造权限 | 外部 deny 保持、Managed 原生能力保留、lease 竞争阻断、真实用户审批 | H0-02 guard 缺陷；H0-03 local Task；H0-04 TUI approve/deny + lease；H1 red N02 tests | H3/H5/H8 |
| R09 | 负向/性能：网络/timeout/quota、缺 role/Skill/file、非法 YAML/路径、overbudget、review reject、假 receipt、wrong digest、重复 finalize、崩溃恢复、UI teardown | 失败可解释且不误 complete；原 `performance-budget.json` 阈值保持；新增 v320 阈值不得放宽 | H0-01 benchmark；`docs/v320/performance-budget-v320.json`；H0-09/H0-04 负测；H1 red tests | H4–H9 |

## UI01–UI15 映射（与 TUI 专项 §12 一致）

- UI01 V01/V02 Native/pending；UI02 V03 宽度矩阵；UI03 全部状态 glyph/tone/ASCII；UI04 V07 focus/current；UI05 V08/V09 task/fanout；UI06 V04/V05 approval；UI07 V06/V10 error/repair；UI08 V11/V12/V14 revision；UI09 V07–V14 inspector/actions；UI10 极窄/极端高度；UI11 多扩展共装；UI12 V15 headless；UI13 真实主题/字体；UI14 stream/performance/100 cycles；UI15 独立视觉审核与真实截图/recording。

## 冻结规则

1. 上表是验收分母，不因阶段实现或 fixture 变化而静默删减；任何范围调整需 ADR + 独立复审。
2. H0 探针只能证明接缝/旧缺陷；H1 red 只能证明缺陷复现；两者都不能替代对应 H3–H9 产品证据。
3. 某阶段缺证只能标记 UNTESTED/BLOCKED，不得把未测项写成 PASS。
