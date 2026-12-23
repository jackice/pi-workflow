import path from 'node:path';
import { existsSync } from 'node:fs';
import { Journal, type JournalRecord } from './storage/journal.ts';
import { ControllerLock, LockError, type LockRecord } from './storage/controller-lock.ts';
import type { WorkflowRun } from './core/reducer.ts';

export interface DoctorReport {
  readonly runId: string;
  readonly dir: string;
  readonly ok: boolean;
  readonly issues: readonly string[];
  readonly records: number;
  readonly state?: WorkflowRun;
  readonly lock?: LockRecord;
}

/** 只读诊断：不偷锁、不重放、不改数据。 */
export function doctor(input: { agentDir: string; runId: string }): DoctorReport {
  const dir = path.join(input.agentDir, 'workflows', 'v2', 'runs', input.runId);
  const issues: string[] = [];
  let records: JournalRecord[] = [];
  let state: WorkflowRun | undefined;
  if (!existsSync(dir)) {
    return { runId: input.runId, dir, ok: false, issues: ['run directory is missing'], records: 0 };
  }
  try {
    records = new Journal(dir).replay();
    const restored = new Journal(dir).restore();
    state = restored.state as WorkflowRun | undefined;
    if (records.length === 0) issues.push('journal is empty');
  } catch (error) {
    issues.push(error instanceof Error ? `${(error as { code?: string }).code ?? 'JOURNAL'}: ${error.message}` : String(error));
  }
  let lock: LockRecord | undefined;
  try {
    lock = new ControllerLock(dir).inspect();
  } catch (error) {
    issues.push(error instanceof LockError ? `${error.code}: ${error.message}` : String(error));
  }
  return { runId: input.runId, dir, ok: issues.length === 0, issues, records: records.length, ...(state === undefined ? {} : { state }), ...(lock === undefined ? {} : { lock }) };
}
