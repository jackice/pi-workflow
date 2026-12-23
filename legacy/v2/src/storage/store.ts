import { Journal } from './journal.ts';
import type { Effect, WorkflowEvent, WorkflowRun } from '../core/reducer.ts';
import { reduce } from '../core/reducer.ts';

export interface WorkflowStoreSnapshot {
  readonly run: WorkflowRun;
  readonly effects: readonly Effect[];
}

/** Journal 为事实源；checkpoint 只做快速恢复。每次 transition 先 fsync journal，再写 checkpoint。 */
export class WorkflowStore {
  readonly dir: string;
  readonly journal: Journal;

  constructor(dir: string) {
    this.dir = dir;
    this.journal = new Journal(dir);
  }

  start(run: WorkflowRun): void {
    this.journal.append({ kind: 'start', run });
    this.journal.checkpoint(run);
  }

  apply(event: WorkflowEvent): WorkflowStoreSnapshot {
    const current = this.load();
    if (current === undefined) throw new Error('workflow has not started');
    const result = reduce(current, event);
    this.journal.append({ kind: 'transition', event, run: result.run });
    this.journal.checkpoint(result.run);
    return { run: result.run, effects: result.effects };
  }

  load(): WorkflowRun | undefined {
    const restored = this.journal.restore();
    if (restored.state !== undefined) return restored.state as WorkflowRun;
    for (let index = restored.records.length - 1; index >= 0; index -= 1) {
      const event = restored.records[index]?.event as { kind?: string; run?: WorkflowRun } | undefined;
      if ((event?.kind === 'start' || event?.kind === 'transition') && event.run !== undefined) return event.run;
    }
    return undefined;
  }
}
