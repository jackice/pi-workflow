# Pi Workflow v3.2.0 — H3 独立复审记录

日期：2026-12-29  
复审者：OMP `reviewer`（只读，多轮复审）  
最终结论：**H3 ACCEPTED — OK TO ENTER H4**（无 P0、无 P1 阻断项）

## 复审范围

- 依据：`../dotfiles/docs/pi-workflow/pi-workflow-v3.2.0-declarative-quality-harness-implementation-plan.md` §6 H3、§11 Gate A01–A06/A09/A13；Design §4.1/§5/§11；`docs/v320/contract.md`。
- 实现：`src/workflow/target.ts`、`capabilities.ts`、`host.ts`、`engine.ts`、相关测试、`scripts/v320-h3.mjs` 与 `docs/v320/h3-evidence/*`。
- 交接包：`docs/v320/h3-review-handoff.md`；实现报告：`docs/v320/h3-report.md`。

## 复审轮次与关闭情况

| 轮次 | 结论 | P1/P2 问题 | 处理 |
|---|---|---|---|
| 首轮 | NOT ACCEPTED | 4 P1 + 5 P2 | 修复 pinned 失败门禁、模型 target/goal 覆盖、preauth 路径逃逸/代码路径覆盖、target 保存/解释/否定/Unicode 缺口、Auto 只读与 save 混合、blocked-native |
| 第二轮 | NOT ACCEPTED | 2 P1 + 3 P2 | 重写交付语境路径解析、解释优先不吞保存子句、中文问句前缀、Auto saveIntent、`/workflow target` 生命周期/clear |
| 第三轮 | NOT ACCEPTED | 2 P1 + 2 P2 | 路径识别按交付语境而非任意 Name.ext/A/B；中文标点问句；Unicode 裸文件名/无扩展路径；中文解释输入路径过滤 |
| 第四轮 | NOT ACCEPTED | 1 P1 + 1 P2 + 遗留状态 | 移除英文独立 to/into/as/at 触发与中文泛化“写…到”；支持 `in`/`create a file`/`写进`；移除 `selectedTargetPath` |
| 第五轮 | NOT ACCEPTED | 2 P1 + 1 P2 | code 路径提取与 Host 弱候选 fallback 防 preauth 绕过；移除写作对象封闭词表；支持 new file/in the file/保存在/写入文件 等 |
| 第六轮 | NOT ACCEPTED | 1 P1 + 2 P2 | 纳入 `draft/generate/produce/put`、中文 `起草/产出`；候选保留全部出现位置；任意小写相对 slash 路径与常见无扩展文件名 |
| 第七轮 | **ACCEPTED** | 0 P0 / 0 P1；3 项非阻断 P2 | 进入 H4 |

## 最终验证证据（第七轮复审核对）

- `docs/v320/h3-evidence/h3.log`：`v320-h3.test.ts` **17 pass / 0 fail**
- `docs/v320/h3-evidence/contracts.log`：contracts（不含 red baseline）**39 pass / 0 fail**
- `docs/v320/h3-evidence/unit.log`：unit **33 pass / 0 fail**
- `docs/v320/h3-evidence/regression.log`：全部测试除 `v320-invariants` red baseline **182 pass / 0 fail**
- `docs/v320/h3-evidence/typecheck.log`：exit 0
- `docs/v320/h3-evidence/red-baseline.log`：`v320-invariants.test.ts` **6 pass / 3 fail**（H4/H6 预期）
- `docs/v320/h3-evidence/real-probe.json`：真实 Pi CLI RPC 探针 10/10 断言 PASS，所有场景 errors 为空；Native 100 请求无扩展 20528ms / 安装扩展 20940ms，均 0 run、100/100 成功；writing 自然语言 HTML 进入 project-file 并生成 G0 receipt/planDigest；Bash 与未知扩展工具真实执行；active follow-up 单 run；pin/Auto/Plan 通过。

## 非阻断 P2（留给 H4+）

1. 英语写作同义词 `compose|prepare|make` 尚未纳入交付语境；带明确路径时仍可能返回 `response`（核心保存/写到/生成/draft/produce 等已覆盖）。
2. 无扩展 slash 路径含大写段（如 `Drafts/note`、`docs/README`）仍按澄清处理，属于安全澄清而非静默错误目标。
3. 未列入静态表的无扩展文件名（如 `BUILD`/`Taskfile`/`Caddyfile`）在弱 fallback 中可能缺席 requestedPaths；建议 H4/H5 增加基于 project root 的存在性候选检查。

## 其他非阻断限制

- Native 探针“无扩展”对照仍加载 H0 probe driver；Native 无注入字段依赖 driver 监听顺序，报告已限定表述，并结合 H0-02/v320-invariants/真实 0 run 证据。
- 外部 gate deny 沿用 H0-04 真实证据；H3 未修改 Gate。
- `v320-invariants` 剩余 3 项 red 属 H4/H6 预期。
