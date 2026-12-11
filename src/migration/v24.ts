import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

export interface V24Inspection {
  readonly legacyKeys: readonly string[];
  readonly legacyListeners: readonly string[];
  readonly stalePins: readonly { readonly file: string; readonly workflowId: string }[];
  readonly planPreferences: readonly string[];
  readonly activeRuns: readonly string[];
  readonly activeOwners: readonly string[];
  readonly activeWorkspaces: readonly string[];
  readonly actions: readonly string[];
  readonly blockers: readonly string[];
  readonly canUpgrade: boolean;
  readonly noop: boolean;
}

const LEGACY_KEYS = ['workflow', 'workflows', 'playbook', 'playbooks', 'workflowMode', 'workflowPlaybook', 'mode'];

function listJson(dir: string): unknown[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.endsWith('.json')).flatMap((name) => {
    try { return [JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as unknown]; } catch { return []; }
  });
}

/** 只读 v2.4 迁移盘点；不写配置、不执行转换。 */
export function inspectV24Migration(input: { agentDir: string; settings: Record<string, unknown>; catalogIds: readonly string[] }): V24Inspection {
  const legacyKeys = LEGACY_KEYS.filter((key) => input.settings[key] !== undefined);
  const listenersDir = path.join(input.agentDir, 'extensions');
  const knownListeners = ['workflow-projection.ts', 'review.ts', 'todos.ts'];
  const legacyListeners = knownListeners.filter((name) => existsSync(path.join(listenersDir, name)));
  const sessionsDir = path.join(input.agentDir, 'workflows/v2/sessions');
  const stalePins: Array<{ file: string; workflowId: string }> = [];
  const planPreferences: string[] = [];
  for (const file of existsSync(sessionsDir) ? readdirSync(sessionsDir).filter((name) => name.endsWith('.json')) : []) {
    try {
      const value = JSON.parse(readFileSync(path.join(sessionsDir, file), 'utf8')) as { selection?: { kind?: string; workflowId?: string }; executionConstraint?: string };
      if (value.selection?.kind === 'pinned' && typeof value.selection.workflowId === 'string' && !input.catalogIds.includes(value.selection.workflowId)) stalePins.push({ file, workflowId: value.selection.workflowId });
      if (value.executionConstraint === 'plan') planPreferences.push(file);
    } catch { /* invalid preference is reported by the runtime, not rewritten here */ }
  }
  const runsRoot = path.join(input.agentDir, 'workflows/v2/runs');
  const activeRuns = existsSync(runsRoot) ? readdirSync(runsRoot).flatMap((id) => {
    try {
      const state = JSON.parse(readFileSync(path.join(runsRoot, id, 'state.json'), 'utf8')) as { state?: { status?: string } };
      return ['ready', 'running', 'waiting_approval', 'waiting_subagent', 'verifying', 'blocked'].includes(state.state?.status ?? '') ? [`${id}:${state.state?.status}`] : [];
    } catch { return []; }
  }) : [];
  const owners = listJson(path.join(input.agentDir, 'subagents/runtime-v2/owners')) as Array<{ ownerRef?: string; state?: string }>;
  const workspaces = listJson(path.join(input.agentDir, 'subagents/runtime-v2/workspaces')) as Array<{ workspaceId?: string; state?: string }>;
  const activeOwners = owners.filter((owner) => owner.state !== 'closed' && owner.ownerRef !== undefined).map((owner) => owner.ownerRef as string);
  const activeWorkspaces = workspaces.filter((ws) => ws.state !== 'closed' && ws.workspaceId !== undefined).map((ws) => ws.workspaceId as string);
  const blockers = [
    ...activeRuns.map((run) => `ACTIVE_RUN:${run}`),
    ...activeOwners.map((owner) => `ACTIVE_OWNER:${owner}`),
    ...activeWorkspaces.map((ws) => `ACTIVE_WORKSPACE:${ws}`),
  ];
  const actions = [
    ...legacyKeys.map((key) => `REMOVE_LEGACY_KEY:${key}`),
    ...legacyListeners.map((name) => `ARCHIVE_LEGACY_LISTENER:${name}`),
    ...stalePins.map((pin) => `DROP_STALE_PIN:${pin.file}:${pin.workflowId}`),
    ...planPreferences.map((file) => `KEEP_PLAN_PREFERENCE:${file}`),
  ];
  return { legacyKeys, legacyListeners, stalePins, planPreferences, activeRuns, activeOwners, activeWorkspaces, actions, blockers, canUpgrade: blockers.length === 0, noop: actions.length === 0 && blockers.length === 0 };
}
