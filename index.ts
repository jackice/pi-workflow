import path from 'node:path';
import { homedir } from 'node:os';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { createV3WorkflowHost } from './src/workflow/host.ts';

export default function piWorkflowExtension(pi: ExtensionAPI): void {
  const agentDir = process.env.PI_CODING_AGENT_DIR ?? path.join(homedir(), '.pi', 'agent');
  createV3WorkflowHost(pi as never, { agentDir });
}
