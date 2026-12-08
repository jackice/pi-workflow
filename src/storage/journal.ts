import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { canonicalJson } from '../core/digest.ts';

export type JournalErrorCode = 'JOURNAL_CORRUPT' | 'JOURNAL_TAIL_CORRUPT' | 'JOURNAL_CHECKPOINT_MISMATCH';

export class JournalError extends Error {
  readonly code: JournalErrorCode;

  constructor(code: JournalErrorCode, message: string) {
    super(message);
    this.name = 'JournalError';
    this.code = code;
  }
}

export interface JournalRecord {
  readonly v: 1;
  readonly seq: number;
  readonly prevHash: string;
  readonly event: unknown;
  readonly hash: string;
}

export interface CheckpointRecord {
  readonly v: 1;
  readonly lastSeq: number;
  readonly lastHash: string;
  readonly state: unknown;
}

function fsyncDir(dir: string): void {
  const fd = openSync(dir, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function hashRecord(record: Omit<JournalRecord, 'hash'>): string {
  return createHash('sha256').update(canonicalJson(record)).digest('hex');
}

export class Journal {
  readonly dir: string;
  readonly file: string;
  readonly checkpointFile: string;
  private last: { seq: number; hash: string } | undefined;

  constructor(dir: string) {
    this.dir = dir;
    this.file = path.join(dir, 'events.jsonl');
    this.checkpointFile = path.join(dir, 'state.json');
  }

  append(event: unknown): JournalRecord {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    if (this.last === undefined) {
      const records = this.replay();
      this.last = records.at(-1) === undefined ? { seq: 0, hash: '0'.repeat(64) } : { seq: records.at(-1)?.seq as number, hash: records.at(-1)?.hash as string };
    }
    const body: Omit<JournalRecord, 'hash'> = { v: 1, seq: this.last.seq + 1, prevHash: this.last.hash, event };
    const record: JournalRecord = { ...body, hash: hashRecord(body) };
    const fd = openSync(this.file, 'a', 0o600);
    try {
      writeSync(fd, `${JSON.stringify(record)}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    fsyncDir(this.dir);
    this.last = { seq: record.seq, hash: record.hash };
    return record;
  }

  replay(): JournalRecord[] {
    if (!existsSync(this.file)) return [];
    const text = readFileSync(this.file, 'utf8');
    if (text.length === 0) return [];
    const trailingNewline = text.endsWith('\n');
    const lines = text.split('\n');
    if (trailingNewline) lines.pop();
    const records: JournalRecord[] = [];
    let prevHash = '0'.repeat(64);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] as string;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        if (!trailingNewline && index === lines.length - 1) throw new JournalError('JOURNAL_TAIL_CORRUPT', `half-written journal tail at seq ${index + 1}`);
        throw new JournalError('JOURNAL_CORRUPT', `invalid JSON at seq ${index + 1}`);
      }
      if (parsed === null || typeof parsed !== 'object') throw new JournalError('JOURNAL_CORRUPT', `journal record ${index + 1} is not an object`);
      const record = parsed as Partial<JournalRecord>;
      if (record.v !== 1 || record.seq !== index + 1 || record.prevHash !== prevHash || typeof record.hash !== 'string' || !('event' in record)) {
        throw new JournalError('JOURNAL_CORRUPT', `journal record ${index + 1} is malformed or out of order`);
      }
      const expected = hashRecord({ v: 1, seq: record.seq, prevHash: record.prevHash, event: record.event });
      if (expected !== record.hash) throw new JournalError('JOURNAL_CORRUPT', `journal hash mismatch at seq ${record.seq}`);
      const complete: JournalRecord = { v: 1, seq: record.seq, prevHash: record.prevHash, event: record.event, hash: record.hash };
      records.push(complete);
      prevHash = record.hash;
    }
    this.last = records.length === 0 ? undefined : { seq: records.at(-1)?.seq as number, hash: records.at(-1)?.hash as string };
    return records;
  }

  checkpoint(state: unknown): CheckpointRecord {
    const records = this.replay();
    const last = records.at(-1);
    if (last === undefined) throw new JournalError('JOURNAL_CORRUPT', 'cannot checkpoint an empty journal');
    const record: CheckpointRecord = { v: 1, lastSeq: last.seq, lastHash: last.hash, state };
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const temp = `${this.checkpointFile}.${process.pid}.tmp`;
    try {
      const fd = openSync(temp, 'wx', 0o600);
      try {
        writeSync(fd, `${JSON.stringify(record)}\n`);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(temp, this.checkpointFile);
      fsyncDir(this.dir);
    } catch (error) {
      try { unlinkSync(temp); } catch { /* best effort */ }
      throw error;
    }
    return record;
  }

  restore(): { records: JournalRecord[]; state?: unknown } {
    const records = this.replay();
    if (!existsSync(this.checkpointFile)) return { records };
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(this.checkpointFile, 'utf8'));
    } catch {
      throw new JournalError('JOURNAL_CHECKPOINT_MISMATCH', 'checkpoint is not valid JSON');
    }
    const checkpoint = parsed as Partial<CheckpointRecord>;
    if (checkpoint.v !== 1 || typeof checkpoint.lastSeq !== 'number' || typeof checkpoint.lastHash !== 'string') {
      throw new JournalError('JOURNAL_CHECKPOINT_MISMATCH', 'checkpoint shape is invalid');
    }
    const last = records.at(-1);
    if (last === undefined || last.seq !== checkpoint.lastSeq || last.hash !== checkpoint.lastHash) {
      throw new JournalError('JOURNAL_CHECKPOINT_MISMATCH', 'checkpoint does not match the journal tail');
    }
    return { records, state: checkpoint.state };
  }
}
