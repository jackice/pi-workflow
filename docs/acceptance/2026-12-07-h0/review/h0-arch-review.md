# H0-06 独立架构审查与处置

审查者：H0ReviewFast（reviewer agent，只读）｜日期：2026-12-07
基线：plan v2.4 §0.2/§8.5/§9.2.1/§11.2/§12.1/§12.5

## 原结论

技术可行性成立；无 P0。两条 P1 必须先修：A30/A32 production 阶段映射错误；HC01/HC10 引用证据 hash 为 null。另有 settle 负例缺证据（P2）。

## 处置

| 发现 | 级别 | 处置 | 证据 |
|---|---|---|---|
| A30/A32 production `requiredAt` 应为 H7-04，不能按 H6-03/H7-03 计入 preflight/candidate | P1 | 已修改生成器：production 行独立 `requiredAt=H7-04`、空证据、NOT_RUN | `scripts/h0-expected-evidence.mjs`；`expected-evidence.json` A30/A32 两行 |
| HC01/HC10 证据 hash 为 null | P1 | 已改为读取失败直接抛错；重新生成后全部非空 | `expected-evidence.json` HC01/HC10 |
| “仅 continue:true 被拒绝”缺原始证据 | P2 | 新增 `settle-continue-invalid` 探针，捕获宿主 stderr 与 provider 次数 | `probes/settle-continue-invalid/` |
| Gate 无 guard 回退仅由行为推断 | 说明 | 文案降级为“代码+行为推断”，并补充 operations 接管证据 | `contract-matrix.md` §1；`probes/user-bash-fallthrough|user-bash-operations-intercept` |
| HC feasibility/product 未拆条、缺 fixture/owner/type | P1（建议） | 增加 HC01/04/06/10 product 行（NOT_RUN）；每行补 owner/fixture/evidenceType | `expected-evidence.json` |

## 复核

修正后请审查者复核上述 A30/A32、hash、settle 负例三项；复核结论记录于本节末尾。

复核结论（2026-12-07）：通过，无 P0/P1 遗留。审查者确认 A30/A32 阶段映射、HC01/HC10 非空 hash、settle-continue-invalid 负例（providerCalls=1、rejected=true、events 仅 1 次 provider_call）均符合要求。
