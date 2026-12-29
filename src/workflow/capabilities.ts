export type CapabilityStatus = 'available' | 'missing' | 'external-denied' | 'formal-action-unauthorized';

export interface CapabilityDecision {
  readonly status: CapabilityStatus;
  readonly allowed: boolean;
  readonly reason?: string;
}

export const PLAN_READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'read', 'grep', 'find', 'glob', 'ls', 'web_search', 'workflow',
  'research_read', 'surf_read', 'surf_oracle_status', 'surf_oracle_result', 'surf_oracle_ask',
]);

/** 仅表达能力/权限状态，不承载工作流质量规则或第二张工具白名单。 */
export function classifyToolCapability(input: {
  readonly toolName: string;
  readonly planMode?: boolean;
  readonly autoPending?: boolean;
  readonly explicitUseGuard?: boolean;
  readonly workflowStateBlocked?: boolean;
  readonly readOnlyTools?: ReadonlySet<string>;
  readonly planReadOnlyTools?: ReadonlySet<string>;
  readonly missing?: boolean;
  readonly externalDenied?: string;
}): CapabilityDecision {
  if (input.externalDenied !== undefined) {
    return { status: 'external-denied', allowed: false, reason: `external policy denied ${input.toolName}: ${input.externalDenied}` };
  }
  if (input.missing === true) {
    return { status: 'missing', allowed: false, reason: `tool capability missing: ${input.toolName}` };
  }
  if (input.planMode === true) {
    const allowed = (input.planReadOnlyTools ?? PLAN_READ_ONLY_TOOLS).has(input.toolName);
    return allowed
      ? { status: 'available', allowed: true }
      : { status: 'formal-action-unauthorized', allowed: false, reason: `plan mode blocks tool ${input.toolName} in current workflow state` };
  }
  if (input.workflowStateBlocked === true) {
    if ((input.readOnlyTools ?? new Set<string>()).has(input.toolName)) return { status: 'available', allowed: true };
    return { status: 'formal-action-unauthorized', allowed: false, reason: `current workflow state blocks ${input.toolName}` };
  }
  if (input.autoPending === true || input.explicitUseGuard === true) {
    if ((input.readOnlyTools ?? new Set<string>()).has(input.toolName)) return { status: 'available', allowed: true };
    return {
      status: 'formal-action-unauthorized',
      allowed: false,
      reason: input.autoPending === true
        ? `formal action ${input.toolName} requires managed workflow selection in Auto mode`
        : `formal action ${input.toolName} is not authorized after failed workflow activation`,
    };
  }
  return { status: 'available', allowed: true };
}
