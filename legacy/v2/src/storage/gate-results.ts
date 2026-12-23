import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { atomicWriteFile, ensurePrivateDir } from './atomic.ts';
import type { GateResult } from '../core/gates.ts';

export interface StoredGateResults {
  readonly version: 1;
  readonly runRevision: number;
  readonly evaluatedAt: number;
  readonly results: readonly GateResult[];
}

export type GateResultsErrorCode = 'CORRUPT_GATE_RESULTS';

export class GateResultsError extends Error {
  readonly code: GateResultsErrorCode;

  constructor(code: GateResultsErrorCode, message: string) {
    super(message);
    this.name = 'GateResultsError';
    this.code = code;
  }
}

export class GateResultsStore {
  readonly file: string;

  constructor(runDir: string) {
    this.file = path.join(runDir, 'gates.json');
  }

  save(input: { runRevision: number; results: readonly GateResult[] }): StoredGateResults {
    const record: StoredGateResults = { version: 1, runRevision: input.runRevision, evaluatedAt: Date.now(), results: [...input.results] };
    ensurePrivateDir(path.dirname(this.file));
    atomicWriteFile(this.file, `${JSON.stringify(record, null, 2)}\n`);
    return record;
  }

  load(): StoredGateResults | undefined {
    if (!existsSync(this.file)) return undefined;
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(this.file, 'utf8'));
    } catch {
      throw new GateResultsError('CORRUPT_GATE_RESULTS', 'gate results are not valid JSON');
    }
    const record = parsed as Partial<StoredGateResults>;
    if (record.version !== 1 || typeof record.runRevision !== 'number' || !Array.isArray(record.results)) {
      throw new GateResultsError('CORRUPT_GATE_RESULTS', 'gate results shape is invalid');
    }
    return record as StoredGateResults;
  }
}
