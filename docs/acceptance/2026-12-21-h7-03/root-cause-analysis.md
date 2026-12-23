# H7 收敛反复迭代的根因分析与流程改进建议（2026-12-23）

## 结论

产品主执行链和大部分证据已经成立；反复迭代的主因不是单一功能无法实现，而是 **验收/证据冻结流程的设计缺陷 + 验收矩阵粒度过宽 + 审批状态模型存在历史耦合** 叠加造成的“每修一项就触发全量重跑和下一轮新发现”的循环。

## 阻塞原因（按影响排序）

1. **候选冻结与 expected-evidence 存在自引用循环**
   - 当前 `candidate/result.json` 的 `sourceCommit` 同时被用作产品源码身份、fixtures 来源和 preflight/evidence 绑定 head；而 `expected-evidence.json` 又由候选上重跑的证据生成并作为 fixtures 哈希。
   - 证据生成后 expected-evidence 必然变化，修正它又改变 git HEAD/candidate 身份，导致全部证据绑定失效；只能靠多阶段提交/手工同步或覆盖 `H9_WORKFLOW_GIT_HEAD` 绕过。
   - 这直接产生了 R-EV-09 / R-EV-12 / R-SPEC-18 反复阻断。

2. **H7-01 preflight 与“任何测试/探针变更”耦合**
   - §12.8 要求 preflight 在全部证据之前，且证据绑定候选 head；因此补一个回归测试也会改变源码提交，必须重新冻结、重跑 preflight 和整套真实模型/长任务证据（单轮约 30–60 分钟）。
   - 最新几轮的 P1/P2 很多只是“关闭条件要求再补一条负测/字段”，但代价等价于全量重跑，造成严重迭代放大。

3. **验收矩阵是自然语言宽泛条款，探针覆盖被逐轮扩展**
   - V01/V05/V13/HC 等条目包含多个子场景（中文短问答、Chat→Feature→Chat、非法路径/超限/tag、活动写切换、无 guard 等）；探针只覆盖其中一部分时，Reviewer 按计划原文逐条核对会持续发现新缺口。
   - 这是验收基线未预先冻结“可执行子项清单和 pass 判定”的问题，不是每轮实现失败。

4. **审批记录模型缺少内容寻址和原子失效约束**
   - `ApprovalStore` 以 kind 列表保存 pending/approved；G2 取 approval 依赖 `.find` 顺序，旧 manifest/旧 plan 批准可与新摘要并存；`/workflow approve` 的 pending 选择依赖依赖摘要与列表尾部。
   - 真实缺陷 R-IMPL-18（旧通过记录污染 G2）和 R-IMPL-20（plan-approval 出口不生成当前 manifest pending）都源于这个模型；仅靠补丁和测试易出现遗漏路径。

5. **Reviewer 门禁缺少“冻结清单 + 严重级阻断规则 + delta scope”**
   - 每轮四路 Reviewer 重新全量审阅，并在关闭条件中追加新的测试/证据细化要求；P2 也能导致 NOT_READY。
   - 没有约定“候选产品包冻结后，新增测试/文案/证据改进不重复触发全量真实模型重跑”，也没有固定 closure-matrix 模板。

6. **遗留代码/打包细节未被预先收敛**
   - `sdd-host`/`runSddFromConfig` 已非生产主路径，但 H3 证据要求仍要求其字段；`autoBugFix` 残留分支；`workflows/` 未进 package files，探针补注入仓库文件掩盖了打包缺陷（R-SPEC-19）。
   - 这些属于历史技术债/打包配置问题，不是引擎设计失败，但会在验收末段集中暴露。

## 是否为设计缺陷

- **产品核心设计（单一 host、reducer/Gate、Task/Review、workspace claim/lease、持久证据）不是根本缺陷；已有多轮真实模型和 packed 证据证明主链可运行。**
- 存在 **三项真实设计/实现缺陷**：
  1. 审批状态模型的内容寻址与失效生命周期不完整（需统一 ApprovalState 模型）；
  2. 证据冻结/发布身份模型自引用（需将 product candidate 与 evidence manifest 解耦）；
  3. 验收矩阵子项没有可执行冻结清单，导致口径漂移和无限补测。
- 另有可延期的工程债：finalize lease 连续窗口、autoBugFix 残留分支、collector 元数据、旧 H5 历史归档瑕疵。

## 建议的停止循环方案

1. **拆分身份**：`candidateResult` 只冻结产品 tarball/bundle/source 源码提交；`evidence-manifest` 单独版本化并记录 productDigest/evidenceHash；禁止把 expected-evidence 纳入候选提交 fixtures。
2. **固定验收子项清单**：把 A/HC/ARC/UI/V 每个条目拆成可执行子项（fixture ID、正负例、判定断言），先评审冻结；后续只允许 ADR 变更。
3. **明确门禁**：P0/P1 必须修复并独立复核；P2 走批准延期/技术债清单，不得单独让 READY 变 NOT_READY；Reviewer 只审 delta + 受影响回归，不重复全量审阅。
4. **候选产品变更与测试/证据变更分离**：若 tarball/bundle 未变化，测试/文档/证据补正走轻量 evidence manifest 更新，不触发全量真实模型重跑；只有产品 tarball/bundle 变化才重跑全量。
5. **审批模型重构（后续 H 收敛项）**：批准记录按 `(kind,targetDigest,generation)` 内容寻址；状态机在 artifact/plan/tasks 变更时原子失效旧 pending/approved；approve/advance 只读取当前有效摘要；补不变量测试。
6. **清理产品边界**：正式包移除/隔离 `autoBugFix`、非生产 `sdd-host` 证据路径；将 `workflows/` 纳入 package files；探针禁止注入仓库文件。

## 本轮之后的状态

- 当前最终冻结：product gitHead `b531c85d4b0d1ed1cf4c7be199e69048fbbb2718`；tarball `d6e2246831f4bb8559f83f85535ea3a3a0d5654bce982f540a11c83f81e26d5d`；bundle `ee5f44c779192199152fe207df16d35dbcaad821e480bb7861af85d45d60e06d`。
- 证据定稿提交 `42d18b32b6abe78c23e811a663149812e0d96953`；116 项 fixtures 与该提交树逐项 0 失配；candidate validator 110 PASS/0 FAIL/3 NOT_RUN；preflight PASS。
- 建议先按上述门禁复核这一冻结候选；若仍出现仅 P2/新测试要求，应按延期/delta 规则处理，不再无界重跑。
