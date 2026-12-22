import path from 'node:path';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { createWorkflowHost } from './src/integrations/host.ts';
import { PlaybookRegistry } from './src/playbooks/schema.ts';
import { WorkflowRegistryV2 } from './src/registry/v2.ts';
import { registryManagedDefaults } from './src/playbooks/defaults-v2.ts';
import { loadWorkflowDirectories } from './src/playbooks/loader.ts';
import { FEATURE_STANDARD, PLAN_COMMAND, builtinPlaybooks } from './src/playbooks/builtin.ts';
import { createProductionEvidence } from './src/integrations/production-evidence.ts';
import { createPackedPlanPorts } from './src/integrations/packed-plan.ts';
import { createSubagentsRuntimePorts } from './src/integrations/runtime-ports.ts';
import { createGateClient } from './src/integrations/gate.ts';

export default function piWorkflowExtension(pi: ExtensionAPI): void {
  const agentDir = process.env.PI_CODING_AGENT_DIR ?? path.join(homedir(), '.pi', 'agent');
  const playbooks = new PlaybookRegistry(builtinPlaybooks());
  const managedById = new Map(registryManagedDefaults().map((entry) => [entry.id, entry]));
  const packageWorkflows = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'workflows');
  const definitionSources = new Map<string, 'package' | 'global' | 'project'>();
  for (const entry of loadWorkflowDirectories([packageWorkflows])) definitionSources.set(entry.id, 'package');
  for (const entry of loadWorkflowDirectories([path.join(agentDir, 'workflows')])) definitionSources.set(entry.id, 'global');
  const loadedOverrides = loadWorkflowDirectories([packageWorkflows, path.join(agentDir, 'workflows')]);
  for (const override of loadedOverrides) if (override.kind === 'managed') managedById.set(override.id, override);
  const registry = new WorkflowRegistryV2({ playbooks, managed: [...managedById.values()] });
  const applyDirects = (entries: readonly typeof loadedOverrides[number][]) => {
    for (const override of entries) {
      if (override.kind !== 'direct') continue;
      try { registry.replace(override); } catch { try { registry.add(override); } catch { /* isolate invalid override */ } }
    }
  };
  applyDirects(loadedOverrides);
  const evidence = createProductionEvidence(agentDir);
  pi.on('session_start', (_event, ctx) => {
    if (typeof (ctx as { isProjectTrusted?: unknown }).isProjectTrusted !== 'function' || !(ctx as { isProjectTrusted(): boolean }).isProjectTrusted()) return undefined;
    let projectRoots: string[] = [];
    try {
      const settings = JSON.parse(readFileSync(path.join(agentDir, 'workflows', 'settings.json'), 'utf8')) as { projectRoots?: unknown };
      if (Array.isArray(settings.projectRoots)) projectRoots = settings.projectRoots.filter((root): root is string => typeof root === 'string');
    } catch { return undefined; }
    let cwd: string;
    try { cwd = realpathSync(ctx.cwd); } catch { return undefined; }
    if (!projectRoots.some((root) => { try { return realpathSync(root) === cwd; } catch { return false; } })) return undefined;
    const loadedOverrides = loadWorkflowDirectories([path.join(cwd, '.pi', 'workflows')]);
    for (const override of loadedOverrides) {
      definitionSources.set(override.id, 'project');
      try { registry.replace(override); } catch { try { registry.add(override); } catch { /* invalid duplicate stays isolated */ } }
    }
    return undefined;
  });

  const autoInline = (() => {
    try {
      const settings = JSON.parse(readFileSync(path.join(agentDir, 'workflows', 'settings.json'), 'utf8')) as { autoInline?: unknown };
      const value = settings.autoInline;
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
      const record = value as { enabled?: unknown; roots?: unknown };
      if (Object.keys(record).some((key) => key !== 'enabled' && key !== 'roots')) return undefined;
      if (record.enabled !== true || !Array.isArray(record.roots) || record.roots.some((root) => typeof root !== 'string')) return undefined;
      const roots = record.roots.map((root) => { try { return realpathSync(root as string); } catch { return undefined; } });
      if (roots.length === 0 || roots.some((root) => root === undefined)) return undefined;
      return { enabled: true, roots: roots as string[] };
    } catch {
      return undefined;
    }
  })();
  const plan = createPackedPlanPorts(pi as never, { specPath: process.env.PI_WORKFLOW_PLAN_SPEC });
  createWorkflowHost(pi as never, {
    agentDir,
    playbooks,
    defaultPlaybookId: FEATURE_STANDARD.id,
    planPlaybookId: PLAN_COMMAND.id,
    ...((): { gate?: { query(): Promise<{ busy: boolean }> } } => { try { return { gate: createGateClient(pi as never) }; } catch { return {}; } })(),
    autoPlaybook: true,
    registry,
    definitionSources,
    autoActivate: true,
    ...(autoInline === undefined ? {} : { autoInline }),
    annotate: process.env.PI_WORKFLOW_ANNOTATE === 'off' ? false : 'auto',
    evidence,
    enforceProductionGates: true,
    repair: { maxRounds: 3 },
    ...(plan === undefined ? {} : { plan }),
    runtime: createSubagentsRuntimePorts(pi as never),
  });
}
