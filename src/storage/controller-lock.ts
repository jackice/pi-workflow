import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

export type LockErrorCode = 'LOCK_HELD' | 'LOCK_CORRUPT' | 'LOCK_UNAVAILABLE';

export class LockError extends Error {
  readonly code: LockErrorCode;

  constructor(code: LockErrorCode, message: string) {
    super(message);
    this.name = 'LockError';
    this.code = code;
  }
}

export interface LockRecord {
  readonly version: 1;
  readonly sessionId: string;
  readonly generation: number;
  readonly token: string;
  readonly pid: number;
  readonly createdAt: number;
}

function fsyncDir(dir: string): void {
  const fd = openSync(dir, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export class ControllerLock {
  readonly file: string;

  constructor(dir: string) {
    this.file = path.join(dir, 'controller.lock');
  }

  acquire(input: { sessionId: string; generation: number }): LockRecord {
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    if (existsSync(this.file)) throw new LockError('LOCK_HELD', `controller lock is held: ${this.inspect()?.sessionId ?? 'unknown'}`);
    const record: LockRecord = {
      version: 1,
      sessionId: input.sessionId,
      generation: input.generation,
      token: randomUUID(),
      pid: process.pid,
      createdAt: Date.now(),
    };
    let fd;
    try {
      fd = openSync(this.file, 'wx', 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new LockError('LOCK_HELD', 'controller lock was acquired concurrently');
      throw new LockError('LOCK_UNAVAILABLE', `cannot create controller lock: ${String(error)}`);
    }
    try {
      writeSync(fd, `${JSON.stringify(record, null, 2)}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    fsyncDir(path.dirname(this.file));
    return record;
  }

  inspect(): LockRecord | undefined {
    if (!existsSync(this.file)) return undefined;
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(this.file, 'utf8'));
    } catch {
      throw new LockError('LOCK_CORRUPT', 'controller lock is not valid JSON');
    }
    const record = parsed as Partial<LockRecord>;
    if (record.version !== 1 || typeof record.sessionId !== 'string' || typeof record.generation !== 'number' || typeof record.token !== 'string' || typeof record.pid !== 'number') {
      throw new LockError('LOCK_CORRUPT', 'controller lock shape is invalid');
    }
    return record as LockRecord;
  }

  release(token: string): boolean {
    const record = this.inspect();
    if (record === undefined) return false;
    if (record.token !== token) return false;
    unlinkSync(this.file);
    fsyncDir(path.dirname(this.file));
    return true;
  }
}
