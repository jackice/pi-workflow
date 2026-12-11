import path from 'node:path';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { createWorkflowHost } from './src/integrations/host.ts';
import { PlaybookRegistry } from './src/playbooks/schema.ts';
import { WorkflowRegistryV2, bugFixFixture } from './src/registry/v2.ts';
import { registryManagedDefaults } from './src/playbooks/defaults-v2.ts';
import { loadWorkflowDirectories } from './src/playbooks/loader.ts';
import { FEATURE_STANDARD, PLAN_COMMAND, builtinPlaybooks } from './src/playbooks/builtin.ts';
import { captureGitBaseline } from './src/evidence/scope.ts';
import { createHash } from 'node:crypto';
import type { GateContext } from './src/core/gates.ts';
import { createPackedPlanPorts } from './src/integrations/packed-plan.ts';
import { createSubagentsRuntimePorts } from './src/integrations/runtime-ports.ts';
import { createGateClient } from './src/integrations/gate.ts';
import { runH2E2E } from './src/integrations/e2e.ts';

export default function piWorkflowExtension(pi: ExtensionAPI): void {
  const agentDir = process.env.PI_CODING_AGENT_DIR ?? path.join(homedir(), '.pi', 'agent');
  const playbooks = new PlaybookRegistry(builtinPlaybooks());
  const managedById = new Map([...registryManagedDefaults(), bugFixFixture()].map((entry) => [entry.id, entry]));
  const packageWorkflows = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'workflows');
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
  const evidence = (ctx: { cwd: string }): Omit<GateContext, 'run'> => {
    const baseline = captureGitBaseline(ctx.cwd);
    return {
      scope: { revision: 1, digest: baseline.digest, baseClean: baseline.statusZ.length === 0 },
      checks: [],
      handoff: { permitted: false, reasons: ['HANDOFF_PORT_UNAVAILABLE'] },
    };
  };
  const plan = createPackedPlanPorts(pi as never, { specPath: process.env.PI_WORKFLOW_PLAN_SPEC });
  createWorkflowHost(pi as never, {
    agentDir,
    playbooks,
    defaultPlaybookId: FEATURE_STANDARD.id,
    planPlaybookId: PLAN_COMMAND.id,
    ...((): { gate?: { query(): Promise<{ busy: boolean }> } } => { try { return { gate: createGateClient(pi as never) }; } catch { return {}; } })(),
    autoPlaybook: true,
    registry,
    autoActivate: true,
    ...(process.env.PI_WORKFLOW_AUTOINLINE === '1' ? { autoInline: { enabled: true, roots: [process.env.PI_WORKFLOW_AUTOINLINE_ROOT ?? process.cwd()] } } : {}),
    annotate: process.env.PI_WORKFLOW_ANNOTATE === 'off' ? false : 'auto',
    evidence,
    entry: (_ctx, input) => input.risk === 'complex'
      ? { goalDigest: createHash('sha256').update(input.goal).digest('hex'), scopeDigest: createHash('sha256').update(input.goal).digest('hex') }
      : undefined,
    repair: { maxRounds: 3 },
    autoBugFixAvailable: (ctx: { cwd: string }) => ['calc.js', 'calc.fixed.js', 'test.mjs'].every((file) => existsSync(path.join(ctx.cwd, file))),
    autoBugFix: async (ctx: { cwd: string }, run: { id: string }) => {
      const evidenceDir = path.join(agentDir, 'auto-bugfix', run.id);
      return runH2E2E({ root: ctx.cwd, evidenceDir, outputFile: path.join(evidenceDir, 'result.json'), run: run as never });
    },
    ...(plan === undefined ? {} : { plan }),
    runtime: createSubagentsRuntimePorts(pi as never),
  });
  pi.on('session_start', (_event, ctx) => {
    if (process.env.PI_WORKFLOW_DEBUG_TRUST === '1') console.error(`[h4-trust] trusted=${(ctx as { isProjectTrusted?(): boolean }).isProjectTrusted?.()} cwd=${ctx.cwd}`);
    if (typeof (ctx as { isProjectTrusted?: unknown }).isProjectTrusted !== 'function' || !(ctx as { isProjectTrusted(): boolean }).isProjectTrusted()) return undefined;
    let projectRoots: string[] = [];
    try {
      const settings = JSON.parse(readFileSync(path.join(agentDir, 'workflows', 'settings.json'), 'utf8')) as { projectRoots?: unknown };
      if (Array.isArray(settings.projectRoots)) projectRoots = settings.projectRoots.filter((root): root is string => typeof root === 'string');
    } catch { return undefined; }
    let cwd: string;
    try { cwd = realpathSync(ctx.cwd); } catch { return undefined; }
    if (process.env.PI_WORKFLOW_DEBUG_TRUST === '1') console.error(`[h4-trust] roots=${JSON.stringify(projectRoots)} cwd=${cwd}`);
    if (!projectRoots.some((root) => { try { return realpathSync(root) === cwd; } catch { return false; } })) return undefined;
    const loadedOverrides = loadWorkflowDirectory(path.join(cwd, '.pi', 'workflows'));
    if (process.env.PI_WORKFLOW_DEBUG_TRUST === '1') console.error(`[h4-trust] overrides=${loadedOverrides.map((entry) => entry.id).join(',')}`);
    for (const override of loadedOverrides) {
      try { registry.replace(override); } catch { try { registry.add(override); } catch { /* invalid duplicate stays isolated */ } }
    }
    return undefined;
  });

  pi.registerCommand('h2-e2e', {
    description: 'Run the packed H2-05 end-to-end fixture',
    async handler(_args, ctx) {
      try {
        const output = path.join(agentDir, 'h2-e2e.json');
        const result = await runH2E2E({ root: ctx.cwd, evidenceDir: path.join(agentDir, 'h2-e2e-evidence'), outputFile: output });
        ctx.ui.notify(`h2-e2e ${result.status}${result.reasons.length === 0 ? '' : `: ${result.reasons.join(', ')}`}`, result.status === 'completed' ? 'info' : 'error');
      } catch (error) {
        ctx.ui.notify(`h2-e2e failed: ${error instanceof Error ? error.message : String(error)}`, 'error');
      }
    },
  });
}
