import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs';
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
  private readonly maxBytes: number;
  private readonly maxSegments: number;
  private last: { seq: number; hash: string } | undefined;

  constructor(dir: string, options: { maxBytes?: number; maxSegments?: number } = {}) {
    this.dir = dir;
    this.file = path.join(dir, 'events.jsonl');
    this.checkpointFile = path.join(dir, 'state.json');
    this.maxBytes = options.maxBytes ?? 4 * 1024 * 1024;
    this.maxSegments = Math.max(1, options.maxSegments ?? 4);
  }

  segmentPath(index: number): string {
    return `${this.file}.${index}`;
  }

  private segmentFiles(): string[] {
    const files: string[] = [];
    for (let index = this.maxSegments; index >= 1; index -= 1) {
      const file = this.segmentPath(index);
      if (existsSync(file)) files.push(file);
    }
    if (existsSync(this.file)) files.push(this.file);
    return files;
  }

  append(event: unknown): JournalRecord {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    if (this.last === undefined) {
      const records = this.replay();
      this.last = records.at(-1) === undefined ? { seq: 0, hash: '0'.repeat(64) } : { seq: records.at(-1)?.seq as number, hash: records.at(-1)?.hash as string };
    }
    const body: Omit<JournalRecord, 'hash'> = { v: 1, seq: this.last.seq + 1, prevHash: this.last.hash, event };
    const record: JournalRecord = { ...body, hash: hashRecord(body) };
    if (existsSync(this.file) && statSync(this.file).size + Buffer.byteLength(JSON.stringify(record)) + 1 > this.maxBytes) this.rotate();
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
    const files = this.segmentFiles();
    if (files.length === 0) return [];
    const records: JournalRecord[] = [];
    let previous: JournalRecord | undefined;
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      if (text.length === 0) continue;
      const trailingNewline = text.endsWith('\n');
      const lines = text.split('\n');
      if (trailingNewline) lines.pop();
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index] as string;
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          if (file === this.file && !trailingNewline && index === lines.length - 1) throw new JournalError('JOURNAL_TAIL_CORRUPT', `half-written journal tail at seq ${previous === undefined ? 1 : previous.seq + 1}`);
          throw new JournalError('JOURNAL_CORRUPT', `invalid JSON at seq ${previous === undefined ? 1 : previous.seq + 1}`);
        }
        if (parsed === null || typeof parsed !== 'object') throw new JournalError('JOURNAL_CORRUPT', 'journal record is not an object');
        const record = parsed as Partial<JournalRecord>;
        if (record.v !== 1 || typeof record.hash !== 'string' || !('event' in record) || !Number.isInteger(record.seq) || (record.seq as number) < 1 || typeof record.prevHash !== 'string' || !/^[0-9a-f]{64}$/u.test(record.prevHash)) {
          throw new JournalError('JOURNAL_CORRUPT', 'journal record is malformed');
        }
        const expected = hashRecord({ v: 1, seq: record.seq as number, prevHash: record.prevHash as string, event: record.event });
        if (expected !== record.hash) throw new JournalError('JOURNAL_CORRUPT', `journal hash mismatch at seq ${record.seq}`);
        const complete: JournalRecord = { v: 1, seq: record.seq as number, prevHash: record.prevHash as string, event: record.event, hash: record.hash as string };
        if (previous !== undefined) {
          if (record.seq !== previous.seq + 1 || record.prevHash !== previous.hash) {
            throw new JournalError('JOURNAL_CORRUPT', `journal record ${record.seq} is malformed or out of order`);
          }
        }
        records.push(complete);
        previous = complete;
      }
    }
    this.last = records.length === 0 ? undefined : { seq: records.at(-1)?.seq as number, hash: records.at(-1)?.hash as string };
    return records;
  }

  private rotate(): void {
    const oldest = this.segmentPath(this.maxSegments);
    if (existsSync(oldest)) unlinkSync(oldest);
    for (let index = this.maxSegments - 1; index >= 1; index -= 1) {
      const from = this.segmentPath(index);
      if (existsSync(from)) renameSync(from, this.segmentPath(index + 1));
    }
    renameSync(this.file, this.segmentPath(1));
    fsyncDir(this.dir);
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
