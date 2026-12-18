import { runCheck, type CheckRunEvidence } from '../evidence/check-runner.ts';
import type { CheckDefinition } from '../evidence/check.ts';

export interface ManagedCheckLeasePort {
  acquire(): Promise<{ leaseId: string; token: string }>;
  release(input: { leaseId: string; token: string }): Promise<unknown>;
}
export interface ManagedCheckClaimPort {
  acquire(): Promise<{ claimRef: string; token: string }>;
  release(input: { claimRef: string; token: string }): Promise<void>;
}

/** H3-01：先 Gate quiescence lease，再 workspace claim，最后 spawn；反序释放。 */
export async function runManagedCheck(input: {
  definition: CheckDefinition;
  root: string;
  lease: ManagedCheckLeasePort;
  claim: ManagedCheckClaimPort;
  spawn?: (input: { definition: CheckDefinition; root: string }) => Promise<CheckRunEvidence>;
  persist?: (evidence: CheckRunEvidence, binding: { readonly leaseId: string; readonly claimRef: string; readonly releaseConfirmed: boolean }) => Promise<void>;
}): Promise<CheckRunEvidence> {
  const lease = await input.lease.acquire();
  let claim: { claimRef: string; token: string } | undefined;
  let evidence: CheckRunEvidence | undefined;
  let failure: unknown;
  let claimReleased = false;
  let leaseReleased = false;
  let persisted = false;
  try {
    claim = await input.claim.acquire();
    evidence = await (input.spawn ?? runCheck)({ definition: input.definition, root: input.root });
    if (evidence !== undefined && input.persist !== undefined) {
      await input.persist(evidence, { leaseId: lease.leaseId, claimRef: claim.claimRef, releaseConfirmed: false });
      persisted = true;
    }
  } catch (error) {
    failure = error;
  } finally {
    const cleanupConfirmed = evidence === undefined || evidence.cleanup === 'confirmed';
    if (cleanupConfirmed) {
      try {
        if (claim !== undefined) {
          await input.claim.release({ claimRef: claim.claimRef, token: claim.token });
          claimReleased = true;
        }
      } catch (error) {
        if (failure === undefined) failure = error;
      }
      try {
        const result = await input.lease.release({ leaseId: lease.leaseId, token: lease.token });
        leaseReleased = result === true;
      } catch (error) {
        if (failure === undefined) failure = error;
      }
    } else if (failure === undefined) {
      failure = new Error('CHECK_CLEANUP_UNPROVEN');
    }
  }
  if (persisted && evidence !== undefined && input.persist !== undefined) {
    await input.persist(evidence, { leaseId: lease.leaseId, claimRef: claim?.claimRef ?? 'unknown', releaseConfirmed: claimReleased && leaseReleased });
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
