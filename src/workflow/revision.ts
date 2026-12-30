export interface RevisionArtifactInput {
  readonly id: string;
  readonly type: string;
  readonly digest?: string;
  readonly epoch?: number;
  readonly inputDigests?: Readonly<Record<string, string>>;
}

export interface RevisionSnapshot {
  readonly goal: string;
  readonly target: string;
  readonly allowedPaths: readonly string[];
  readonly requestedPaths?: readonly string[];
  readonly risk: string;
  readonly definitionDigest: string;
}

export interface RevisionInput {
  readonly old: RevisionSnapshot;
  readonly next: {
    readonly goal?: string;
    readonly target?: string;
    readonly allowedPaths?: readonly string[];
    readonly requestedPaths?: readonly string[];
    readonly risk?: string;
    readonly definitionDigest?: string;
  };
  readonly artifacts?: readonly RevisionArtifactInput[];
}

export type RevisionDecision = 'reuse' | 'invalidated' | 'replayRequired';

export interface RevisionImpact {
  readonly changed: boolean;
  readonly changes: {
    readonly goal: boolean;
    readonly target: boolean;
    readonly scope: boolean;
    readonly risk: boolean;
    readonly definition: boolean;
  };
  readonly requiresG0: boolean;
  readonly artifacts: Readonly<Record<string, { readonly decision: RevisionDecision; readonly reason: string }>>;
  readonly reuseIds: readonly string[];
  readonly invalidatedIds: readonly string[];
  readonly replayRequiredIds: readonly string[];
  readonly approvalsDecision: RevisionDecision;
  readonly reviewsDecision: RevisionDecision;
  readonly checksDecision: RevisionDecision;
  readonly reason: string;
}

function samePaths(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const a = [...left].sort();
  const b = [...right].sort();
  return a.every((entry, index) => entry === b[index]);
}

/** 纯函数：默认保守失效；只有无任何相关变化时复用旧证据。 */
export function analyzeRevision(input: RevisionInput): RevisionImpact {
  const old = input.old;
  const nextGoal = input.next.goal ?? old.goal;
  const nextTarget = input.next.target ?? old.target;
  const nextAllowed = input.next.allowedPaths ?? old.allowedPaths;
  const nextRequested = input.next.requestedPaths ?? old.requestedPaths ?? [];
  const oldRequested = old.requestedPaths ?? [];
  const nextRisk = input.next.risk ?? old.risk;
  const nextDefinition = input.next.definitionDigest ?? old.definitionDigest;
  const changes = {
    goal: nextGoal !== old.goal,
    target: nextTarget !== old.target,
    scope: !samePaths(nextAllowed, old.allowedPaths) || !samePaths(nextRequested, oldRequested),
    risk: nextRisk !== old.risk,
    definition: nextDefinition !== old.definitionDigest,
  };
  const changed = Object.values(changes).some(Boolean);
  const artifacts = input.artifacts ?? [];
  if (!changed) {
    const artifactDecisions: Record<string, { decision: RevisionDecision; reason: string }> = {};
    for (const artifact of artifacts) artifactDecisions[artifact.id] = { decision: 'reuse', reason: 'revision_unchanged' };
    return {
      changed: false,
      changes,
      requiresG0: false,
      artifacts: artifactDecisions,
      reuseIds: artifacts.map((artifact) => artifact.id),
      invalidatedIds: [],
      replayRequiredIds: [],
      approvalsDecision: 'reuse',
      reviewsDecision: 'reuse',
      checksDecision: 'reuse',
      reason: 'no_effective_revision',
    };
  }
  const reason = changes.target
    ? 'target_changed'
    : changes.scope
      ? 'scope_changed'
      : changes.risk
        ? 'risk_changed'
        : changes.definition
          ? 'definition_changed'
          : 'goal_changed';
  const requiresG0 = changes.target || changes.scope || changes.risk || changes.definition;
  const artifactDecisions: Record<string, { decision: RevisionDecision; reason: string }> = {};
  const reuseIds: string[] = [];
  const invalidatedIds: string[] = [];
  const replayRequiredIds: string[] = [];
  for (const artifact of artifacts) {
    if (requiresG0) {
      artifactDecisions[artifact.id] = { decision: 'invalidated', reason };
      invalidatedIds.push(artifact.id);
      continue;
    }
    const hasInputs = artifact.inputDigests !== undefined && Object.keys(artifact.inputDigests).length > 0;
    if (artifact.type === 'requirements' || artifact.type === 'spec' || artifact.type === 'plan' || artifact.type === 'review') {
      artifactDecisions[artifact.id] = { decision: 'invalidated', reason: 'goal_changed' };
      invalidatedIds.push(artifact.id);
    } else if (hasInputs) {
      artifactDecisions[artifact.id] = { decision: 'replayRequired', reason: 'goal_inputs_replay_required' };
      replayRequiredIds.push(artifact.id);
    } else {
      artifactDecisions[artifact.id] = { decision: 'invalidated', reason: 'goal_changed' };
      invalidatedIds.push(artifact.id);
    }
  }
  return {
    changed: true,
    changes,
    requiresG0,
    artifacts: artifactDecisions,
    reuseIds,
    invalidatedIds,
    replayRequiredIds,
    approvalsDecision: 'invalidated',
    reviewsDecision: 'invalidated',
    checksDecision: requiresG0 ? 'invalidated' : 'replayRequired',
    reason,
  };
}
