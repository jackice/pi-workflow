import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

export default function h7ReviewDriver(pi) {
  pi.registerTool({
    name: 'h7_auto_review',
    label: 'H7 Auto Review',
    description: 'Review the active run draft using the digest read from drafts.json; no model-supplied digest.',
    parameters: {
      type: 'object',
      properties: { reviewer: { type: 'string' }, verdict: { type: 'string' } },
      required: ['reviewer', 'verdict'],
      additionalProperties: false,
    },
    async execute(_id, params, _signal, _update, ctx) {
      const agentDir = process.env.PI_CODING_AGENT_DIR;
      if (agentDir === undefined) return { content: [{ type: 'text', text: 'PI_CODING_AGENT_DIR missing' }], isError: true };
      const runsRoot = path.join(agentDir, 'workflows/v2/runs');
      const runDir = readdirSync(runsRoot).sort().at(-1);
      if (runDir === undefined) return { content: [{ type: 'text', text: 'no run' }], isError: true };
      const draftsFile = path.join(runsRoot, runDir, 'drafts.json');
      if (!existsSync(draftsFile)) return { content: [{ type: 'text', text: 'no drafts' }], isError: true };
      const drafts = JSON.parse(readFileSync(draftsFile, 'utf8'));
      const artifact = (drafts.artifacts ?? []).filter((entry) => String(entry.id).startsWith(`${runDir}:`)).at(-1);
      if (artifact === undefined) return { content: [{ type: 'text', text: 'no artifact' }], isError: true };
      return await ctx.executeTool('workflow', {
        action: 'review',
        artifactId: artifact.id,
        reviewer: params.reviewer === 'independent' ? 'independent' : 'primary',
      });
    },
  });
}
