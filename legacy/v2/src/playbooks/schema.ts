import { createHash } from 'node:crypto';
import { canonicalJson } from '../core/digest.ts';

/** YAML v1 的线性 Playbook 结构（H2-01）；YAML 文件解析在 H4，本模块只接受已验证对象。 */
export type PlaybookMode = 'coding' | 'writing' | 'plan';
export type Risk = 'simple' | 'standard' | 'complex';

export interface SkillStage {
  readonly id: string;
  readonly kind: 'skill';
  readonly skill: string;
}
export interface ArtifactStage {
  readonly id: string;
  readonly kind: 'artifact';
  readonly skill: string;
  readonly produces: string;
}
export interface ReviewStage {
  readonly id: string;
  readonly kind: 'review';
  readonly target: string;
}
export interface ApprovalStage {
  readonly id: string;
  readonly kind: 'approval';
  readonly target: string;
}
export interface TaskLoopStage {
  readonly id: string;
  readonly kind: 'task-loop';
  readonly strategy: 'inline' | 'serial-sdd';
}
export interface VerifyStage {
  readonly id: string;
  readonly kind: 'verify';
  readonly scope: 'task' | 'integration';
}
export interface CompleteStage {
  readonly id: string;
  readonly kind: 'complete';
}

export type PlaybookStage = SkillStage | ArtifactStage | ReviewStage | ApprovalStage | TaskLoopStage | VerifyStage | CompleteStage;

export interface PlaybookDefinition {
  readonly version: 1;
  readonly id: string;
  readonly mode: PlaybookMode;
  readonly risk: Risk;
  readonly stages: readonly PlaybookStage[];
}

const MODES: readonly string[] = ['coding', 'writing', 'plan'];
const RISKS: readonly string[] = ['simple', 'standard', 'complex'];
const ID = /^[a-z][a-z0-9-]{0,63}$/;

function fail(message: string): never {
  throw new Error(`INVALID_PLAYBOOK: ${message}`);
}

export function validatePlaybook(input: PlaybookDefinition): PlaybookDefinition {
  if (input === null || typeof input !== 'object') fail('definition must be an object');
  for (const key of Object.keys(input as unknown as Record<string, unknown>)) {
    if (!['version', 'id', 'mode', 'risk', 'stages'].includes(key)) fail(`unknown field: ${key}`);
  }
  if (input.version !== 1) fail('version must be 1');
  if (typeof input.id !== 'string' || !ID.test(input.id)) fail('id must be lowercase kebab-case');
  if (!MODES.includes(input.mode)) fail('mode is invalid');
  if (!RISKS.includes(input.risk)) fail('risk is invalid');
  if (!Array.isArray(input.stages) || input.stages.length === 0) fail('stages must be non-empty');
  if (input.stages.length > 32) fail('stages must be at most 32');
  const ids = new Set<string>();
  for (const stage of input.stages) {
    if (stage === null || typeof stage !== 'object') fail('stage must be an object');
    for (const key of Object.keys(stage as unknown as Record<string, unknown>)) {
      if (!['id', 'kind', 'skill', 'produces', 'target', 'strategy', 'scope'].includes(key)) fail(`stage unknown field: ${key}`);
    }
    if (typeof stage.id !== 'string' || !ID.test(stage.id)) fail('stage id must be lowercase kebab-case');
    if (ids.has(stage.id)) fail(`duplicate stage id: ${stage.id}`);
    ids.add(stage.id);
    switch (stage.kind) {
      case 'skill':
      case 'artifact':
        if (typeof stage.skill !== 'string' || stage.skill.length === 0) fail(`stage ${stage.id} requires skill`);
        if (stage.kind === 'artifact' && (typeof stage.produces !== 'string' || stage.produces.length === 0)) fail(`stage ${stage.id} requires produces`);
        break;
      case 'review':
      case 'approval':
        if (typeof stage.target !== 'string' || stage.target.length === 0) fail(`stage ${stage.id} requires target`);
        break;
      case 'task-loop':
        if (stage.strategy !== 'inline' && stage.strategy !== 'serial-sdd') fail(`stage ${stage.id} strategy is invalid`);
        break;
      case 'verify':
        if (stage.scope !== 'task' && stage.scope !== 'integration') fail(`stage ${stage.id} scope is invalid`);
        break;
      case 'complete':
        break;
      default:
        fail(`stage ${stage.id} kind is invalid`);
    }
  }
  if (input.stages.at(-1)?.kind !== 'complete') fail('last stage must be complete');
  return input;
}

export function digestPlaybook(input: PlaybookDefinition): string {
  return createHash('sha256').update(canonicalJson(input)).digest('hex');
}

export class PlaybookRegistry {
  private readonly playbooks = new Map<string, PlaybookDefinition>();

  constructor(initial: readonly PlaybookDefinition[] = []) {
    for (const playbook of initial) this.add(playbook);
  }

  add(playbook: PlaybookDefinition): void {
    const validated = validatePlaybook(playbook);
    if (this.playbooks.has(validated.id)) throw new Error(`playbook already registered: ${validated.id}`);
    this.playbooks.set(validated.id, validated);
  }

  replace(playbook: PlaybookDefinition): void {
    const validated = validatePlaybook(playbook);
    if (!this.playbooks.has(validated.id)) throw new Error(`playbook not registered: ${validated.id}`);
    this.playbooks.set(validated.id, validated);
  }

  get(id: string): PlaybookDefinition | undefined {
    return this.playbooks.get(id);
  }

  list(): PlaybookDefinition[] {
    return [...this.playbooks.values()];
  }

  selectVariant(input: { mode: PlaybookMode; playbook: string; risk: Risk }): PlaybookDefinition {
    const playbook = this.playbooks.get(`${input.playbook}-${input.risk}`);
    if (playbook === undefined) throw new Error(`playbook not found: ${input.playbook}-${input.risk}`);
    if (playbook.mode !== input.mode) throw new Error(`playbook ${playbook.id} belongs to mode ${playbook.mode}`);
    return playbook;
  }

  select(input: { mode: PlaybookMode; playbookId: string; risk: Risk }): PlaybookDefinition {
    const playbook = this.playbooks.get(input.playbookId);
    if (playbook === undefined) throw new Error(`playbook not found: ${input.playbookId}`);
    if (playbook.mode !== input.mode) throw new Error(`playbook ${playbook.id} belongs to mode ${playbook.mode}`);
    const order: readonly Risk[] = ['simple', 'standard', 'complex'];
    if (order.indexOf(playbook.risk) > order.indexOf(input.risk)) throw new Error(`playbook ${playbook.id} requires risk ${playbook.risk}`);
    return playbook;
  }
}
