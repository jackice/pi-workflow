import { createHash } from 'node:crypto';
import { canonicalJson } from './digest.ts';

export type Risk = 'simple' | 'standard' | 'complex';
export type Delivery = 'code' | 'document' | 'report';
export type Access = 'read-only' | 'write';
export type Strategy = 'readonly' | 'inline' | 'serial-sdd';
export type OutputType = 'requirements' | 'spec' | 'plan' | 'report' | 'document' | 'review' | 'findings';
export type Requirement = 'regression' | 'equivalence' | 'benchmark' | 'independent-review' | 'dual-pass-review';
export type Target = 'response' | 'project-file';
export type WorkflowIcon = 'code' | 'bug' | 'branch' | 'gauge' | 'pen' | 'search' | 'shield' | 'workflow';
export const WORKFLOW_ICONS: readonly WorkflowIcon[] = ['code', 'bug', 'branch', 'gauge', 'pen', 'search', 'shield', 'workflow'];
export interface WorkflowUi { readonly icon: WorkflowIcon; }

const ID = /^[a-z][a-z0-9-]{0,63}$/u;
const RESERVED_ARTIFACTS = new Set(['changeset', 'review-input', 'current-goal', 'authorized-scope', 'check-manifest']);
const RISK_ORDER: readonly Risk[] = ['simple', 'standard', 'complex'];
const REQUIREMENTS: readonly Requirement[] = ['regression', 'equivalence', 'benchmark', 'independent-review', 'dual-pass-review'];
const OUTPUT_TYPES: readonly OutputType[] = ['requirements', 'spec', 'plan', 'report', 'document', 'review', 'findings'];

export class WorkflowSchemaError extends Error {
  readonly code = 'INVALID_WORKFLOW';
  constructor(message: string) { super(message); this.name = 'WorkflowSchemaError'; }
}
function fail(message: string): never { throw new WorkflowSchemaError(message); }
function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  for (const key of Object.keys(value as object)) deepFreeze((value as Record<string, unknown>)[key]);
  return Object.freeze(value);
}
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
function exactKeys(value: Record<string, unknown>, allowed: readonly string[], where: string): void {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(`${where}: unknown field ${key}`);
}
function text(value: unknown, where: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) fail(`${where}: non-empty string required`);
  return value;
}
function stringArray(value: unknown, where: string, allowEmpty = true): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || item.trim().length === 0)) fail(`${where}: string array required`);
  if (!allowEmpty && value.length === 0) fail(`${where}: must not be empty`);
  return value as string[];
}

export interface OutputRef { readonly id: string; readonly type: OutputType; }
export interface Budget { readonly maxDelegations: number; readonly maxRepairRounds: number; readonly maxParallel: number; }
interface StageBase { readonly id: string; readonly when?: 'project-output'; }
export interface AgentStage extends StageBase { readonly kind: 'agent'; readonly agent: string; readonly task: string; readonly output: OutputRef; readonly inputs?: readonly string[]; }
export interface ApprovalStage extends StageBase { readonly kind: 'approval'; readonly target: string; }
export interface TaskLoopStage extends StageBase { readonly kind: 'task-loop'; readonly agent: string; readonly reviewer?: string; readonly strategy: 'inline' | 'serial-sdd'; }
export interface VerifyStage extends StageBase { readonly kind: 'verify'; readonly scope: 'task' | 'integration'; }
export interface ReviewStage extends StageBase { readonly kind: 'review'; readonly agent: string; readonly target: string; readonly output?: OutputRef; readonly inputs?: readonly string[]; }
export interface FanoutStage extends StageBase { readonly kind: 'fanout'; readonly agents: readonly string[]; readonly tasks: readonly string[]; readonly verifier: string; readonly output: OutputRef; }
export interface CompleteStage extends StageBase { readonly kind: 'complete'; }
export type WorkflowStage = AgentStage | ApprovalStage | TaskLoopStage | VerifyStage | ReviewStage | FanoutStage | CompleteStage;
export interface VariantDefinition { readonly strategy: Strategy; readonly requires: readonly Requirement[]; readonly stages: readonly WorkflowStage[]; readonly budget?: Budget; }
export interface ManagedDefinition {
  readonly version: 3; readonly id: string; readonly name: string; readonly description: string;
  readonly execution: 'managed'; readonly access: Access; readonly delivery: Delivery;
  readonly risk: { readonly minimum: Risk }; readonly variants: Partial<Record<Risk, VariantDefinition>>;
  readonly targets?: readonly Target[];
  readonly ui?: WorkflowUi;
}
export type WorkflowDefinition = ManagedDefinition;

function parseOutput(value: unknown, where: string): OutputRef {
  if (!isRecord(value)) fail(`${where}: output object required`);
  exactKeys(value, ['id', 'type'], where);
  const id = text(value.id, `${where}.id`);
  if (!ID.test(id) || RESERVED_ARTIFACTS.has(id)) fail(`${where}.id: invalid artifact id ${id}`);
  if (!OUTPUT_TYPES.includes(value.type as OutputType)) fail(`${where}.type: invalid output type`);
  return { id, type: value.type as OutputType };
}

function parseStage(raw: unknown, where: string, variant: { strategy: Strategy; writeDocument: boolean }, prevOutputs: Set<string>, outputs: Map<string, OutputType>): WorkflowStage {
  if (!isRecord(raw)) fail(`${where}: stage object required`);
  const kind = raw.kind;
  if (typeof kind !== 'string') fail(`${where}: kind required`);
  const when = raw.when;
  if (when !== undefined && when !== 'project-output') fail(`${where}.when: only project-output is allowed`);
  if (when !== undefined && !variant.writeDocument) fail(`${where}.when: project-output only allowed for write document`);
  const id = text(raw.id, `${where}.id`);
  if (!ID.test(id)) fail(`${where}.id: invalid stage id`);
  const base = { id, ...(when === undefined ? {} : { when: 'project-output' as const }) };
  const parseInputs = (value: unknown, key: string): string[] | undefined => {
    if (value === undefined) return undefined;
    const inputs = stringArray(value, `${where}.${key}`);
    for (const input of inputs) if (!prevOutputs.has(input)) fail(`${where}.${key}: unknown or forward artifact ${input}`);
    return inputs;
  };
  const registerOutput = (output: OutputRef, key: string): void => {
    if (outputs.has(output.id)) fail(`${where}.${key}: duplicate artifact id ${output.id}`);
    outputs.set(output.id, output.type);
    prevOutputs.add(output.id);
  };
  switch (kind) {
    case 'agent': {
      exactKeys(raw, ['id', 'kind', 'agent', 'task', 'output', 'inputs', 'when'], where);
      const agent = text(raw.agent, `${where}.agent`);
      const task = text(raw.task, `${where}.task`);
      const output = parseOutput(raw.output, `${where}.output`);
      const inputs = parseInputs(raw.inputs, 'inputs');
      registerOutput(output, 'output');
      return { ...base, kind, agent, task, output, ...(inputs === undefined ? {} : { inputs }) };
    }
    case 'approval': {
      exactKeys(raw, ['id', 'kind', 'target', 'when'], where);
      const target = text(raw.target, `${where}.target`);
      if (!prevOutputs.has(target)) fail(`${where}.target: unknown or forward artifact ${target}`);
      return { ...base, kind, target };
    }
    case 'task-loop': {
      exactKeys(raw, ['id', 'kind', 'agent', 'reviewer', 'strategy', 'when'], where);
      const agent = text(raw.agent, `${where}.agent`);
      const reviewer = raw.reviewer === undefined ? undefined : text(raw.reviewer, `${where}.reviewer`);
      if (reviewer === 'main') fail(`${where}.reviewer: main cannot review`);
      if (raw.strategy !== 'inline' && raw.strategy !== 'serial-sdd') fail(`${where}.strategy: inline or serial-sdd required`);
      if (raw.strategy !== variant.strategy) fail(`${where}.strategy: must equal variant strategy`);
      return { ...base, kind, agent, ...(reviewer === undefined ? {} : { reviewer }), strategy: raw.strategy };
    }
    case 'verify': {
      exactKeys(raw, ['id', 'kind', 'scope', 'when'], where);
      if (raw.scope !== 'task' && raw.scope !== 'integration') fail(`${where}.scope: task or integration required`);
      return { ...base, kind, scope: raw.scope };
    }
    case 'review': {
      exactKeys(raw, ['id', 'kind', 'agent', 'target', 'output', 'inputs', 'when'], where);
      const agent = text(raw.agent, `${where}.agent`);
      if (agent === 'main') fail(`${where}.agent: main cannot perform independent review`);
      const target = text(raw.target, `${where}.target`);
      if (!['changeset', 'review-input'].includes(target) && !prevOutputs.has(target)) fail(`${where}.target: unknown or forward artifact ${target}`);
      const inputs = parseInputs(raw.inputs, 'inputs');
      if (raw.output === undefined) return { ...base, kind, agent, target, ...(inputs === undefined ? {} : { inputs }) };
      const output = parseOutput(raw.output, `${where}.output`);
      if (output.type !== 'review') fail(`${where}.output.type: review required`);
      registerOutput(output, 'output');
      return { ...base, kind, agent, target, output, ...(inputs === undefined ? {} : { inputs }) };
    }
    case 'fanout': {
      exactKeys(raw, ['id', 'kind', 'agents', 'tasks', 'verifier', 'output', 'when'], where);
      const agents = stringArray(raw.agents, `${where}.agents`, false);
      if (agents.length > 4 || agents.some((agent) => agent === 'main')) fail(`${where}.agents: 1..4 non-main roles required`);
      const tasks = stringArray(raw.tasks, `${where}.tasks`, false);
      if (tasks.length !== agents.length) fail(`${where}.tasks: length must equal agents`);
      const verifier = text(raw.verifier, `${where}.verifier`);
      if (verifier === 'main') fail(`${where}.verifier: main cannot verify`);
      const output = parseOutput(raw.output, `${where}.output`);
      if (output.type !== 'findings') fail(`${where}.output.type: findings required`);
      registerOutput(output, 'output');
      return { ...base, kind, agents, tasks, verifier, output };
    }
    case 'complete': {
      exactKeys(raw, ['id', 'kind', 'when'], where);
      if (when !== undefined) fail(`${where}.when: complete cannot be conditional`);
      return { ...base, kind };
    }
    default: fail(`${where}.kind: unknown stage kind ${kind}`);
  }
}

function parseVariant(raw: unknown, where: string, definition: ManagedDefinition): VariantDefinition {
  if (!isRecord(raw)) fail(`${where}: variant object required`);
  exactKeys(raw, ['strategy', 'requires', 'stages', 'budget'], where);
  if (!['readonly', 'inline', 'serial-sdd'].includes(raw.strategy as string)) fail(`${where}.strategy: invalid strategy`);
  const strategy = raw.strategy as Strategy;
  if (!Array.isArray(raw.requires)) fail(`${where}.requires: array required`);
  const requires = raw.requires.map((item) => { if (!REQUIREMENTS.includes(item as Requirement)) fail(`${where}.requires: invalid requirement`); return item as Requirement; });
  if (new Set(requires).size !== requires.length) fail(`${where}.requires: duplicate requirement`);
  if (!Array.isArray(raw.stages) || raw.stages.length === 0) fail(`${where}.stages: non-empty array required`);
  if (raw.stages.length > 32) fail(`${where}.stages: at most 32 stages`);
  const writeDocument = definition.delivery === 'document' && definition.access === 'write';
  const prevOutputs = new Set<string>();
  const outputs = new Map<string, OutputType>();
  const stageIds = new Set<string>();
  const stages: WorkflowStage[] = [];
  for (let i = 0; i < raw.stages.length; i += 1) {
    const stage = parseStage(raw.stages[i], `${where}.stages[${i}]`, { strategy, writeDocument }, prevOutputs, outputs);
    if (stageIds.has(stage.id)) fail(`${where}.stages[${i}].id: duplicate stage id ${stage.id}`);
    stageIds.add(stage.id);
    stages.push(stage);
    if (stage.kind === 'complete' && i !== raw.stages.length - 1) fail(`${where}.stages: complete must be last and unique`);
  }
  if (stages.filter((stage) => stage.kind === 'complete').length !== 1 || stages.at(-1)?.kind !== 'complete') fail(`${where}.stages: exactly one complete stage required at end`);
  if (definition.delivery === 'report' && strategy !== 'readonly') fail(`${where}.strategy: report variants must be readonly`);
  if (definition.delivery === 'document' && definition.access === 'read-only' && strategy !== 'readonly') fail(`${where}.strategy: read-only document variants must be readonly`);
  if (strategy === 'readonly' && stages.some((stage) => stage.kind === 'task-loop')) fail(`${where}.stages: readonly variant cannot contain task-loop`);
  if (definition.delivery === 'code' && definition.risk.minimum === 'complex' && strategy !== 'serial-sdd') fail(`${where}.strategy: complex code must use serial-sdd`);
  if (definition.delivery === 'code' && stages.some((stage) => stage.when !== undefined)) fail(`${where}.stages: when not allowed for code`);
  const budgetValue = raw.budget;
  let budget: Budget | undefined;
  if (budgetValue !== undefined) {
    if (!isRecord(budgetValue)) fail(`${where}.budget: object required`);
    exactKeys(budgetValue, ['maxDelegations', 'maxRepairRounds', 'maxParallel'], `${where}.budget`);
    const { maxDelegations, maxRepairRounds, maxParallel } = budgetValue;
    if (typeof maxDelegations !== 'number' || !Number.isInteger(maxDelegations) || maxDelegations < 1 || maxDelegations > 16) fail(`${where}.budget.maxDelegations: 1..16 required`);
    if (typeof maxRepairRounds !== 'number' || !Number.isInteger(maxRepairRounds) || maxRepairRounds < 0 || maxRepairRounds > 3) fail(`${where}.budget.maxRepairRounds: 0..3 required`);
    if (typeof maxParallel !== 'number' || !Number.isInteger(maxParallel) || maxParallel < 1 || maxParallel > 4) fail(`${where}.budget.maxParallel: 1..4 required`);
    budget = { maxDelegations: maxDelegations as number, maxRepairRounds: maxRepairRounds as number, maxParallel: maxParallel as number };
  }
  return { strategy, requires, stages, ...(budget === undefined ? {} : { budget }) };
}

function validateBranch(definition: ManagedDefinition, risk: Risk, variant: VariantDefinition, target?: Target): void {
  const isWriteDocument = definition.delivery === 'document' && definition.access === 'write';
  const effectiveStages = target === 'response' && isWriteDocument ? variant.stages.filter((stage) => stage.when === undefined) : variant.stages;
  const effectiveStrategy = isWriteDocument ? (target === 'response' ? 'readonly' : 'inline') : variant.strategy;
  const where = `${definition.id}/${risk}/${target ?? 'default'}`;
  const complete = effectiveStages.at(-1);
  if (effectiveStages.filter((stage) => stage.kind === 'complete').length !== 1 || complete?.kind !== 'complete') fail(`${where}: effective stages must end with one complete`);
  if (effectiveStrategy === 'readonly' && effectiveStages.some((stage) => stage.kind === 'task-loop')) fail(`${where}: readonly effective path cannot contain task-loop`);
  if (isWriteDocument && target === 'project-file' && effectiveStages.some((stage) => stage.when === undefined && stage.kind === 'task-loop')) fail(`${where}: unexpected task-loop`);
  const outputType = new Map<string, OutputType>();
  const visibleOutputs = new Set<string>();
  for (const stage of effectiveStages) {
    if (stage.kind === 'agent') {
      if (stage.inputs !== undefined) for (const input of stage.inputs) if (!visibleOutputs.has(input)) fail(`${where}: ${stage.id}.inputs references artifact unavailable after target filter: ${input}`);
      outputType.set(stage.output.id, stage.output.type);
      visibleOutputs.add(stage.output.id);
    } else if (stage.kind === 'approval') {
      if (!visibleOutputs.has(stage.target)) fail(`${where}: ${stage.id}.target references artifact unavailable after target filter: ${stage.target}`);
    } else if (stage.kind === 'review') {
      if (!['changeset', 'review-input'].includes(stage.target) && !visibleOutputs.has(stage.target)) fail(`${where}: ${stage.id}.target references artifact unavailable after target filter: ${stage.target}`);
      if (stage.inputs !== undefined) for (const input of stage.inputs) if (!visibleOutputs.has(input)) fail(`${where}: ${stage.id}.inputs references artifact unavailable after target filter: ${input}`);
      if (stage.output !== undefined) { outputType.set(stage.output.id, stage.output.type); visibleOutputs.add(stage.output.id); }
    } else if (stage.kind === 'fanout') {
      outputType.set(stage.output.id, stage.output.type); visibleOutputs.add(stage.output.id);
    }
  }
  const complex = definition.risk.minimum === 'complex' || risk === 'complex';
  const needWriteGates = definition.delivery === 'code' || (isWriteDocument && target === 'project-file');
  if (needWriteGates) {
    if (effectiveStrategy === 'readonly') fail(`${where}: write path cannot be readonly`);
    const taskLoopIndex = effectiveStages.findIndex((stage) => stage.kind === 'task-loop');
    if (taskLoopIndex < 0) fail(`${where}: task-loop required`);
    const loop = effectiveStages[taskLoopIndex] as TaskLoopStage;
    if (loop.reviewer === undefined && (definition.delivery === 'code' || risk === 'complex')) fail(`${where}: reviewer required`);
    const verifyIndex = effectiveStages.findIndex((stage, index) => index > taskLoopIndex && stage.kind === 'verify' && stage.scope === 'integration');
    if (verifyIndex < 0) fail(`${where}: integration verify after task-loop required`);
    const reviewIndex = effectiveStages.findIndex((stage, index) => index > verifyIndex && stage.kind === 'review');
    if (reviewIndex < 0 && (definition.delivery === 'code' || (isWriteDocument && complex))) fail(`${where}: independent review after integration verify required`);
    if (reviewIndex >= 0) {
      const finalReview = effectiveStages[reviewIndex] as ReviewStage;
      if ((definition.delivery === 'code' || complex) && definition.delivery === 'code') {
        if (!['changeset', 'review-input'].includes(finalReview.target)) fail(`${where}: final review must target changeset or review-input`);
      }
    }
    if (complex && definition.delivery === 'code') {
      if (effectiveStrategy !== 'serial-sdd') fail(`${where}: complex write requires serial-sdd`);
      const findOrdered = (kind: string, predicate: (stage: WorkflowStage) => boolean, after = -1) => effectiveStages.findIndex((stage, index) => index > after && stage.kind === kind && predicate(stage));
      const specIndex = findOrdered('agent', (stage) => stage.kind === 'agent' && stage.output.type === 'spec');
      if (specIndex < 0) fail(`${where}: complex requires spec agent`);
      const specId = (effectiveStages[specIndex] as AgentStage).output.id;
      const specReview = findOrdered('review', (stage) => stage.kind === 'review' && stage.target === specId, specIndex);
      const specApproval = findOrdered('approval', (stage) => stage.kind === 'approval' && stage.target === specId, specReview);
      const planIndex = findOrdered('agent', (stage) => stage.kind === 'agent' && stage.output.type === 'plan', specApproval);
      if (specReview < 0 || specApproval < 0 || planIndex < 0) fail(`${where}: complex requires spec review/approval then plan`);
      const planId = (effectiveStages[planIndex] as AgentStage).output.id;
      const planReview = findOrdered('review', (stage) => stage.kind === 'review' && stage.target === planId, planIndex);
      const planApproval = findOrdered('approval', (stage) => stage.kind === 'approval' && stage.target === planId, planReview);
      if (planReview < 0 || planApproval < 0 || planApproval >= taskLoopIndex) fail(`${where}: complex requires plan review/approval before task-loop`);
    } else if (effectiveStrategy === 'serial-sdd') {
      const planIndex = effectiveStages.findIndex((stage) => stage.kind === 'agent' && stage.output.type === 'plan');
      if (planIndex < 0 || planIndex > taskLoopIndex) fail(`${where}: serial-sdd requires plan artifact before task-loop`);
    }
  } else {
    if (isWriteDocument && target === 'response' && complex) {
      if (!effectiveStages.some((stage) => stage.kind === 'review' && stage.agent !== 'main')) fail(`${where}: complex write-document response requires independent edit review`);
    }
    if (definition.delivery === 'document' && definition.access === 'read-only' && complex) {
      if (!effectiveStages.some((stage) => stage.kind === 'review' && stage.agent !== 'main')) fail(`${where}: complex read-only document requires independent edit review`);
    }
    if (definition.delivery === 'report' && complex && variant.requires.includes('dual-pass-review')) {
      const reviews = effectiveStages.filter((stage) => stage.kind === 'review');
      if (reviews.length < 2 || !reviews.every((stage) => stage.target === reviews[0]!.target)) fail(`${where}: complex report with dual-pass-review requires two blind reviews on the same target`);
    }
  }
  // 声明式 requires 必须对任意自定义 Workflow 生效，而不是只对内置发布契约生效。
  const reviewStages = effectiveStages.filter((stage): stage is ReviewStage => stage.kind === 'review' && stage.agent !== 'main');
  for (const requirement of variant.requires) {
    if (requirement === 'independent-review') {
      if (reviewStages.length === 0) fail(`${where}: requirement independent-review requires a review stage`);
    } else if (requirement === 'dual-pass-review') {
      const counts = new Map<string, number>();
      for (const stage of reviewStages) counts.set(stage.target, (counts.get(stage.target) ?? 0) + 1);
      if (![...counts.values()].some((count) => count >= 2)) fail(`${where}: requirement dual-pass-review requires two reviews on the same target`);
    } else if (requirement === 'regression' || requirement === 'equivalence' || requirement === 'benchmark') {
      const hasLoop = effectiveStages.some((stage) => stage.kind === 'task-loop');
      const hasVerify = effectiveStages.some((stage) => stage.kind === 'verify' && stage.scope === 'integration');
      if (!hasLoop || !hasVerify) fail(`${where}: requirement ${requirement} requires task-loop and integration verify`);
    }
  }
}

const PUBLISHED_SHAPES: Readonly<Record<string, { readonly delivery: Delivery; readonly access: Access }>> = {
  'feature': { delivery: 'code', access: 'write' },
  'bug-fix': { delivery: 'code', access: 'write' },
  'refactoring': { delivery: 'code', access: 'write' },
  'performance': { delivery: 'code', access: 'write' },
  'investigation': { delivery: 'report', access: 'read-only' },
  'review': { delivery: 'report', access: 'read-only' },
  'writing': { delivery: 'document', access: 'write' },
};
const PUBLISHED_REQUIREMENTS: Readonly<Record<string, Partial<Record<Risk, readonly Requirement[]>>>> = {
  feature: { simple: ['independent-review'], standard: ['independent-review'], complex: ['independent-review'] },
  'bug-fix': { simple: ['regression', 'independent-review'], standard: ['regression', 'independent-review'], complex: ['regression', 'independent-review'] },
  refactoring: { simple: ['equivalence', 'independent-review'], standard: ['equivalence', 'independent-review'], complex: ['equivalence', 'independent-review'] },
  performance: { simple: ['benchmark', 'independent-review'], standard: ['benchmark', 'independent-review'], complex: ['benchmark', 'independent-review'] },
  investigation: { simple: [], standard: [], complex: [] },
  review: { simple: ['independent-review'], standard: ['independent-review'], complex: ['independent-review', 'dual-pass-review'] },
  writing: { simple: ['independent-review'], standard: ['independent-review'], complex: ['independent-review'] },
};
function enforcePublishedContract(definition: ManagedDefinition): void {
  const shape = PUBLISHED_SHAPES[definition.id];
  if (shape === undefined) return;
  if (definition.delivery !== shape.delivery || definition.access !== shape.access) fail(`${definition.id}: published delivery/access commitment cannot be changed`);
  const requirements = PUBLISHED_REQUIREMENTS[definition.id];
  if (requirements === undefined) return;
  for (const [risk, required] of Object.entries(requirements) as [Risk, readonly Requirement[]][]) {
    const variant = definition.variants[risk];
    if (variant === undefined) continue;
    for (const requirement of required) if (!variant.requires.includes(requirement)) fail(`${definition.id}/${risk}: published requirement ${requirement} cannot be dropped`);
  }
}

export function validateWorkflowDefinition(input: unknown): WorkflowDefinition {
  if (!isRecord(input)) fail('definition must be an object');
  if (input.version !== 3) fail('version must be 3');
  const execution = input.execution;
  if (execution === 'direct') fail('direct workflow definitions are no longer supported; use execution: managed');
  if (execution !== 'managed') fail('execution must be managed');
  exactKeys(input, ['version', 'id', 'name', 'description', 'execution', 'access', 'delivery', 'risk', 'variants', 'targets', 'ui'], 'managed');
  const id = text(input.id, 'id'); if (!ID.test(id)) fail('managed: id must be lowercase kebab-case');
  const name = text(input.name, 'name'); const description = text(input.description, 'description');
  if (input.access !== 'read-only' && input.access !== 'write') fail('managed: access must be read-only or write');
  const access = input.access as Access;
  if (!['code', 'document', 'report'].includes(input.delivery as string)) fail('managed: delivery is invalid');
  const delivery = input.delivery as Delivery;
  if (delivery === 'report' && access !== 'read-only') fail('managed: report must be read-only');
  if (delivery === 'code' && access !== 'write') fail('managed: code must be write');
  if (!isRecord(input.risk)) fail('managed: risk object required');
  exactKeys(input.risk, ['minimum'], 'managed.risk');
  if (!RISK_ORDER.includes(input.risk.minimum as Risk)) fail('managed: risk.minimum is invalid');
  const minimum = input.risk.minimum as Risk;
  let targets: Target[] | undefined;
  if (delivery === 'document') {
    if (access === 'write') {
      const rawTargets = input.targets;
      if (!Array.isArray(rawTargets) || rawTargets.length === 0 || rawTargets.some((t) => t !== 'response' && t !== 'project-file')) fail('managed: write document requires targets');
      targets = [...(rawTargets as Target[])];
      if (new Set(targets).size !== targets.length) fail('managed: duplicate targets');
      if (targets.length === 1 && targets[0] !== 'project-file') fail('managed: write document targets must be [project-file] or [response, project-file]');
      if (targets.length === 2 && !(targets.includes('response') && targets.includes('project-file'))) fail('managed: invalid write document targets');
    } else if (input.targets !== undefined) {
      if (!Array.isArray(input.targets) || input.targets.length !== 1 || input.targets[0] !== 'response') fail('managed: read-only document targets only response');
      targets = ['response'];
    }
  } else if (input.targets !== undefined) fail('managed: targets only allowed for document');
  let ui: WorkflowUi | undefined;
  if (input.ui !== undefined) {
    if (!isRecord(input.ui)) fail('managed.ui: object required');
    exactKeys(input.ui, ['icon'], 'managed.ui');
    const icon = input.ui.icon === undefined ? 'workflow' : input.ui.icon;
    if (typeof icon !== 'string' || !WORKFLOW_ICONS.includes(icon as WorkflowIcon)) fail(`managed.ui.icon: must be one of ${WORKFLOW_ICONS.join('|')}`);
    ui = { icon: icon as WorkflowIcon };
  }
  if (!isRecord(input.variants)) fail('managed: variants object required');
  const variantKeys = Object.keys(input.variants);
  for (const key of variantKeys) if (!RISK_ORDER.includes(key as Risk)) fail(`managed: unknown variant ${key}`);
  const minIndex = RISK_ORDER.indexOf(minimum);
  const variants: Partial<Record<Risk, VariantDefinition>> = {};
  for (let i = minIndex; i < RISK_ORDER.length; i += 1) {
    const risk = RISK_ORDER[i]!;
    if (!(risk in input.variants)) fail(`managed: missing required variant ${risk}`);
    if (input.variants[risk] === null || input.variants[risk] === undefined) fail(`managed: variant ${risk} must not be null`);
  }
  for (const key of variantKeys) {
    const risk = key as Risk;
    if (RISK_ORDER.indexOf(risk) < minIndex) fail(`managed: variant ${key} below minimum`);
    const variant = parseVariant((input.variants as Record<string, unknown>)[key], `managed.variants.${key}`, { version: 3, id, name, description, execution: 'managed', access, delivery, risk: { minimum }, variants: {} });
    variants[risk] = variant;
  }
  const definition: ManagedDefinition = { version: 3, id, name, description, execution: 'managed', access, delivery, risk: { minimum }, variants, ...(targets === undefined ? {} : { targets }), ...(ui === undefined ? {} : { ui }) };
  for (const risk of Object.keys(variants) as Risk[]) {
    const variant = variants[risk]!;
    if (delivery === 'document' && access === 'write' && targets?.includes('response')) validateBranch(definition, risk, variant, 'response');
    if (delivery === 'document' && access === 'write' && targets?.includes('project-file')) validateBranch(definition, risk, variant, 'project-file');
    if (!(delivery === 'document' && access === 'write')) validateBranch(definition, risk, variant);
  }
  enforcePublishedContract(definition);
  return deepFreeze(definition);
}

export function compileVariant(definition: WorkflowDefinition, risk: Risk, target?: Target): { definition: WorkflowDefinition; variant: VariantDefinition; effectiveStrategy: Strategy; stages: readonly WorkflowStage[] } {
  const variant = definition.variants[risk];
  if (variant === undefined) fail(`${definition.id}: variant ${risk} unavailable`);
  if (RISK_ORDER.indexOf(risk) < RISK_ORDER.indexOf(definition.risk.minimum)) fail(`${definition.id}: variant ${risk} below minimum`);
  if (definition.delivery === 'document' && definition.access === 'write') {
    if (target === undefined) fail(`${definition.id}: target required for write document`);
    if (!definition.targets?.includes(target)) fail(`${definition.id}: target ${target} not declared`);
  }
  if (definition.delivery !== 'document' || definition.access !== 'write') target = undefined;
  const effectiveStages = target === 'response' ? variant.stages.filter((stage) => stage.when === undefined) : variant.stages;
  const effectiveStrategy = definition.delivery === 'document' && definition.access === 'write' && target === 'project-file'
    ? 'inline'
    : (target === 'response' ? 'readonly' : variant.strategy);
  validateBranch(definition, risk, variant, target);
  return { definition, variant, effectiveStrategy, stages: effectiveStages };
}

export function digestWorkflowDefinition(definition: WorkflowDefinition): string {
  // 先深度校验防止未验证对象进入 digest。
  validateWorkflowDefinition(definition);
  return createHash('sha256').update(canonicalJson(definition)).digest('hex');
}

export function variantRequires(definition: ManagedDefinition, risk: Risk): readonly Requirement[] {
  return definition.variants[risk]?.requires ?? [];
}

export function rolesUsedByStages(stages: readonly WorkflowStage[]): string[] {
  const roles = new Set<string>();
  const add = (role: string | undefined): void => { if (role !== undefined && role !== 'main') roles.add(role); };
  for (const stage of stages) {
    if (stage.kind === 'agent' || stage.kind === 'review' || stage.kind === 'task-loop') add(stage.agent);
    if (stage.kind === 'task-loop') add(stage.reviewer);
    if (stage.kind === 'fanout') {
      for (const agent of stage.agents) add(agent);
      add(stage.verifier);
    }
  }
  return [...roles].sort();
}

export function rolesUsedByDefinition(definition: ManagedDefinition): string[] {
  const roles = new Set<string>();
  for (const variant of Object.values(definition.variants)) {
    if (variant === undefined) continue;
    for (const role of rolesUsedByStages(variant.stages)) roles.add(role);
  }
  return [...roles].sort();
}

export function missingWorkflowRoles(definition: ManagedDefinition, availableRoles: readonly string[]): string[] {
  const available = new Set(availableRoles);
  return rolesUsedByDefinition(definition).filter((role) => !available.has(role));
}
