import { createHash } from 'node:crypto';
import { canonicalJson } from '../core/digest.ts';
import { PlaybookRegistry, digestPlaybook, validatePlaybook, type PlaybookDefinition, type Risk } from '../playbooks/schema.ts';

export type SelectionPolicy = { readonly kind: 'auto' } | { readonly kind: 'pinned'; readonly workflowId: string };

export interface DirectDefinition {
  readonly version: 1;
  readonly kind: 'direct';
  readonly id: string;
  readonly name: string;
  readonly instructions: string;
  readonly readOnly: true;
}

export interface ManagedDefinition {
  readonly version: 1;
  readonly kind: 'managed';
  readonly id: string;
  readonly name: string;
  readonly playbook: PlaybookDefinition;
  readonly variants?: Partial<Record<Risk, PlaybookDefinition>>;
}

export type RegistryDefinition = DirectDefinition | ManagedDefinition;

export type RegistrySelection =
  | { readonly kind: 'direct'; readonly definition: DirectDefinition; readonly source: 'auto' | 'pinned' | 'explicit' }
  | { readonly kind: 'managed'; readonly definition: ManagedDefinition; readonly source: 'auto' | 'pinned' | 'explicit' };

const ID = /^[a-z][a-z0-9-]{0,63}$/u;

function fail(message: string): never {
  throw new Error(`INVALID_REGISTRY: ${message}`);
}

export function validateDirect(input: DirectDefinition): DirectDefinition {
  if (input === null || typeof input !== 'object') fail('definition must be an object');
  if (input.version !== 1) fail('version must be 1');
  if (input.kind !== 'direct') fail('kind must be direct');
  if (typeof input.id !== 'string' || !ID.test(input.id)) fail('id must be lowercase kebab-case');
  if (typeof input.name !== 'string' || input.name.trim().length === 0) fail('name is required');
  if (typeof input.instructions !== 'string' || input.instructions.trim().length === 0) fail('instructions are required');
  if (input.readOnly !== true) fail('direct definitions must be read-only');
  return input;
}

export function validateManaged(input: ManagedDefinition): ManagedDefinition {
  if (input === null || typeof input !== 'object') fail('definition must be an object');
  if (input.version !== 1) fail('version must be 1');
  if (input.kind !== 'managed') fail('kind must be managed');
  if (typeof input.id !== 'string' || !ID.test(input.id)) fail('id must be lowercase kebab-case');
  if (typeof input.name !== 'string' || input.name.trim().length === 0) fail('name is required');
  validatePlaybook(input.playbook);
  for (const [risk, playbook] of Object.entries(input.variants ?? {})) {
    validatePlaybook(playbook);
    if (playbook.risk !== risk) fail(`variant ${playbook.id} risk mismatch`);
  }
  return input;
}

/** 最小 Chat Direct：默认回答不创建工程 run，也不获得工程授权。 */
export const CHAT_DIRECT: DirectDefinition = Object.freeze({
  version: 1,
  kind: 'direct',
  id: 'chat',
  name: 'Chat',
  readOnly: true,
  instructions: 'Answer the user directly. Do not create a managed workflow run or claim engineering approval. Use tools only when needed; keep the response concise.',
});

export const TRANSLATE_DIRECT: DirectDefinition = Object.freeze({
  version: 1,
  kind: 'direct',
  id: 'translate',
  name: 'Translate',
  readOnly: true,
  instructions: 'Translate the user supplied text faithfully. Preserve formatting, names, numbers and code. Do not edit files or create a managed workflow run.',
});

/**
 * Registry v2 最小实现：Direct 与 Managed 共用同一选择入口。
 * 这里不复制 Playbook registry；managed 定义直接持有已验证 Playbook。
 */
export class WorkflowRegistryV2 {
  private readonly definitions = new Map<string, RegistryDefinition>();
  private readonly playbooks: PlaybookRegistry;
  private revisionValue = 1;

  constructor(input: { playbooks?: PlaybookRegistry; directs?: readonly DirectDefinition[]; managed?: readonly ManagedDefinition[] } = {}) {
    this.playbooks = input.playbooks ?? new PlaybookRegistry();
    for (const direct of input.directs ?? [CHAT_DIRECT, TRANSLATE_DIRECT]) this.add(direct);
    for (const managed of input.managed ?? []) this.add(managed);
  }

  get revision(): number { return this.revisionValue; }

  get digest(): string {
    return createHash('sha256').update(canonicalJson({
      revision: this.revisionValue,
      definitions: [...this.definitions.values()].sort((left, right) => left.id.localeCompare(right.id)).map((definition) => ({
        id: definition.id,
        kind: definition.kind,
        ...(definition.kind === 'managed' ? { playbookDigest: digestPlaybook(definition.playbook) } : { instructions: definition.instructions, readOnly: definition.readOnly }),
      })),
    })).digest('hex');
  }

  add(definition: RegistryDefinition): void {
    const validated = definition.kind === 'direct' ? validateDirect(definition) : validateManaged(definition);
    if (this.definitions.has(validated.id)) fail(`definition already registered: ${validated.id}`);
    if (validated.kind === 'managed') {
      if (this.playbooks.get(validated.playbook.id) === undefined) this.playbooks.add(validated.playbook); else this.playbooks.replace(validated.playbook);
      for (const playbook of Object.values(validated.variants ?? {})) if (this.playbooks.get(playbook.id) === undefined) this.playbooks.add(playbook); else this.playbooks.replace(playbook);
    }
    this.definitions.set(validated.id, validated);
    this.revisionValue += 1;
  }

  replace(definition: RegistryDefinition): void {
    const validated = definition.kind === 'direct' ? validateDirect(definition) : validateManaged(definition);
    if (!this.definitions.has(validated.id)) fail(`definition not registered: ${validated.id}`);
    if (validated.kind === 'managed') {
      if (this.playbooks.get(validated.playbook.id) === undefined) this.playbooks.add(validated.playbook); else this.playbooks.replace(validated.playbook);
      for (const playbook of Object.values(validated.variants ?? {})) if (this.playbooks.get(playbook.id) === undefined) this.playbooks.add(playbook); else this.playbooks.replace(playbook);
    }
    this.definitions.set(validated.id, validated);
    this.revisionValue += 1;
  }

  get(id: string): RegistryDefinition | undefined {
    return this.definitions.get(id);
  }

  catalog(): Array<{ id: string; name: string; kind: 'direct' | 'managed' }> {
    return [...this.definitions.values()].sort((left, right) => left.id.localeCompare(right.id)).map(({ id, name, kind }) => ({ id, name, kind }));
  }

  select(input: { selection: SelectionPolicy | { kind: 'explicit'; workflowId: string }; goal?: string }): RegistrySelection {
    const selection = input.selection;
    if (selection.kind === 'pinned' || selection.kind === 'explicit') {
      const definition = this.definitions.get(selection.workflowId);
      if (definition === undefined) fail(`unknown workflow: ${selection.workflowId}`);
      return definition.kind === 'direct'
        ? { kind: 'direct', definition, source: selection.kind }
        : { kind: 'managed', definition, source: selection.kind };
    }
    const goal = (input.goal ?? '').trim();
    const id = autoWorkflowId(goal);
    const definition = this.definitions.get(id);
    if (definition === undefined) fail(`auto workflow is not registered: ${id}`);
    return definition.kind === 'direct'
      ? { kind: 'direct', definition, source: 'auto' }
      : { kind: 'managed', definition, source: 'auto' };
  }
}

/** 确定性最小路由：不增加分类模型请求；未命中工程意图时回退 Chat。 */
export function autoWorkflowId(goal: string): string {
  const text = goal.normalize('NFKC').toLowerCase();
  const spoken = text.trim().replace(/^(?:now|then|also|please|ok|okay|so|and|next|接着|继续|现在|然后|请|再)\s*[,，:：]?\s*/u, '');
  const imperative = /^(?:fix|debug|repair|resolve|address)\b|^(?:修复|修|排查|解决)/u.test(spoken);
  const engineering = /\b(?:bug|error|exception|failure|regression|crash|parser|test|code|build|repo|function|api)\b|报错|错误|失败|回归|崩溃|解析|测试|代码|编译|函数|接口/u.test(text);
  if (imperative && engineering) return 'bug-fix';
  if (/(refactor|restructure|clean\s*up|重构|整理代码|拆分模块)/u.test(text)) return 'refactoring';
  if (/(performance|benchmark|latency|throughput|optimize|优化性能|性能|基准|延迟|吞吐)/u.test(text)) return 'performance';
  if (/(write|draft|document|readme|article|blog|写作|文档|说明|撰写|方案)/u.test(text) && /^(write|draft|create|写|撰写|整理|生成)/u.test(text.trim())) return 'writing';
  if (/(investigate|research|analy[sz]e|调查|研究|分析|定位原因)/u.test(text)) return 'investigation';
  if (/(review|audit|审查|评审|复核)/u.test(text)) return 'review';
  if (/(implement|feature|add\s+support|实现.*功能|新增.*功能|添加.*功能|开发)/u.test(text)) return 'feature';
  if (/^build\b.*\b(?:parser|cli|tool|service|feature)\b/u.test(text.trim())) return 'feature';
  if (/translate|translation|翻译|i18n/u.test(text)) return 'translate';
  return 'chat';
}

/** 默认最小 managed fixture：Bug Fix 只声明 simple 变体，避免臆造未审阅的复杂路径。 */
export function bugFixFixture(): ManagedDefinition {
  return {
    version: 1,
    kind: 'managed',
    id: 'bug-fix',
    name: 'Bug Fix',
    playbook: {
      version: 1,
      id: 'bug-fix-simple',
      mode: 'coding',
      risk: 'simple',
      stages: [
        { id: 'reproduce', kind: 'skill', skill: 'systematic-debugging' },
        { id: 'implement', kind: 'task-loop', strategy: 'inline' },
        { id: 'verify', kind: 'verify', scope: 'integration' },
        { id: 'review', kind: 'review', target: 'review-input' },
        { id: 'complete', kind: 'complete' },
      ],
    },
  };
}
