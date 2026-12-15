export interface WorkspaceClaimState {
  readonly claimRef: string;
  readonly state: string;
}

/** SDD 完成时不得把未知 active claim 当作已清理；遗留即 fail-closed。 */
export function leftoverClaimReason(claims: readonly WorkspaceClaimState[]): string | undefined {
  const active = claims.filter((claim) => claim.state === 'active').map((claim) => claim.claimRef);
  if (active.length === 0) return undefined;
  return `WORKSPACE_CLAIM_LEFTOVER:${active.join(',')}`;
}
