import type { PlaybookDefinition } from './schema.ts';

export const FEATURE_STANDARD: PlaybookDefinition = {
  version: 1,
  id: 'feature-standard',
  mode: 'coding',
  risk: 'standard',
  stages: [
    { id: 'discover', kind: 'skill', skill: 'brainstorming' },
    { id: 'implement', kind: 'task-loop', strategy: 'inline' },
    { id: 'verify', kind: 'verify', scope: 'integration' },
    { id: 'done', kind: 'complete' },
  ],
};

export const PLAN_COMMAND: PlaybookDefinition = {
  version: 1,
  id: 'plan-command',
  mode: 'plan',
  risk: 'standard',
  stages: [
    { id: 'discover', kind: 'skill', skill: 'brainstorming' },
    { id: 'done', kind: 'complete' },
  ],
};
