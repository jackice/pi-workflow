import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { canonicalJson } from '../core/digest.ts';
import type { WorkflowRun } from '../core/reducer.ts';
import { atomicWriteFile } from '../storage/atomic.ts';
import { ControllerLock, LockError, type LockRecord } from '../storage/controller-lock.ts';
import { Journal, JournalError, type JournalRecord } from '../storage/journal.ts';

export type RecoveryKind = 'journal-tail' | 'checkpoint' | 'stale-lock' | 'journal-corrupt' | 'clean' | 'blocked';

export interface RecoveryReceipt {
  readonly version: 1;
  readonly runId?: string;
  readonly kind: RecoveryKind;
  readonly journalDigest: string;
  readonly lastSeq?: number;
  readonly checkpointSeq?: number;
  readonly recoveredAt: number;
  readonly reasons: readonly string[];
}

export interface RecoveryResult {
  readonly status: 'recovered' | 'clean' | 'blocked';
  readonly reasons: string[];
  readonly receipt?: RecoveryReceipt;
  readonly run?: WorkflowRun;
}

function sha(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function hashRecord(record: Omit<JournalRecord, 'hash'>): string {
  return createHash('sha256').update(canonicalJson(record)).digest('hex');
}

function recordRun(record: JournalRecord | undefined): WorkflowRun | undefined {
  const event = record?.event as { kind?: string; run?: WorkflowRun } | undefined;
  return event?.kind === 'start' || event?.kind === 'transition' ? event.run : undefined;
}

function writeReceipt(runDir: string, receipt: RecoveryReceipt): void {
  atomicWriteFile(path.join(runDir, 'recovery.json'), `${JSON.stringify(receipt, null, 2)}\n`);
}

function validateJournal(files: readonly { file: string; text: string }[]): { records: JournalRecord[]; tailTruncatable: boolean; currentStart: number; reason?: string } {
  if (files.length === 0) return { records: [], tailTruncatable: false, currentStart: 0 };
  const records: JournalRecord[] = [];
  let previous: JournalRecord | undefined;
  let currentStart = 0;
  for (let fileIndex = 0; fileIndex < files.length; fileIndex += 1) {
    const entry = files[fileIndex] as { file: string; text: string };
    if (entry.text.length === 0) continue;
    if (fileIndex === files.length - 1) currentStart = records.length;
    const trailingNewline = entry.text.endsWith('\n');
    const lines = entry.text.split('\n');
    if (trailingNewline) lines.pop();
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] as string;
      const isLast = index === lines.length - 1;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        return { records, tailTruncatable: fileIndex === files.length - 1 && isLast && !trailingNewline, currentStart, reason: `invalid JSON in ${path.basename(entry.file)}` };
      }
      const record = parsed as Partial<JournalRecord>;
      if (record === null || typeof record !== 'object' || record.v !== 1 || typeof record.hash !== 'string' || !('event' in record) || !Number.isInteger(record.seq) || (record.seq as number) < 1 || typeof record.prevHash !== 'string' || !/^[0-9a-f]{64}$/u.test(record.prevHash)) {
        return { records, tailTruncatable: false, currentStart, reason: `malformed record in ${path.basename(entry.file)}` };
      }
      const expected = hashRecord({ v: 1, seq: record.seq as number, prevHash: record.prevHash as string, event: record.event });
      if (expected !== record.hash) return { records, tailTruncatable: false, currentStart, reason: `hash mismatch at seq ${record.seq}` };
      const complete: JournalRecord = { v: 1, seq: record.seq as number, prevHash: record.prevHash as string, event: record.event, hash: record.hash };
      if (previous !== undefined && (record.seq !== previous.seq + 1 || record.prevHash !== previous.hash)) {
        return { records, tailTruncatable: false, currentStart, reason: `out of order at seq ${record.seq}` };
      }
      records.push(complete);
      previous = complete;
    }
  }
  return { records, tailTruncatable: false, currentStart };
}

/** 离线恢复：只修复可证明的半写 tail/checkpoint；中段损坏保持 blocked 且不改原文。 */
export function recoverRun(input: { runDir: string; now?: number }): RecoveryResult {
  const runDir = input.runDir;
  const journal = new Journal(runDir);
  const file = journal.file;
  const files = journal.segmentFiles().map((segment) => ({ file: segment, text: readFileSync(segment, 'utf8') }));
  const currentText = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const beforeDigest = sha(files.map((entry) => entry.text).join('\n'));
  const validated = validateJournal(files);
  const now = input.now ?? Date.now();
  const baseReceipt = { version: 1 as const, journalDigest: beforeDigest, recoveredAt: now };

  if (validated.reason !== undefined) {
    if (!validated.tailTruncatable) {
      const receipt: RecoveryReceipt = { ...baseReceipt, kind: 'journal-corrupt', reasons: [validated.reason] };
      writeReceipt(runDir, receipt);
      return { status: 'blocked', reasons: [validated.reason], receipt };
    }
    const repaired = validated.records.slice(validated.currentStart).map((record) => `${JSON.stringify(record)}\n`).join('');
    const temp = `${file}.recover.${process.pid}.tmp`;
    atomicWriteFile(temp, repaired);
    renameSync(temp, file);
    const last = validated.records.at(-1);
    const run = recordRun(last);
    if (last === undefined || run === undefined) {
      const receipt: RecoveryReceipt = { ...baseReceipt, kind: 'journal-tail', reasons: ['NO_VALID_RECORD_AFTER_TAIL_TRUNCATE'] };
      writeReceipt(runDir, receipt);
      return { status: 'blocked', reasons: ['NO_VALID_RECORD_AFTER_TAIL_TRUNCATE'], receipt };
    }
    journal.checkpoint(run);
    const receipt: RecoveryReceipt = {
      ...baseReceipt, runId: run.id, kind: 'journal-tail', lastSeq: last.seq, checkpointSeq: last.seq,
      reasons: ['JOURNAL_TAIL_TRUNCATED'],
    };
    writeReceipt(runDir, receipt);
    return { status: 'recovered', reasons: ['JOURNAL_TAIL_TRUNCATED'], receipt, run };
  }

  const records = validated.records;
  const last = records.at(-1);
  const run = recordRun(last);
  if (existsSync(journal.checkpointFile)) {
    try {
      const restored = journal.restore();
      const state = restored.state as WorkflowRun | undefined;
      const receipt: RecoveryReceipt = { ...baseReceipt, ...(state === undefined ? {} : { runId: state.id }), kind: 'clean', ...(last === undefined ? {} : { lastSeq: last.seq, checkpointSeq: last.seq }), reasons: [] };
      writeReceipt(runDir, receipt);
      return { status: 'clean', reasons: [], receipt, ...(state === undefined ? {} : { run: state }) };
    } catch (error) {
      if (!(error instanceof JournalError) || error.code !== 'JOURNAL_CHECKPOINT_MISMATCH') {
        const reason = error instanceof Error ? error.message : String(error);
        const receipt: RecoveryReceipt = { ...baseReceipt, kind: 'blocked', reasons: [reason] };
        writeReceipt(runDir, receipt);
        return { status: 'blocked', reasons: [reason], receipt };
      }
    }
  }
  if (last === undefined || run === undefined) {
    const receipt: RecoveryReceipt = { ...baseReceipt, kind: 'blocked', reasons: ['NO_RECOVERABLE_RUN'] };
    writeReceipt(runDir, receipt);
    return { status: 'blocked', reasons: ['NO_RECOVERABLE_RUN'], receipt };
  }
  journal.checkpoint(run);
  const receipt: RecoveryReceipt = {
    ...baseReceipt, runId: run.id, kind: 'checkpoint', lastSeq: last.seq, checkpointSeq: last.seq,
    reasons: ['CHECKPOINT_REBUILT'],
  };
  writeReceipt(runDir, receipt);
  return { status: 'recovered', reasons: ['CHECKPOINT_REBUILT'], receipt, run };
}

/** 仅在原 PID 已被证明死亡时清理锁；活进程/不确定一律 blocked。 */
export function recoverControllerLock(input: {
  runDir: string;
  sessionId: string;
  isProcessAlive?: (pid: number) => boolean;
  now?: number;
}): { status: 'recovered' | 'clean' | 'blocked'; reasons: string[]; record?: LockRecord } {
  const lock = new ControllerLock(input.runDir);
  let record: LockRecord | undefined;
  try {
    record = lock.inspect();
  } catch (error) {
    const reason = error instanceof LockError ? error.code : 'LOCK_UNREADABLE';
    return { status: 'blocked', reasons: [reason] };
  }
  if (record === undefined) return { status: 'clean', reasons: [] };
  if (record.sessionId !== input.sessionId && record.sessionId.length > 0) {
    // 其他 session 的锁不能由本次恢复接管。
    const alive = (input.isProcessAlive ?? ((pid) => { try { process.kill(pid, 0); return true; } catch { return false; } }))(record.pid);
    return { status: 'blocked', reasons: [alive ? 'LOCK_PROCESS_ALIVE' : 'LOCK_OWNER_MISMATCH'] };
  }
  const alive = (input.isProcessAlive ?? ((pid) => { try { process.kill(pid, 0); return true; } catch { return false; } }))(record.pid);
  if (alive) return { status: 'blocked', reasons: ['LOCK_PROCESS_ALIVE'], record };
  try { unlinkSync(lock.file); } catch (error) { return { status: 'blocked', reasons: [`LOCK_UNLINK_FAILED:${String(error)}`], record }; }
  const receipt: RecoveryReceipt = {
    version: 1, kind: 'stale-lock', journalDigest: '', recoveredAt: input.now ?? Date.now(), reasons: ['STALE_LOCK_REMOVED'],
  };
  writeReceipt(input.runDir, receipt);
  return { status: 'recovered', reasons: ['STALE_LOCK_REMOVED'], record };
}


export interface WorkflowRecoveryResult {
  readonly status: 'recovered' | 'clean' | 'blocked';
  readonly reasons: string[];
  readonly lock: { readonly status: 'recovered' | 'clean' | 'blocked'; readonly reasons: readonly string[] };
  readonly journal?: RecoveryResult;
}

/** 产品入口：先确认无 live writer，再恢复 journal，最后移除已证明死亡的锁。 */
export function recoverWorkflowRun(input: { runDir: string; sessionId?: string; isProcessAlive?: (pid: number) => boolean }): WorkflowRecoveryResult {
  const lock = new ControllerLock(input.runDir);
  let record: LockRecord | undefined;
  try {
    record = lock.inspect();
  } catch (error) {
    const reason = error instanceof LockError ? error.code : 'LOCK_UNREADABLE';
    return { status: 'blocked', reasons: [reason], lock: { status: 'blocked', reasons: [reason] } };
  }
  if (record !== undefined) {
    const alive = (input.isProcessAlive ?? ((pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } }))(record.pid);
    if (alive) return { status: 'blocked', reasons: ['LOCK_PROCESS_ALIVE'], lock: { status: 'blocked', reasons: ['LOCK_PROCESS_ALIVE'] } };
    if (input.sessionId !== undefined && record.sessionId !== input.sessionId) {
      return { status: 'blocked', reasons: ['LOCK_OWNER_MISMATCH'], lock: { status: 'blocked', reasons: ['LOCK_OWNER_MISMATCH'] } };
    }
  }
  const journal = recoverRun({ runDir: input.runDir });
  if (journal.status === 'blocked') return { status: 'blocked', reasons: journal.reasons, lock: { status: record === undefined ? 'clean' : 'blocked', reasons: [] }, journal };
  const lockResult = record === undefined
    ? { status: 'clean' as const, reasons: [] as string[] }
    : (() => {
        const recovered = recoverControllerLock({ runDir: input.runDir, sessionId: record.sessionId, ...(input.isProcessAlive === undefined ? {} : { isProcessAlive: input.isProcessAlive }) });
        return { status: recovered.status, reasons: recovered.reasons };
      })();
  const status = journal.status === 'recovered' || lockResult.status === 'recovered' ? 'recovered' : 'clean';
  const combined = {
    version: 1,
    status,
    lock: lockResult.status,
    journal: journal.status,
    journalReceipt: journal.receipt?.kind,
    reasons: [...journal.reasons, ...lockResult.reasons],
    recoveredAt: Date.now(),
  };
  atomicWriteFile(path.join(input.runDir, 'recovery.json'), `${JSON.stringify({ ...combined, kind: 'workflow', journalDigest: journal.receipt?.journalDigest ?? '' }, null, 2)}\n`);
  atomicWriteFile(path.join(input.runDir, 'recovery-workflow.json'), `${JSON.stringify(combined, null, 2)}\n`);
  return { status, reasons: combined.reasons, lock: lockResult, journal };
}
