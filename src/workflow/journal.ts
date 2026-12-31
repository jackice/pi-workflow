import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, ftruncateSync, unlinkSync, writeSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { canonicalJson } from './digest.ts';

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
  readonly state?: unknown;
  readonly hash: string;
}

export interface CheckpointRecord {
  readonly v: 1;
  readonly lastSeq: number;
  readonly lastHash: string;
  readonly state: unknown;
  readonly stateHash?: string;
}

function fsyncDir(dir: string): void {
  const fd = openSync(dir, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function hashRecord(record: { v: 1; seq: number; prevHash: string; event: unknown; state?: unknown }): string {
  return createHash('sha256').update(canonicalJson(record)).digest('hex');
}

function parseRecord(line: string): JournalRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    throw new JournalError('JOURNAL_CORRUPT', 'invalid JSON record');
  }
  if (parsed === null || typeof parsed !== 'object') throw new JournalError('JOURNAL_CORRUPT', 'journal record is not an object');
  const record = parsed as Partial<JournalRecord>;
  if (record.v !== 1 || typeof record.hash !== 'string' || !('event' in record) || !Number.isInteger(record.seq) || (record.seq as number) < 1 || typeof record.prevHash !== 'string' || !/^[0-9a-f]{64}$/u.test(record.prevHash)) {
    throw new JournalError('JOURNAL_CORRUPT', 'journal record is malformed');
  }
  const body: { v: 1; seq: number; prevHash: string; event: unknown; state?: unknown } = {
    v: 1,
    seq: record.seq as number,
    prevHash: record.prevHash,
    event: record.event,
    ...('state' in record ? { state: record.state } : {}),
  };
  if (hashRecord(body) !== record.hash) throw new JournalError('JOURNAL_CORRUPT', `journal hash mismatch at seq ${record.seq}`);
  return { ...body, hash: record.hash };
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

  segmentFiles(): string[] {
    const files: string[] = [];
    for (let index = this.maxSegments; index >= 1; index -= 1) {
      const file = this.segmentPath(index);
      if (existsSync(file)) files.push(file);
    }
    if (existsSync(this.file)) files.push(this.file);
    return files;
  }

  append(event: unknown, state?: unknown): JournalRecord {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    if (this.last === undefined) {
      const records = this.replay();
      this.last = records.at(-1) === undefined ? { seq: 0, hash: '0'.repeat(64) } : { seq: records.at(-1)?.seq as number, hash: records.at(-1)?.hash as string };
    }
    const body: { v: 1; seq: number; prevHash: string; event: unknown; state?: unknown } = {
      v: 1,
      seq: this.last.seq + 1,
      prevHash: this.last.hash,
      event,
      ...(state === undefined ? {} : { state }),
    };
    const record: JournalRecord = { ...body, hash: hashRecord(body) };
    if (existsSync(this.file) && statSync(this.file).size + Buffer.byteLength(JSON.stringify(record)) + 1 > this.maxBytes) this.rotate();
    const created = !existsSync(this.file);
    const fd = openSync(this.file, 'a', 0o600);
    try {
      writeSync(fd, `${JSON.stringify(record)}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (created) fsyncDir(this.dir);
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
        let record: JournalRecord;
        try {
          record = parseRecord(line);
        } catch (error) {
          if (file === this.file && !trailingNewline && index === lines.length - 1) {
            throw new JournalError('JOURNAL_TAIL_CORRUPT', `half-written journal tail at seq ${previous === undefined ? 1 : previous.seq + 1}`);
          }
          if (error instanceof JournalError) throw error;
          throw new JournalError('JOURNAL_CORRUPT', String(error));
        }
        if (previous !== undefined && (record.seq !== previous.seq + 1 || record.prevHash !== previous.hash)) {
          throw new JournalError('JOURNAL_CORRUPT', `journal record ${record.seq} is malformed or out of order`);
        }
        records.push(record);
        previous = record;
      }
    }
    this.last = records.length === 0 ? undefined : { seq: records.at(-1)?.seq as number, hash: records.at(-1)?.hash as string };
    return records;
  }

  repairTail(): { removed: string; auditPath: string } {
    if (!existsSync(this.file)) throw new JournalError('JOURNAL_CORRUPT', 'journal file is missing');
    const text = readFileSync(this.file, 'utf8');
    if (text.endsWith('\n')) throw new JournalError('JOURNAL_CORRUPT', 'journal has no partial tail to repair');
    const boundary = text.lastIndexOf('\n');
    const prefix = boundary < 0 ? '' : text.slice(0, boundary + 1);
    const removed = boundary < 0 ? text : text.slice(boundary + 1);
    if (removed.length === 0) throw new JournalError('JOURNAL_CORRUPT', 'journal has no partial tail to repair');
    this.replayAllExceptActiveTail(prefix);
    const auditPath = path.join(this.dir, `events.jsonl.tail-corrupt.${Date.now()}.audit`);
    const auditFd = openSync(auditPath, 'wx', 0o600);
    try {
      writeSync(auditFd, removed);
      fsyncSync(auditFd);
    } finally {
      closeSync(auditFd);
    }
    const fd = openSync(this.file, 'r+');
    try {
      ftruncateSync(fd, Buffer.byteLength(prefix));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    fsyncDir(this.dir);
    return { removed, auditPath };
  }

  private replayAllExceptActiveTail(activePrefix: string): JournalRecord[] {
    const records: JournalRecord[] = [];
    let previous: JournalRecord | undefined;
    for (const file of this.segmentFiles()) {
      const text = file === this.file ? activePrefix : readFileSync(file, 'utf8');
      if (text.length === 0) continue;
      const lines = text.split('\n');
      if (text.endsWith('\n')) lines.pop();
      for (const line of lines) {
        if (line.length === 0) continue;
        const record = parseRecord(line);
        if (previous !== undefined && (record.seq !== previous.seq + 1 || record.prevHash !== previous.hash)) {
          throw new JournalError('JOURNAL_CORRUPT', `journal record ${record.seq} is malformed or out of order`);
        }
        records.push(record);
        previous = record;
      }
    }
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

  checkpoint(state: unknown, options: { durable?: boolean } = {}): CheckpointRecord {
    const last = this.last ?? (() => { const records = this.replay(); const tail = records.at(-1); return tail === undefined ? undefined : { seq: tail.seq, hash: tail.hash }; })();
    if (last === undefined) throw new JournalError('JOURNAL_CORRUPT', 'cannot checkpoint an empty journal');
    const stateHash = createHash('sha256').update(canonicalJson(state)).digest('hex');
    const record: CheckpointRecord = { v: 1, lastSeq: last.seq, lastHash: last.hash, state, stateHash };
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const temp = `${this.checkpointFile}.${process.pid}.tmp`;
    try {
      const fd = openSync(temp, 'wx', 0o600);
      try {
        writeSync(fd, `${JSON.stringify(record)}\n`);
        if (options.durable !== false) fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(temp, this.checkpointFile);
      if (options.durable !== false) fsyncDir(this.dir);
    } catch (error) {
      try { unlinkSync(temp); } catch { /* best effort */ }
      throw error;
    }
    return record;
  }

  restore(): { records: JournalRecord[]; state?: unknown } {
    const records = this.replay();
    const last = records.at(-1);
    const lastState = last?.state;
    if (!existsSync(this.checkpointFile)) {
      return { records, ...(lastState === undefined ? {} : { state: lastState }) };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(this.checkpointFile, 'utf8'));
    } catch {
      throw new JournalError('JOURNAL_CHECKPOINT_MISMATCH', 'checkpoint is not valid JSON');
    }
    const checkpoint = parsed as Partial<CheckpointRecord>;
    if (checkpoint.v !== 1 || typeof checkpoint.lastSeq !== 'number' || typeof checkpoint.lastHash !== 'string' || !('state' in checkpoint)) {
      throw new JournalError('JOURNAL_CHECKPOINT_MISMATCH', 'checkpoint shape is invalid');
    }
    const checkpointSeq = checkpoint.lastSeq;
    if (last === undefined || checkpointSeq > last.seq) throw new JournalError('JOURNAL_CHECKPOINT_MISMATCH', 'checkpoint is ahead of journal tail');
    const atCheckpoint = records.find((record) => record.seq === checkpointSeq);
    if (atCheckpoint === undefined || atCheckpoint.hash !== checkpoint.lastHash) throw new JournalError('JOURNAL_CHECKPOINT_MISMATCH', 'checkpoint does not match the journal');
    if (checkpoint.stateHash !== undefined) {
      if (typeof checkpoint.stateHash !== 'string' || !/^[0-9a-f]{64}$/u.test(checkpoint.stateHash)) throw new JournalError('JOURNAL_CHECKPOINT_MISMATCH', 'JOURNAL_CHECKPOINT_MISMATCH: checkpoint stateHash invalid');
      const actualHash = createHash('sha256').update(canonicalJson(checkpoint.state)).digest('hex');
      if (actualHash !== checkpoint.stateHash) throw new JournalError('JOURNAL_CHECKPOINT_MISMATCH', 'JOURNAL_CHECKPOINT_MISMATCH: checkpoint stateHash mismatch');
    }
    if (atCheckpoint.state !== undefined) {
      const sameState = canonicalJson(checkpoint.state) === canonicalJson(atCheckpoint.state);
      // 旧版 persist 顺序下 journal 状态记录的是 updatedAt 更新前的快照，允许仅 updatedAt 漂移。
      const stateWithoutTime = (value: unknown): unknown => {
        if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
        const { updatedAt: _updatedAt, ...rest } = value as Record<string, unknown>;
        return rest;
      };
      const legacyTimestampOnly = checkpoint.stateHash === undefined && canonicalJson(stateWithoutTime(checkpoint.state)) === canonicalJson(stateWithoutTime(atCheckpoint.state));
      if (!sameState && !legacyTimestampOnly) {
        throw new JournalError('JOURNAL_CHECKPOINT_MISMATCH', 'JOURNAL_CHECKPOINT_MISMATCH: checkpoint state does not match journal state');
      }
    }
    const after = records.filter((record) => record.seq > checkpointSeq);
    const state = after.length > 0 ? lastState ?? checkpoint.state : checkpoint.state;
    return { records, state };
  }
}
