import { randomUUID } from 'node:crypto';
import { comparePlanSnapshots, evaluateCoverage, snapshotForSpec, type PlanCoverageSpec } from './coverage.ts';

export interface PlanArtifactInput {
  readonly path: string;
  readonly sha256: string;
}

export interface PlanDelegateResult {
  readonly status: 'succeeded' | 'failed' | 'unknown';
  readonly cleanup: 'confirmed' | 'unknown';
  readonly answers?: Readonly<Record<string, readonly string[]>>;
  readonly summary?: string;
}

export interface PlanDelegationPort {
  delegate(input: {
    operationId: string;
    goal: string;
    root: string;
    inputs: readonly PlanArtifactInput[];
    questions: readonly string[];
  }): Promise<PlanDelegateResult>;
}

export interface PlanLeasePort {
  tryAcquire(input: { ownerRef: string; requestId: string }): Promise<
    | { granted: true; leaseId: string; token: string }
    | { granted: false; reason: 'busy' | 'lease_active' | 'corrupt' }
  >;
  release(input: { leaseId: string; token: string }): Promise<boolean>;
  recoverRelease?(input: { leaseId: string; requestId: string }): Promise<unknown>;
}

export interface CommandPlanResult {
  readonly status: 'completed' | 'partial' | 'blocked';
  readonly reasons: readonly string[];
  readonly snapshotDigest?: string;
  readonly answers?: Readonly<Record<string, readonly string[]>>;
  readonly summary?: string;
}

/**
 * 命令驱动 Plan：持 Gate lease 冻结输入 → 独立只读委派 → 复比快照与覆盖。
 * 任何漂移、清理不明、lease 释放失败或必需覆盖缺失都不得返回 completed。
 */
export async function runCommandPlan(input: {
  root: string;
  goal: string;
  spec: PlanCoverageSpec;
  delegation: PlanDelegationPort;
  gate: PlanLeasePort;
  ownerRef: string;
  requestId: string;
  operationId?: string;
}): Promise<CommandPlanResult> {
  const operationId = input.operationId ?? randomUUID();
  const granted = await input.gate.tryAcquire({ ownerRef: input.ownerRef, requestId: input.requestId });
  if (!granted.granted) return { status: 'blocked', reasons: [`GATE_${granted.reason.toUpperCase()}`] };
  let released = false;
  try {
    const frozen = snapshotForSpec(input.root, input.spec);
    const result = await input.delegation.delegate({
      operationId,
      goal: input.goal,
      root: input.root,
      inputs: frozen.snapshot.entries.map((entry) => ({ path: entry.path, sha256: entry.sha256 })),
      questions: input.spec.questions.map((question) => question.id),
    });
    if (result.status !== 'succeeded') return { status: 'blocked', reasons: [`DELEGATION_${result.status.toUpperCase()}`], snapshotDigest: frozen.snapshot.digest };
    if (result.cleanup !== 'confirmed') return { status: 'blocked', reasons: ['CLEANUP_UNKNOWN'], snapshotDigest: frozen.snapshot.digest };
    const after = snapshotForSpec(input.root, input.spec);
    const drift = comparePlanSnapshots(frozen.snapshot, after.snapshot);
    if (drift.drift) {
      return {
        status: 'partial',
        reasons: ['INPUT_DRIFT', ...drift.added.map((file) => `added:${file}`), ...drift.changed.map((file) => `changed:${file}`), ...drift.removed.map((file) => `removed:${file}`)],
        snapshotDigest: frozen.snapshot.digest,
      };
    }
    const answers = result.answers ?? {};
    const coverage = evaluateCoverage({ spec: input.spec, snapshot: frozen.snapshot, bySource: frozen.bySource, answers });
    if (!coverage.ok) return { status: 'partial', reasons: coverage.reasons, snapshotDigest: frozen.snapshot.digest, answers };
    return {
      status: 'completed',
      reasons: [],
      snapshotDigest: frozen.snapshot.digest,
      answers,
      ...(result.summary === undefined ? {} : { summary: result.summary }),
    };
  } finally {
    try {
      released = await input.gate.release({ leaseId: granted.leaseId, token: granted.token });
    } catch {
      released = false;
    }
    if (!released) {
      // 释放失败/不明必须阻断完成；调用方根据 lease 状态转 reconcile。
      throw new Error('LEASE_RELEASE_UNKNOWN');
    }
  }
}
