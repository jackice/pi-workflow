# H0-07 评审处理（round 1）

Reviewer：`H0HandoffReview`（只读）。结论：P0=0；P1=2；P2=3；H0-01 有条件接受，H0-07 部分完成。

## 处理结果

| ID | 结论 | 处理 | 验证 |
|---|---|---|---|
| P1-1 | 正确 | H7 候选 commit 改为 `67729cd`；注明 `/private/tmp/h7-subagents-candidate` 是 `07d452f`/0.1.2 残留构建树 | `git show 67729cd:package.json` = 0.2.0；expected-evidence `subagentsHead=67729cd` |
| P1-2 | 正确 | 新增 §2.1 阶段证据表、§2.2 任务级状态表、§4.1 消费者清单、C fixture 哈希；manifest 增 `cItems`、`consumers` | 证据文件 SHA-256 与提交已列；`jq empty` 通过 |
| P2-1 | 正确 | 记录 `pi-subagents` 0→14 漂移；`generatedAt` 改为 refreeze，新增 `firstScanAt`/`snapshotNote` | `git status --porcelain` 14 项；清单与 manifest 一致 |
| P2-2 | 正确 | 新增 `toolRegistrationSources`：20 个安装包入口 + 9 个本地入口 SHA-256；工具名标 H0-03 | `package.json.pi.extensions` 逐包读取；本地入口 hash 计算 |
| P2-3 | 正确 | `manifest.cItems` 固定 12 项 sources/fixtures/packageIdentity；handoff §5 增哈希表 | 18 个 fixture 文件 SHA-256 实算 |

## 未反驳项

无。P1-1 的候选身份以 `expected-evidence` 为准；`/tmp` 构建树不作为身份来源。

## 仍未完成

- H0-03 宿主探针（input provenance、settle、同批写、Gate 双入口）。
- H0-05 五语言 check（Go 未安装）与真实 TUI/pi-ui resolution。
- H0-07 的角色 digest、默认 Chat 注入、same-batch guard、Stage Skill 前后台一致性。
- H0-01 的复扫与新哈希绑定（H0 Exit 前）。

## 复核命令

```bash
jq empty manifest.json
while IFS= read -r l; do echo "$l" | jq -e . >/dev/null; done < commands.jsonl
git -C pi-subagents show 67729cd:package.json | jq -r .version   # 0.2.0
git -C pi-subagents show 07d452f:package.json | jq -r .version   # 0.1.2
git -C pi-subagents status --porcelain | wc -l                   # 14 (at refreeze)
shasum -a 256 ../../.../tests/unit/host.test.ts                  # 见 manifest.cItems
```
