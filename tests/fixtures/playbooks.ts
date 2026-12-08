import type { PlaybookDefinition } from '../../src/playbooks/schema.ts';

export const gamePlaybook: PlaybookDefinition = {
  version: 1,
  id: 'feature-standard',
  mode: 'coding',
  risk: 'standard',
  stages: [
    { id: 'discover', kind: 'skill', skill: 'systematic-debugging' },
    { id: 'implement', kind: 'task-loop', strategy: 'inline' },
    { id: 'verify', kind: 'verify', scope: 'integration' },
    { id: 'done', kind: 'complete' },
  ],
};
