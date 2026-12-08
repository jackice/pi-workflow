import path from 'node:path';
import { homedir } from 'node:os';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { createWorkflowHost } from './src/integrations/host.ts';
import { PlaybookRegistry } from './src/playbooks/schema.ts';
import { FEATURE_STANDARD, PLAN_COMMAND } from './src/playbooks/builtin.ts';
import { runH2E2E } from './src/integrations/e2e.ts';

export default function piWorkflowExtension(pi: ExtensionAPI): void {
  const agentDir = process.env.PI_CODING_AGENT_DIR ?? path.join(homedir(), '.pi', 'agent');
  const playbooks = new PlaybookRegistry([FEATURE_STANDARD, PLAN_COMMAND]);
  createWorkflowHost(pi as never, {
    agentDir,
    playbooks,
    defaultPlaybookId: FEATURE_STANDARD.id,
    planPlaybookId: PLAN_COMMAND.id,
    repair: { maxRounds: 3 },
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
