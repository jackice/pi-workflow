import type { PlaybookDefinition, PlaybookMode, PlaybookStage, Risk } from './schema.ts';

type Family = 'investigation' | 'feature' | 'bug-fix' | 'refactoring' | 'performance' | 'review' | 'writing';

const MODE: Record<Family, PlaybookMode> = {
  investigation: 'plan',
  feature: 'coding',
  'bug-fix': 'coding',
  refactoring: 'coding',
  performance: 'coding',
  review: 'plan',
  writing: 'writing',
};

function stages(family: Family, risk: Risk): readonly PlaybookStage[] {
  if (family === 'investigation') return [
    { id: 'collect', kind: 'skill', skill: 'systematic-debugging' },
    { id: 'synthesize', kind: 'skill', skill: 'summarize' },
    { id: 'done', kind: 'complete' },
  ];
  if (family === 'review') return [
    { id: 'scope', kind: 'skill', skill: 'review-handoff' },
    { id: 'review', kind: 'review', target: 'changeset' },
    { id: 'done', kind: 'complete' },
  ];
  if (family === 'writing') {
    const base: PlaybookStage[] = [
      { id: 'draft', kind: 'artifact', skill: 'writing-plans', produces: 'draft' },
    ];
    if (risk === 'complex') base.push({ id: 'draft-review', kind: 'review', target: 'draft' }, { id: 'draft-approval', kind: 'approval', target: 'draft' });
    base.push({ id: 'check', kind: 'verify', scope: 'integration' }, { id: 'done', kind: 'complete' });
    return base;
  }
  const base: PlaybookStage[] = [];
  if (family === 'feature' || risk !== 'simple') base.push({ id: 'discover', kind: 'skill', skill: 'brainstorming' });
  if (family === 'bug-fix') base.push({ id: 'reproduce', kind: 'skill', skill: 'systematic-debugging' });
  if (family === 'refactoring') base.push({ id: 'baseline', kind: 'skill', skill: 'test-driven-development' });
  if (family === 'performance') base.push({ id: 'metrics', kind: 'skill', skill: 'systematic-debugging' }, { id: 'benchmark', kind: 'skill', skill: 'verification-before-completion' });
  if (risk === 'complex') base.push(
    { id: 'spec', kind: 'artifact', skill: 'brainstorming', produces: 'spec' },
    { id: 'spec-review', kind: 'review', target: 'spec' },
    { id: 'spec-approval', kind: 'approval', target: 'spec' },
    { id: 'plan', kind: 'artifact', skill: 'writing-plans', produces: 'plan' },
    { id: 'plan-review', kind: 'review', target: 'plan' },
    { id: 'plan-approval', kind: 'approval', target: 'plan' },
  );
  base.push({ id: 'implement', kind: 'task-loop', strategy: risk === 'simple' || risk === 'standard' ? 'inline' : 'serial-sdd' });
  base.push({ id: 'verify', kind: 'verify', scope: 'integration' });
  if (risk === 'complex') base.push({ id: 'final-review', kind: 'review', target: 'changeset' });
  base.push({ id: 'done', kind: 'complete' });
  return base;
}

export const PLAYBOOK_FAMILIES: readonly Family[] = ['investigation', 'feature', 'bug-fix', 'refactoring', 'performance', 'review', 'writing'];
export const RISK_VARIANTS: readonly Risk[] = ['simple', 'standard', 'complex'];

export function builtinPlaybook(family: Family, risk: Risk): PlaybookDefinition {
  return { version: 1, id: `${family}-${risk}`, mode: MODE[family], risk, stages: stages(family, risk) };
}

export function builtinPlaybooks(): PlaybookDefinition[] {
  return PLAYBOOK_FAMILIES.flatMap((family) => RISK_VARIANTS.map((risk) => builtinPlaybook(family, risk)));
}

export const FEATURE_STANDARD: PlaybookDefinition = builtinPlaybook('feature', 'standard');
export const PLAN_COMMAND: PlaybookDefinition = builtinPlaybook('investigation', 'standard');
