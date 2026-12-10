import { runCheck, type CheckRunEvidence } from '../evidence/check-runner.ts';
import type { CheckDefinition } from '../evidence/check.ts';

export interface ManagedCheckLeasePort {
  acquire(): Promise<{ leaseId: string; token: string }>;
  release(input: { leaseId: string; token: string }): Promise<void>;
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
}): Promise<CheckRunEvidence> {
  const lease = await input.lease.acquire();
  try {
    const claim = await input.claim.acquire();
    try {
      return await (input.spawn ?? runCheck)({ definition: input.definition, root: input.root });
    } finally {
      await input.claim.release({ claimRef: claim.claimRef, token: claim.token });
    }
  } finally {
    await input.lease.release({ leaseId: lease.leaseId, token: lease.token });
  }
}
