import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

function reviewDraft(reviewer, ctx) {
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
  return ctx.executeTool('workflow', {
    action: 'review',
    artifactId: artifact.id,
    reviewer,
  });
}

export default function h7ReviewDriver(pi) {
  pi.registerTool({
    name: 'h7_auto_review',
    label: 'H7 Auto Review',
    description: 'Review the active run draft using the digest read from drafts.json; no model-supplied digest.',
    parameters: {
      type: 'object',
      properties: { reviewer: { type: 'string', enum: ['primary', 'independent'] } },
      required: ['reviewer'],
      additionalProperties: false,
    },
    async execute(_id, params, _signal, _update, ctx) {
      return reviewDraft(params.reviewer, ctx);
    },
  });
  pi.registerCommand('h7-review', {
    description: 'Run a host-issued draft review: /h7-review primary|independent',
    async handler(args, ctx) {
      const reviewer = args.trim() === 'independent' ? 'independent' : 'primary';
      const result = await reviewDraft(reviewer, ctx);
      const agentDir = process.env.PI_CODING_AGENT_DIR;
      if (agentDir !== undefined) appendFileSync(path.join(agentDir, 'h7-review-results.jsonl'), `${JSON.stringify(result)}\n`);
      return result;
    },
  });
}
