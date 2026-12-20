import { randomUUID } from 'node:crypto';
import { runCheck, type CheckRunEvidence } from '../evidence/check-runner.ts';
import type { CheckDefinition } from '../evidence/check.ts';

export interface ManagedCheckWorkspaceRef {
  readonly workspaceId: string;
  readonly generation: number;
}

export interface ManagedCheckLeasePort {
  acquire(): Promise<{ leaseId: string; token: string; requestId?: string }>;
  release(input: { leaseId: string; token: string }): Promise<unknown>;
}
export interface ManagedCheckClaimPort {
  acquire(): Promise<{ claimRef: string; token: string; workspaceRef?: ManagedCheckWorkspaceRef }>;
  release(input: { claimRef: string; token: string }): Promise<void>;
}

export interface ManagedCheckBinding {
  readonly leaseId: string;
  readonly claimRef: string;
  readonly releaseConfirmed: boolean;
  readonly requestId?: string;
  readonly workspaceRef?: ManagedCheckWorkspaceRef;
  readonly cleanupUnconfirmed?: boolean;
  readonly pendingId?: string;
  readonly definition?: CheckDefinition;
}

/** H3-01：先 Gate quiescence lease，再 workspace claim，最后 spawn；反序释放。cleanup 未证实时不释放保护并记录对账信息。 */
export async function runManagedCheck(input: {
  definition: CheckDefinition;
  root: string;
  lease: ManagedCheckLeasePort;
  claim: ManagedCheckClaimPort;
  spawn?: (input: { definition: CheckDefinition; root: string }) => Promise<CheckRunEvidence>;
  persist?: (evidence: CheckRunEvidence, binding: ManagedCheckBinding) => Promise<void>;
  persistPending?: (pending: { pendingId: string; checkId: string }, binding: ManagedCheckBinding) => Promise<void>;
  finalizePending?: (pending: { pendingId: string; checkId: string; cleanupConfirmed: boolean; releaseConfirmed: boolean }, binding: ManagedCheckBinding) => Promise<void>;
}): Promise<CheckRunEvidence> {
  const lease = await input.lease.acquire();
  let claim: { claimRef: string; token: string; workspaceRef?: ManagedCheckWorkspaceRef } | undefined;
  let evidence: CheckRunEvidence | undefined;
  let failure: unknown;
  let claimReleased = false;
  let leaseReleased = false;
  let persisted = false;
  let pendingWritten = false;
  let cleanupConfirmed = false;
  const pendingId = randomUUID();
  const recovery = () => ({
    ...(lease.requestId === undefined ? {} : { requestId: lease.requestId }),
    ...(claim?.workspaceRef === undefined ? {} : { workspaceRef: claim.workspaceRef }),
  });
  try {
    claim = await input.claim.acquire();
    if (input.persistPending !== undefined) {
      await input.persistPending({ pendingId, checkId: input.definition.id }, {
        leaseId: lease.leaseId,
        claimRef: claim.claimRef,
        releaseConfirmed: false,
        definition: input.definition,
        ...recovery(),
      });
      pendingWritten = true;
    }
    evidence = await (input.spawn ?? runCheck)({ definition: input.definition, root: input.root });
    cleanupConfirmed = evidence.cleanup === 'confirmed';
    if (evidence !== undefined && input.persist !== undefined) {
      await input.persist(evidence, {
        leaseId: lease.leaseId,
        claimRef: claim.claimRef,
        releaseConfirmed: false,
        pendingId,
        definition: input.definition,
        ...recovery(),
        ...(cleanupConfirmed ? {} : { cleanupUnconfirmed: true }),
      });
      persisted = true;
    }
  } catch (error) {
    failure = error;
  } finally {
    cleanupConfirmed = evidence === undefined || evidence.cleanup === 'confirmed';
    if (cleanupConfirmed) {
      let claimFailure = false;
      try {
        if (claim !== undefined) {
          await input.claim.release({ claimRef: claim.claimRef, token: claim.token });
          claimReleased = true;
        }
      } catch (error) {
        claimFailure = true;
        if (failure === undefined) failure = error;
      }
      if (!claimFailure) {
        try {
          const result = await input.lease.release({ leaseId: lease.leaseId, token: lease.token });
          leaseReleased = result === true;
        } catch (error) {
          if (failure === undefined) failure = error;
        }
      }
    } else if (failure === undefined) {
      failure = new Error('CHECK_CLEANUP_UNPROVEN');
    }
    if (pendingWritten && input.finalizePending !== undefined) {
      const releaseConfirmed = claimReleased && leaseReleased;
      try {
        await input.finalizePending({ pendingId, checkId: input.definition.id, cleanupConfirmed, releaseConfirmed }, {
          leaseId: lease.leaseId,
          claimRef: claim?.claimRef ?? 'unknown',
          releaseConfirmed,
          pendingId,
          definition: input.definition,
          ...recovery(),
          ...(cleanupConfirmed ? {} : { cleanupUnconfirmed: true }),
        });
      } catch (error) {
        if (failure === undefined) failure = error;
      }
    }
  }
  if (persisted && evidence !== undefined && input.persist !== undefined) {
    await input.persist(evidence, {
      leaseId: lease.leaseId,
      claimRef: claim?.claimRef ?? 'unknown',
      releaseConfirmed: claimReleased && leaseReleased,
      pendingId,
      definition: input.definition,
      ...recovery(),
      ...(cleanupConfirmed ? {} : { cleanupUnconfirmed: true }),
    });
  }
  if (failure !== undefined) throw failure;
  if (!claimReleased || !leaseReleased) throw new Error('CHECK_RELEASE_UNCONFIRMED');
  if (evidence === undefined) throw new Error('CHECK_EVIDENCE_MISSING');
  return evidence;
}

export interface ManagedCheckRecoveryGate {
  query(): Promise<{ leases: readonly { leaseId: string; ownerRef: string; requestId: string; state: 'active' | 'released' }[] }>;
  recoverRelease(input: { leaseId: string; requestId: string }): Promise<unknown>;
}

/** 仅收尾恢复：只有 cleanup 已证实且找到同一 owner/request 的 active lease 才 recoverRelease。 */
export async function recoverManagedCheckLease(input: {
  gate: ManagedCheckRecoveryGate;
  ownerRef: string;
  requestId: string;
  cleanupConfirmed: boolean;
}): Promise<{ recovered: boolean; leaseId?: string }> {
  if (!input.cleanupConfirmed) throw new Error('RECOVERY_UNPROVEN: cleanup is not confirmed');
  const query = await input.gate.query();
  const lease = query.leases.find((entry) => entry.state === 'active' && entry.ownerRef === input.ownerRef && entry.requestId === input.requestId);
  if (lease === undefined) return { recovered: false };
  await input.gate.recoverRelease({ leaseId: lease.leaseId, requestId: input.requestId });
  return { recovered: true, leaseId: lease.leaseId };
}
