import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { atomicWriteFile, ensurePrivateDir } from '../storage/atomic.ts';
import { writeOnceFile } from '../storage/atomic.ts';

export type ApprovalKind = 'scope' | 'spec' | 'plan' | 'check-manifest' | 'outline' | 'draft' | 'alternative-check' | 'reproduction' | 'equivalence' | 'performance';
export type ApprovalDecision = 'approved' | 'rejected' | 'expired' | 'closed';
export type ApprovalSource = 'native-confirm' | 'annotate' | 'auto-inline';

export interface ApprovalInput {
  readonly kind: ApprovalKind;
  readonly runId: string;
  readonly sessionId: string;
  readonly generation: number;
  readonly revision: number;
  readonly targetDigest: string;
  readonly content: string;
  readonly dependencyDigests: Readonly<Record<string, string>>;
  /** 实际展示字节摘要；缺省为 content 摘要。 */
  readonly displayedDigest?: string;
}

export interface ApprovalRecord {
  readonly version: 1;
  readonly requestId: string;
  readonly kind: ApprovalKind;
  readonly runId: string;
  readonly sessionId: string;
  readonly generation: number;
  readonly revision: number;
  readonly targetDigest: string;
  readonly displayedDigest: string;
  readonly content: string;
  readonly dependencyDigests: Readonly<Record<string, string>>;
  readonly status: 'pending' | ApprovalDecision;
  readonly source?: ApprovalSource;
  readonly decidedAt?: number;
  readonly feedback?: string;
  readonly annotations?: readonly unknown[];
}

export type ApprovalErrorCode = 'APPROVAL_NOT_FOUND' | 'APPROVAL_STALE' | 'APPROVAL_CONFLICT' | 'APPROVAL_INVALID' | 'CORRUPT_APPROVAL' | 'APPROVAL_UI_REQUIRED';

export class ApprovalError extends Error {
  readonly code: ApprovalErrorCode;

  constructor(code: ApprovalErrorCode, message: string) {
    super(message);
    this.name = 'ApprovalError';
    this.code = code;
  }
}

const TERMINAL: readonly string[] = ['approved', 'rejected', 'expired', 'closed'];

function sha(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function assertInput(input: ApprovalInput): void {
  if (input.content.length === 0) throw new ApprovalError('APPROVAL_INVALID', 'approval content must not be empty');
  if (!/^[0-9a-f]{64}$/u.test(input.targetDigest)) throw new ApprovalError('APPROVAL_INVALID', 'targetDigest must be sha256');
  if (input.displayedDigest !== undefined && !/^[0-9a-f]{64}$/u.test(input.displayedDigest)) throw new ApprovalError('APPROVAL_INVALID', 'displayedDigest must be sha256');
  if (!Number.isInteger(input.generation) || input.generation < 0) throw new ApprovalError('APPROVAL_INVALID', 'generation must be a non-negative integer');
  if (!Number.isInteger(input.revision) || input.revision < 0) throw new ApprovalError('APPROVAL_INVALID', 'revision must be a non-negative integer');
  if (input.sessionId.length === 0 || input.runId.length === 0) throw new ApprovalError('APPROVAL_INVALID', 'runId/sessionId are required');
}

export class ApprovalStore {
  readonly dir: string;

  constructor(runDir: string) {
    this.dir = path.join(runDir, 'approvals');
  }

  request(input: ApprovalInput): ApprovalRecord {
    assertInput(input);
    ensurePrivateDir(this.dir);
    const record: ApprovalRecord = {
      version: 1,
      requestId: randomUUID(),
      kind: input.kind,
      runId: input.runId,
      sessionId: input.sessionId,
      generation: input.generation,
      revision: input.revision,
      targetDigest: input.targetDigest,
      displayedDigest: input.displayedDigest ?? sha(input.content),
      content: input.content,
      dependencyDigests: { ...input.dependencyDigests },
      status: 'pending',
    };
    writeOnceFile(this.path(record.requestId), `${JSON.stringify(record, null, 2)}\n`);
    return record;
  }

  get(requestId: string): ApprovalRecord | undefined {
    const file = this.path(requestId);
    if (!existsSync(file)) return undefined;
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      throw new ApprovalError('CORRUPT_APPROVAL', 'approval record is not valid JSON');
    }
    const record = parsed as Partial<ApprovalRecord>;
    if (record.version !== 1 || record.requestId !== requestId || typeof record.content !== 'string' || typeof record.displayedDigest !== 'string') {
      throw new ApprovalError('CORRUPT_APPROVAL', 'approval record shape is invalid');
    }
    return record as ApprovalRecord;
  }

  /** 列出全部审批记录；按 runId 限定。 */
  list(runId?: string): ApprovalRecord[] {
    const found: ApprovalRecord[] = [];
    if (!existsSync(this.dir)) return found;
    for (const name of readdirSync(this.dir).sort()) {
      if (!name.endsWith('.json')) continue;
      const record = this.get(name.slice(0, -5));
      if (record !== undefined && (runId === undefined || record.runId === runId)) found.push(record);
    }
    return found;
  }

  listPending(runId?: string): ApprovalRecord[] {
    // 保留按需读取；H2 只暴露 run 级待决窗口。
    const found: ApprovalRecord[] = [];
    if (!existsSync(this.dir)) return found;
    for (const name of readdirSync(this.dir).sort()) {
      if (!name.endsWith('.json')) continue;
      const record = this.get(name.slice(0, -5));
      if (record !== undefined && record.status === 'pending' && (runId === undefined || record.runId === runId)) found.push(record);
    }
    return found;
  }

  decide(input: {
    requestId: string;
    decision: ApprovalDecision;
    expected: { generation: number; revision: number; targetDigest: string; displayedDigest: string };
    source?: ApprovalSource;
    feedback?: string;
    annotations?: readonly unknown[];
  }): ApprovalRecord {
    const record = this.get(input.requestId);
    if (record === undefined) throw new ApprovalError('APPROVAL_NOT_FOUND', `approval not found: ${input.requestId}`);
    if (record.status !== 'pending') {
      if (record.status === input.decision) return record;
      throw new ApprovalError('APPROVAL_CONFLICT', `approval already ${record.status}`);
    }
    if (record.generation !== input.expected.generation || record.revision !== input.expected.revision
      || record.targetDigest !== input.expected.targetDigest || record.displayedDigest !== input.expected.displayedDigest) {
      throw new ApprovalError('APPROVAL_STALE', 'approval window is stale or content changed');
    }
    const updated: ApprovalRecord = {
      ...record,
      status: input.decision,
      ...(input.source === undefined ? {} : { source: input.source }),
      ...(input.feedback === undefined ? {} : { feedback: input.feedback }),
      ...(input.annotations === undefined ? {} : { annotations: [...input.annotations] }),
      decidedAt: Date.now(),
    };
    atomicWriteFile(this.path(input.requestId), `${JSON.stringify(updated, null, 2)}\n`);
    return updated;
  }

  invalidate(requestId: string): ApprovalRecord {
    const record = this.get(requestId);
    if (record === undefined) throw new ApprovalError('APPROVAL_NOT_FOUND', `approval not found: ${requestId}`);
    if (record.status === 'expired') return record;
    const updated: ApprovalRecord = { ...record, status: 'expired', decidedAt: Date.now() };
    atomicWriteFile(this.path(requestId), `${JSON.stringify(updated, null, 2)}\n`);
    return updated;
  }

  expire(requestId: string): ApprovalRecord {
    return this.decide({
      requestId,
      decision: 'expired',
      expected: (() => {
        const record = this.get(requestId);
        if (record === undefined) throw new ApprovalError('APPROVAL_NOT_FOUND', `approval not found: ${requestId}`);
        return { generation: record.generation, revision: record.revision, targetDigest: record.targetDigest, displayedDigest: record.displayedDigest };
      })(),
    });
  }

  private path(requestId: string): string {
    return path.join(this.dir, `${requestId}.json`);
  }
}

export interface ApprovalUIPort {
  show(input: { requestId: string; kind: ApprovalKind; title: string; content: string; displayedDigest: string }): Promise<
    { decision: 'approve' } | { decision: 'reject' } | { decision: 'close' } | { decision: 'feedback'; text: string } | undefined
  >;
}

/** 真实 UI 确认才产生 durable decision；无 UI 或取消不批准。 */
export async function requestApprovalWithUI(input: {
  store: ApprovalStore;
  request: ApprovalInput;
  ui: ApprovalUIPort | undefined;
}): Promise<{ record: ApprovalRecord; decision: ApprovalDecision | 'feedback'; feedback?: string }> {
  const record = input.store.request(input.request);
  if (input.ui === undefined) {
    try { input.store.decide({ requestId: record.requestId, decision: 'closed', expected: record }); } catch { /* keep original failure */ }
    throw new ApprovalError('APPROVAL_UI_REQUIRED', 'approval requires an interactive UI');
  }
  const shown = await input.ui.show({
    requestId: record.requestId,
    kind: record.kind,
    title: `Approve ${record.kind}`,
    content: record.content,
    displayedDigest: record.displayedDigest,
  });
  if (shown === undefined || shown.decision === 'close') {
    return { record: input.store.decide({ requestId: record.requestId, decision: 'closed', expected: record, source: 'native-confirm' }), decision: 'closed' };
  }
  if (shown.decision === 'feedback') {
    return { record: input.store.decide({ requestId: record.requestId, decision: 'rejected', expected: record, source: 'native-confirm' }), decision: 'feedback', feedback: shown.text };
  }
  const decision = shown.decision === 'approve' ? 'approved' : 'rejected';
  return { record: input.store.decide({ requestId: record.requestId, decision, expected: record, source: 'native-confirm' }), decision };
}
