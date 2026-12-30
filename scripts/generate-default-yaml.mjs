// Pi Workflow v3 内置 YAML 唯一事实源生成器；导入不写文件，直接执行才生成 workflows/*.yaml。
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const agent = (id, agentId, task, output, extra = {}) => ({ id, kind: 'agent', agent: agentId, task, ...extra, output });
const review = (id, agentId, target, extra = {}) => ({ id, kind: 'review', agent: agentId, target, ...extra });
const approval = (id, target, extra = {}) => ({ id, kind: 'approval', target, ...extra });
const taskLoop = (id, agentId, strategy, extra = {}) => ({ id, kind: 'task-loop', agent: agentId, strategy, ...extra });
const verify = (id, scope = 'integration', extra = {}) => ({ id, kind: 'verify', scope, ...extra });
const complete = (id = 'done', extra = {}) => ({ id, kind: 'complete', ...extra });

const featureVariants = {
  simple: {
    strategy: 'inline',
    requires: ['independent-review'],
    stages: [
      agent('discover', 'main', '澄清目标与影响', { id: 'req', type: 'requirements' }),
      taskLoop('implement', 'main', 'inline', { reviewer: 'reviewer' }),
      verify('verify'),
      review('final-review', 'reviewer', 'changeset', { inputs: ['req'] }),
      complete(),
    ],
  },
  standard: {
    strategy: 'serial-sdd',
    requires: ['independent-review'],
    stages: [
      agent('discover', 'main', '明确需求与短计划范围', { id: 'req', type: 'requirements' }),
      agent('planning', 'planner', '制定任务与检查清单', { id: 'short-plan', type: 'plan' }, { inputs: ['req'] }),
      taskLoop('implement', 'implementer', 'serial-sdd', { reviewer: 'reviewer' }),
      verify('verify'),
      review('final-review', 'reviewer', 'changeset', { inputs: ['req', 'short-plan'] }),
      complete(),
    ],
  },
  complex: {
    strategy: 'serial-sdd',
    requires: ['independent-review'],
    stages: [
      agent('discover', 'main', '澄清需求并冻结验收', { id: 'req', type: 'requirements' }),
      agent('spec', 'architect', '输出技术设计', { id: 'spec', type: 'spec' }, { inputs: ['req'] }),
      review('spec-review', 'design-reviewer', 'spec', { inputs: ['req'] }),
      approval('spec-approve', 'spec'),
      agent('plan', 'planner', '拆分可执行任务', { id: 'plan', type: 'plan' }, { inputs: ['spec'] }),
      review('plan-review', 'design-reviewer', 'plan', { inputs: ['req', 'spec'] }),
      approval('plan-approve', 'plan'),
      taskLoop('implement', 'implementer', 'serial-sdd', { reviewer: 'reviewer' }),
      verify('verify'),
      review('final-review', 'reviewer', 'changeset', { inputs: ['req', 'spec', 'plan'] }),
      complete(),
    ],
  },
};

const codingVariants = (requires, taskPrefix) => ({
  simple: {
    strategy: 'inline',
    requires: [...requires, 'independent-review'],
    stages: [
      agent('discover', 'main', taskPrefix, { id: 'req', type: 'requirements' }),
      taskLoop('implement', 'main', 'inline', { reviewer: 'reviewer' }),
      verify('verify'),
      review('final-review', 'reviewer', 'changeset', { inputs: ['req'] }),
      complete(),
    ],
  },
  standard: {
    strategy: 'serial-sdd',
    requires: [...requires, 'independent-review'],
    stages: [
      agent('discover', 'main', taskPrefix, { id: 'req', type: 'requirements' }),
      agent('planning', 'planner', '制定短计划和真实检查', { id: 'short-plan', type: 'plan' }, { inputs: ['req'] }),
      taskLoop('implement', 'implementer', 'serial-sdd', { reviewer: 'reviewer' }),
      verify('verify'),
      review('final-review', 'reviewer', 'changeset', { inputs: ['req', 'short-plan'] }),
      complete(),
    ],
  },
  complex: {
    strategy: 'serial-sdd',
    requires: [...requires, 'independent-review'],
    stages: [
      agent('discover', 'main', taskPrefix, { id: 'req', type: 'requirements' }),
      agent('spec', 'architect', '设计技术方案', { id: 'spec', type: 'spec' }, { inputs: ['req'] }),
      review('spec-review', 'design-reviewer', 'spec', { inputs: ['req'] }),
      approval('spec-approve', 'spec'),
      agent('plan', 'planner', '制定任务与检查计划', { id: 'plan', type: 'plan' }, { inputs: ['spec'] }),
      review('plan-review', 'design-reviewer', 'plan', { inputs: ['req', 'spec'] }),
      approval('plan-approve', 'plan'),
      taskLoop('implement', 'implementer', 'serial-sdd', { reviewer: 'reviewer' }),
      verify('verify'),
      review('final-review', 'reviewer', 'changeset', { inputs: ['req', 'spec', 'plan'] }),
      complete(),
    ],
  },
});

const writingVariants = {
  simple: {
    strategy: 'inline',
    requires: ['independent-review'],
    stages: [
      agent('research', 'main', '按需收集素材，记录来源与局限；无外部事实需求时明确说明 N/A', { id: 'research', type: 'report' }),
      agent('outline', 'main', '根据证据确定观点与结构', { id: 'outline', type: 'report' }, { inputs: ['research'] }),
      agent('draft', 'main', '起草并核实文档', { id: 'draft', type: 'document' }, { inputs: ['research', 'outline'] }),
      review('editorial-review', 'reviewer', 'draft', { inputs: ['research', 'outline'], output: { id: 'editorial-findings', type: 'review' } }),
      agent('polish', 'main', '根据审阅意见定稿并保留来源准确性', { id: 'final-copy', type: 'document' }, { inputs: ['draft', 'editorial-findings', 'research'] }),
      taskLoop('deliver-file', 'main', 'inline', { when: 'project-output' }),
      verify('verify'),
      review('final-review', 'editorial-reviewer', 'review-input', { inputs: ['final-copy', 'draft', 'editorial-findings'] }),
      complete('complete'),
    ],
  },
  standard: {
    strategy: 'inline',
    requires: ['independent-review'],
    budget: { maxDelegations: 4, maxRepairRounds: 2, maxParallel: 2 },
    stages: [
      agent('research', 'main', '收集研究材料并形成报告，记录来源与局限', { id: 'research', type: 'report' }),
      agent('outline', 'main', '根据研究报告形成提纲与论点', { id: 'outline', type: 'report' }, { inputs: ['research'] }),
      approval('outline-approval', 'outline'),
      agent('draft', 'main', '完成草稿并核对引用', { id: 'draft', type: 'document' }, { inputs: ['research', 'outline'] }),
      review('editorial-review', 'reviewer', 'draft', { inputs: ['research', 'outline'], output: { id: 'editorial-findings', type: 'review' } }),
      agent('polish', 'main', '根据审阅意见定稿并保留来源准确性', { id: 'final-copy', type: 'document' }, { inputs: ['draft', 'editorial-findings', 'research'] }),
      taskLoop('deliver-file', 'implementer', 'inline', { reviewer: 'editorial-reviewer', when: 'project-output' }),
      verify('verify'),
      review('final-review', 'editorial-reviewer', 'review-input', { inputs: ['final-copy', 'draft', 'editorial-findings'] }),
      complete('complete'),
    ],
  },
  complex: {
    strategy: 'serial-sdd',
    requires: ['independent-review'],
    budget: { maxDelegations: 8, maxRepairRounds: 2, maxParallel: 2 },
    stages: [
      agent('research', 'main', '收集研究材料、核实证据并记录来源与局限', { id: 'research', type: 'report' }),
      agent('outline', 'main', '基于证据确定观点、结构与论点', { id: 'outline', type: 'report' }, { inputs: ['research'] }),
      approval('outline-approval', 'outline'),
      agent('draft', 'main', '完成文章并核对引用，附研究来源', { id: 'draft', type: 'document' }, { inputs: ['research', 'outline'] }),
      review('editorial-review', 'reviewer', 'draft', { inputs: ['research', 'outline'], output: { id: 'editorial-findings', type: 'review' } }),
      agent('spec', 'architect', '设计文档落盘范围及约束', { id: 'spec', type: 'spec' }, { inputs: ['research', 'outline', 'draft', 'editorial-findings'] }),
      review('spec-review', 'design-reviewer', 'spec', { inputs: ['draft', 'editorial-findings'] }),
      approval('spec-approval', 'spec'),
      agent('plan', 'planner', '制定落盘任务及检查', { id: 'plan', type: 'plan' }, { inputs: ['spec'], when: 'project-output' }),
      review('plan-review', 'design-reviewer', 'plan', { inputs: ['spec'], when: 'project-output' }),
      approval('plan-approval', 'plan', { when: 'project-output' }),
      agent('polish', 'main', '根据审阅意见定稿并保留来源准确性', { id: 'final-copy', type: 'document' }, { inputs: ['draft', 'editorial-findings', 'research'] }),
      taskLoop('deliver-file', 'implementer', 'serial-sdd', { reviewer: 'editorial-reviewer', when: 'project-output' }),
      verify('verify'),
      review('final-review', 'editorial-reviewer', 'review-input', { inputs: ['final-copy', 'draft', 'editorial-findings'] }),
      complete('complete'),
    ],
  },
};

export const DEFAULT_WORKFLOWS = [
  {
    id: 'feature', name: 'Feature', description: '新增功能、模块或系统能力', ui: { icon: 'code' },
    execution: 'managed', access: 'write', delivery: 'code', risk: { minimum: 'simple' }, variants: featureVariants,
  },
  {
    id: 'bug-fix', name: 'Bug Fix', description: '修复缺陷与回归', ui: { icon: 'bug' },
    execution: 'managed', access: 'write', delivery: 'code', risk: { minimum: 'simple' },
    variants: codingVariants(['regression'], '复现缺陷并明确失败断言及边界'),
  },
  {
    id: 'refactoring', name: 'Refactoring', description: '改善代码结构且保持现有行为', ui: { icon: 'branch' },
    execution: 'managed', access: 'write', delivery: 'code', risk: { minimum: 'simple' },
    variants: codingVariants(['equivalence'], '核实原有行为并冻结等价性基线'),
  },
  {
    id: 'performance', name: 'Performance', description: '解决性能瓶颈并满足量化目标', ui: { icon: 'gauge' },
    execution: 'managed', access: 'write', delivery: 'code', risk: { minimum: 'simple' },
    variants: codingVariants(['benchmark'], '核实性能瓶颈并冻结指标和测量基线'),
  },
  {
    id: 'investigation', name: 'Investigation', description: '调查资料和项目事实并输出证据报告', ui: { icon: 'search' },
    execution: 'managed', access: 'read-only', delivery: 'report', risk: { minimum: 'simple' },
    variants: {
      simple: {
        strategy: 'readonly', requires: [],
        stages: [
          agent('analysis', 'main', '调查问题并提供来源', { id: 'report', type: 'report' }),
          complete(),
        ],
      },
      standard: {
        strategy: 'readonly', requires: [],
        stages: [
          agent('analysis', 'investigator', '调查证据及解释可能原因', { id: 'report', type: 'report' }),
          complete(),
        ],
      },
      complex: {
        strategy: 'readonly', requires: [],
        stages: [
          { id: 'collect', kind: 'fanout', agents: ['investigator', 'investigator'], tasks: ['审查现有实现和历史', '核对边界条件和证据'], verifier: 'evidence-verifier', output: { id: 'findings', type: 'findings' } },
          agent('synthesize', 'main', '汇总核实发现并说明覆盖', { id: 'report', type: 'report' }, { inputs: ['findings'] }),
          complete(),
        ],
      },
    },
  },
  {
    id: 'review', name: 'Engineering Review', description: '独立审查方案计划和代码', ui: { icon: 'shield' },
    execution: 'managed', access: 'read-only', delivery: 'report', risk: { minimum: 'simple' },
    variants: {
      simple: {
        strategy: 'readonly', requires: ['independent-review'],
        stages: [
          review('independent', 'reviewer', 'review-input', { output: { id: 'independent', type: 'review' } }),
          agent('report', 'main', '基于审查结果交付报告', { id: 'report', type: 'report' }, { inputs: ['independent'] }),
          complete(),
        ],
      },
      standard: {
        strategy: 'readonly', requires: ['independent-review'],
        stages: [
          agent('primary', 'main', '初步核实范围和问题', { id: 'primary', type: 'report' }),
          review('independent', 'reviewer', 'review-input', { inputs: ['primary'], output: { id: 'independent', type: 'review' } }),
          agent('reconcile', 'main', '逐项核实审查结果', { id: 'report', type: 'report' }, { inputs: ['primary', 'independent'] }),
          complete(),
        ],
      },
      complex: {
        strategy: 'readonly', requires: ['independent-review', 'dual-pass-review'],
        stages: [
          review('first', 'reviewer', 'review-input', { output: { id: 'first', type: 'review' } }),
          review('second', 'reviewer', 'review-input', { inputs: ['first'], output: { id: 'second', type: 'review' } }),
          agent('reconcile', 'main', '逐项核实两个独立审查的发现', { id: 'report', type: 'report' }, { inputs: ['first', 'second'] }),
          complete(),
        ],
      },
    },
  },
  {
    id: 'writing', name: 'Writing', description: '起草、编辑和按授权写入项目文档', ui: { icon: 'pen' },
    execution: 'managed', access: 'write', delivery: 'document', targets: ['response', 'project-file'], risk: { minimum: 'simple' },
    variants: writingVariants,
  },
];

const scalar = (value) => {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return `[${value.map(scalar).join(', ')}]`;
  if (value !== null && typeof value === 'object') {
    return `{ ${Object.entries(value).filter(([, entry]) => entry !== undefined).map(([key, entry]) => `${key}: ${scalar(entry)}`).join(', ')} }`;
  }
  return 'null';
};

const plain = (value) => typeof value === 'string'
  && value.length > 0
  && !/^[-?:,\[\]{}#&*!|>'"%@`]/u.test(value)
  && !/[:#\[\]{}"'\n]/u.test(value)
  && !['true', 'false', 'null', '~'].includes(value)
  && !/^-?(?:0|[1-9]\d*)$/u.test(value)
  ? value
  : scalar(value);

export function renderWorkflowYaml(definition) {
  const lines = [`version: 3`, `id: ${plain(definition.id)}`, `name: ${plain(definition.name)}`];
  if (definition.ui !== undefined) lines.push(`ui: ${scalar(definition.ui)}`);
  lines.push(`description: ${plain(definition.description)}`);
  lines.push(`execution: ${plain(definition.execution)}`, `access: ${plain(definition.access)}`, `delivery: ${plain(definition.delivery)}`);
  if (definition.targets !== undefined) lines.push(`targets: ${scalar(definition.targets)}`);
  lines.push(`risk: ${scalar(definition.risk)}`, 'variants:');
  for (const risk of ['simple', 'standard', 'complex']) {
    const variant = definition.variants[risk];
    if (variant === undefined) continue;
    lines.push(`  ${risk}:`, `    strategy: ${scalar(variant.strategy)}`, `    requires: ${scalar(variant.requires)}`);
    if (variant.budget !== undefined) lines.push(`    budget: ${scalar(variant.budget)}`);
    lines.push('    stages:');
    for (const stage of variant.stages) lines.push(`      - ${scalar(stage)}`);
  }
  return `${lines.join('\n')}\n`;
}

export function renderDefaultWorkflows() {
  return new Map(DEFAULT_WORKFLOWS.map((definition) => [definition.id, renderWorkflowYaml(definition)]));
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const dir = path.resolve('workflows');
  mkdirSync(dir, { recursive: true });
  for (const [id, yaml] of renderDefaultWorkflows()) writeFileSync(path.join(dir, `${id}.yaml`), yaml);
}
