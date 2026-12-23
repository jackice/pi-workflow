export interface WorkspaceClaimState {
  readonly claimRef: string;
  readonly state: string;
}

/** SDD 完成时不得把未知 active claim 当作已清理；遗留即 fail-closed。 */
export function leftoverClaimReason(claims: readonly WorkspaceClaimState[]): string | undefined {
  const leftover = claims.filter((claim) => claim.state !== 'released').map((claim) => claim.state === 'active' ? claim.claimRef : `${claim.claimRef}:${claim.state}`);
  if (leftover.length === 0) return undefined;
  return `WORKSPACE_CLAIM_LEFTOVER:${leftover.join(',')}`;
}
