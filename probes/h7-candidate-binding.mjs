import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

const sha = (file) => existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : undefined;

export function candidateBinding(repo, options = {}) {
  const convergenceCandidate = path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/candidate/result.json');
  const candidatePath = process.env.H7_CANDIDATE_RESULT ?? (existsSync(convergenceCandidate) ? convergenceCandidate : path.join(repo, 'docs/acceptance/2026-12-11-h7/candidate/result.json'));
  const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
  const workflow = candidate.packages.workflow;
  const subagents = candidate.packages.subagents;
  const gate = candidate.packages.gate;
  return {
    candidateHead: workflow.gitHead,
    workflowTarballSha256: workflow.sha256,
    workflowBundleSha256: workflow.files?.['bundle/index.js'] ?? sha(process.env.H7_WORKFLOW_BUNDLE ?? path.join(repo, 'bundle/index.js')),
    subagentsBundleSha256: subagents.files?.['bundle/index.js'] ?? sha(process.env.H7_SUBAGENTS_BUNDLE ?? path.join(repo, '../pi-subagents/bundle/index.js')),
    gateSha256: gate.files?.['index.ts'] ?? sha(process.env.H7_GATE_BUNDLE ?? path.join(repo, '../pi-approval-gate/index.ts')),
    workflowLoaded: options.workflowLoaded !== false,
  };
}
