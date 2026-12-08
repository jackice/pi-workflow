export type RepairOutcome = 'repairing' | 'blocked' | 'completed';

export interface RepairAttempt {
  readonly round: number;
  readonly improved: boolean;
  readonly evidenceRef?: string;
  readonly failureReason?: string;
}

export interface RepairExtension {
  readonly rounds: number;
  readonly hypothesis: string;
  readonly evidenceRef: string;
}

export type RepairDecision =
  | { readonly action: 'repair'; readonly round: number }
  | { readonly action: 'blocked'; readonly reasons: readonly string[] }
  | { readonly action: 'complete' };

export interface RepairSnapshot {
  readonly version: 1;
  readonly maxRounds: number;
  readonly extensionsUsed: number;
  readonly attempts: readonly RepairAttempt[];
  readonly noProgress: number;
  readonly status: RepairOutcome;
}

export class RepairLoopError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'RepairLoopError';
    this.code = code;
  }
}

const DEFAULT_ROUNDS = 3;
const MAX_EXTENSION_ROUNDS = 3;
const MAX_EXTENSIONS = 3;

/**
 * 有界修复循环（计划 §5.3）：初始 3 轮；两轮无进展 blocked；
 * 显式用户可追加 1..3 轮且必须提供新可验证假设与证据引用。
 */
export class RepairLoop {
  readonly maxRounds: number;
  private attempts: RepairAttempt[] = [];
  private noProgress = 0;
  private status: RepairOutcome = 'repairing';
  private extensionsUsed = 0;
  private extendedRounds = 0;

  constructor(input: { maxRounds?: number; snapshot?: RepairSnapshot } = {}) {
    this.maxRounds = input.maxRounds ?? DEFAULT_ROUNDS;
    if (!Number.isInteger(this.maxRounds) || this.maxRounds < 1 || this.maxRounds > 10) {
      throw new RepairLoopError('INVALID_CONFIG', 'maxRounds must be 1..10');
    }
    if (input.snapshot !== undefined) {
      if (input.snapshot.version !== 1) throw new RepairLoopError('INVALID_SNAPSHOT', 'snapshot version must be 1');
      this.attempts = [...input.snapshot.attempts];
      this.noProgress = input.snapshot.noProgress;
      this.status = input.snapshot.status;
      this.extensionsUsed = input.snapshot.extensionsUsed;
      this.extendedRounds = Math.max(0, input.snapshot.maxRounds - this.maxRounds);
    }
  }

  next(): RepairDecision {
    if (this.status === 'completed') return { action: 'complete' };
    if (this.status === 'blocked') return { action: 'blocked', reasons: this.blockReasons() };
    if (this.noProgress >= 2) {
      this.status = 'blocked';
      return { action: 'blocked', reasons: ['NO_PROGRESS'] };
    }
    if (this.attempts.length >= this.maxRounds + this.extendedRounds) {
      this.status = 'blocked';
      return { action: 'blocked', reasons: ['ROUNDS_EXHAUSTED'] };
    }
    return { action: 'repair', round: this.attempts.length + 1 };
  }

  record(input: { passed: boolean; improved: boolean; evidenceRef?: string; failureReason?: string }): void {
    if (this.status === 'completed') throw new RepairLoopError('ALREADY_COMPLETED', 'repair loop is already completed');
    if (input.passed) {
      this.status = 'completed';
      return;
    }
    if (this.attempts.length >= this.maxRounds + this.extendedRounds) throw new RepairLoopError('ROUNDS_EXHAUSTED', 'no repair round is available');
    this.attempts.push({
      round: this.attempts.length + 1,
      improved: input.improved,
      ...(input.evidenceRef === undefined ? {} : { evidenceRef: input.evidenceRef }),
      ...(input.failureReason === undefined ? {} : { failureReason: input.failureReason }),
    });
    this.noProgress = input.improved ? 0 : this.noProgress + 1;
    if (this.noProgress >= 2) this.status = 'blocked';
  }

  extend(extension: RepairExtension): void {
    if (this.extensionsUsed >= MAX_EXTENSIONS) throw new RepairLoopError('EXTENSIONS_EXHAUSTED', `at most ${MAX_EXTENSIONS} extensions are allowed`);
    if (!Number.isInteger(extension.rounds) || extension.rounds < 1 || extension.rounds > MAX_EXTENSION_ROUNDS) {
      throw new RepairLoopError('INVALID_EXTENSION', `extension rounds must be 1..${MAX_EXTENSION_ROUNDS}`);
    }
    if (extension.hypothesis.trim().length === 0) throw new RepairLoopError('INVALID_EXTENSION', 'extension hypothesis is required');
    if (extension.evidenceRef.trim().length === 0) throw new RepairLoopError('INVALID_EXTENSION', 'extension evidenceRef is required');
    if (this.status === 'completed') throw new RepairLoopError('ALREADY_COMPLETED', 'repair loop is already completed');
    this.extensionsUsed += 1;
    this.extendedRounds += extension.rounds;
    this.noProgress = 0;
    this.status = 'repairing';
  }

  snapshot(): RepairSnapshot {
    return {
      version: 1,
      maxRounds: this.maxRounds,
      extensionsUsed: this.extensionsUsed,
      attempts: [...this.attempts],
      noProgress: this.noProgress,
      status: this.status,
    };
  }

  private blockReasons(): string[] {
    return this.noProgress >= 2 ? ['NO_PROGRESS'] : ['ROUNDS_EXHAUSTED'];
  }
}
