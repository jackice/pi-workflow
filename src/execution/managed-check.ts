import { createHash, randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { runCheck, type CheckRunEvidence } from '../evidence/check-runner.ts';
import type { CheckDefinition } from '../evidence/check.ts';

export interface ManagedCheckWorkspaceRef {
  readonly workspaceId: string;
  readonly generation: number;
}

export interface ManagedCheckLeasePort {
  acquire(): Promise<{ leaseId: string; token: string; requestId?: string; generation?: number }>;
  release(input: { leaseId: string; token: string }): Promise<unknown>;
}
export interface ManagedCheckClaimPort {
  acquire(input?: { operationId?: string; subjectRef?: string }): Promise<{ claimRef: string; token: string; workspaceRef?: ManagedCheckWorkspaceRef; receiptRef?: string; receiptDigest?: string; canonicalRoot?: string }>;
  release(input: { claimRef: string; token: string; operationId?: string }): Promise<void>;
}

export interface ManagedCheckBinding {
  readonly leaseId: string;
  readonly claimRef?: string;
  readonly mode?: 'managed' | 'inline-collaboration';
  readonly releaseConfirmed: boolean;
  readonly requestId?: string;
  readonly workspaceRef?: ManagedCheckWorkspaceRef;
  readonly cleanupUnconfirmed?: boolean;
  readonly pendingId?: string;
  readonly definition?: CheckDefinition;
  readonly checkExecutionId?: string;
  readonly operationIds?: { readonly acquire: string; readonly spawn: string; readonly release: string };
  readonly authorizationRef?: string;
  readonly executionIdentityDigest?: string;
  readonly ownerRef?: string;
  readonly controllerGeneration?: number;
  readonly claimReceiptRef?: string;
  readonly claimReceiptDigest?: string;
  readonly leaseGeneration?: number;
  readonly canonicalRoot?: string;
  readonly canonicalCwd?: string;
}

/** H3-01：先 Gate quiescence lease，再 workspace claim，最后 spawn；反序释放。cleanup 未证实时不释放保护并记录对账信息。 */
export async function runManagedCheck(input: {
  definition: CheckDefinition;
  root: string;
  lease: ManagedCheckLeasePort;
  claim?: ManagedCheckClaimPort;
  spawn?: (input: { definition: CheckDefinition; root: string }) => Promise<CheckRunEvidence>;
  persist?: (evidence: CheckRunEvidence, binding: ManagedCheckBinding) => Promise<void>;
  persistPending?: (pending: { pendingId: string; checkId: string }, binding: ManagedCheckBinding) => Promise<void>;
  finalizePending?: (pending: { pendingId: string; checkId: string; cleanupConfirmed: boolean; releaseConfirmed: boolean }, binding: ManagedCheckBinding) => Promise<void>;
  checkExecutionId?: string;
  operationIds?: { readonly acquire: string; readonly spawn: string; readonly release: string };
  authorizationRef?: string;
  executionIdentityDigest?: string;
  ownerRef?: string;
  controllerGeneration?: number;
}): Promise<CheckRunEvidence> {
  const lease = await input.lease.acquire();
  const checkExecutionId = input.checkExecutionId ?? randomUUID();
  const operationIds = input.operationIds ?? { acquire: randomUUID(), spawn: randomUUID(), release: randomUUID() };
  let claim: { claimRef: string; token: string; workspaceRef?: ManagedCheckWorkspaceRef; receiptRef?: string; receiptDigest?: string; canonicalRoot?: string } | undefined;
  let claimReceipt: { ref: string; digest: string } | undefined;
  let evidence: CheckRunEvidence | undefined;
  let failure: unknown;
  let claimReleased = input.claim === undefined;
  let leaseReleased = false;
  let persisted = false;
  let pendingWritten = false;
  let cleanupConfirmed = false;
  let spawnStarted = false;
  let persistFailed = false;
  const pendingId = randomUUID();
  const mode = input.claim === undefined ? 'inline-collaboration' as const : 'managed' as const;
  const canonicalRoot = (() => { try { return realpathSync(input.root); } catch { return input.root; } })();
  const canonicalCwd = (() => { try { return realpathSync(input.root); } catch { return input.root; } })();
  const recovery = () => ({
    ...(lease.requestId === undefined ? {} : { requestId: lease.requestId }),
    ...(claim?.workspaceRef === undefined ? {} : { workspaceRef: claim.workspaceRef }),
  });
  const bindingBase = (releaseConfirmed: boolean): ManagedCheckBinding => ({
    leaseId: lease.leaseId,
    ...(claim?.claimRef === undefined ? {} : { claimRef: claim.claimRef }),
    mode,
    releaseConfirmed,
    pendingId,
    definition: input.definition,
    checkExecutionId,
    operationIds,
    ...(input.authorizationRef === undefined ? {} : { authorizationRef: input.authorizationRef }),
    ...(input.executionIdentityDigest === undefined ? {} : { executionIdentityDigest: input.executionIdentityDigest }),
    ...(input.ownerRef === undefined ? {} : { ownerRef: input.ownerRef }),
    ...(input.controllerGeneration === undefined ? {} : { controllerGeneration: input.controllerGeneration }),
    ...(claimReceipt === undefined ? {} : { claimReceiptRef: claimReceipt.ref, claimReceiptDigest: claimReceipt.digest }),
    ...(lease.generation === undefined ? {} : { leaseGeneration: lease.generation }),
    canonicalRoot,
    canonicalCwd,
    ...recovery(),
    ...(cleanupConfirmed ? {} : { cleanupUnconfirmed: true }),
  });
  try {
    if (input.claim !== undefined) claim = await input.claim.acquire({ operationId: operationIds.acquire, subjectRef: checkExecutionId });
    claimReceipt = claim === undefined ? undefined : { ref: claim.receiptRef ?? `claim-receipt:${claim.claimRef}`, digest: claim.receiptDigest ?? createHash('sha256').update(JSON.stringify({ version: 1, claimRef: claim.claimRef, workspaceRef: claim.workspaceRef ?? null, canonicalRoot, ownerRef: input.ownerRef ?? null, controllerGeneration: input.controllerGeneration ?? null, acquireOperationId: operationIds.acquire, subjectRef: checkExecutionId })).digest('hex') };
    if (input.persistPending !== undefined) {
      await input.persistPending({ pendingId, checkId: input.definition.id }, bindingBase(false));
      pendingWritten = true;
    }
    spawnStarted = true;
    evidence = await (input.spawn ?? runCheck)({ definition: input.definition, root: input.root });
    cleanupConfirmed = evidence.cleanup === 'confirmed';
    if (evidence !== undefined && input.persist !== undefined) {
      try {
        await input.persist(evidence, bindingBase(false));
        persisted = true;
      } catch (error) {
        persistFailed = true;
        throw error;
      }
    }
  } catch (error) {
    failure = error;
  } finally {
    const cleanupKnown = evidence !== undefined && evidence.cleanup === 'confirmed';
    cleanupConfirmed = cleanupKnown;
    const releaseAllowed = !spawnStarted || (cleanupKnown && !persistFailed);
    if (releaseAllowed) {
      let claimFailure = false;
      try {
        if (claim !== undefined && input.claim !== undefined) {
          await input.claim.release({ claimRef: claim.claimRef, token: claim.token, operationId: operationIds.release });
        }
        claimReleased = true;
      } catch (error) {
        claimFailure = true;
        claimReleased = false;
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
    } else {
      cleanupConfirmed = false;
      if (failure === undefined) failure = new Error('CHECK_CLEANUP_UNPROVEN');
    }
    if (pendingWritten && input.finalizePending !== undefined) {
      const releaseConfirmed = claimReleased && leaseReleased;
      try {
        await input.finalizePending({ pendingId, checkId: input.definition.id, cleanupConfirmed: cleanupKnown && !persistFailed, releaseConfirmed }, bindingBase(releaseConfirmed));
      } catch (error) {
        if (failure === undefined) failure = error;
      }
    }
  }
  if (persisted && evidence !== undefined && input.persist !== undefined) {
    await input.persist(evidence, bindingBase(claimReleased && leaseReleased));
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
