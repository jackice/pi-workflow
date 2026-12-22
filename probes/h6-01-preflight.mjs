import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';
const repo = process.cwd();
const candidateBundles = resolveCandidateBundles(repo);
const agentDir = process.env.PI_CODING_AGENT_DIR ?? path.join(process.env.HOME, '.pi', 'agent');
const out = path.resolve(process.env.H6_PREFLIGHT_OUT ?? 'docs/acceptance/2026-12-11-h6/preflight.json');
const read = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; } };
const settings = read(path.join(agentDir, 'settings.json')) ?? {};
const packages = [];
for (const source of settings.packages ?? []) {
  if (!String(source).startsWith('npm:')) continue;
  const spec = String(source).slice(4);
  const name = spec.startsWith('@') ? spec.split('@').slice(0, 2).join('@') : spec.split('@')[0];
  const pkg = read(path.join(agentDir, 'npm/node_modules', name, 'package.json'));
  packages.push({ source, name, version: pkg?.version ?? 'missing' });
}
const runsRoot = path.join(agentDir, 'workflows/v2/runs');
const runs = existsSync(runsRoot) ? readdirSync(runsRoot).flatMap((id) => {
  const state = read(path.join(runsRoot, id, 'state.json'));
  const run = state?.state;
  return run === undefined ? [] : [{ id, status: run.status, sessionId: run.sessionId, revision: run.revision, stage: run.cursor?.stageId }];
}) : [];
const runtimeV2 = path.join(agentDir, 'subagents/runtime-v2');
const list = (dir) => existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => read(path.join(dir, name))).filter(Boolean) : [];
const owners = list(path.join(runtimeV2, 'owners')).map((owner) => ({ ownerRef: owner.ownerRef, state: owner.state, operationId: owner.openOperationId, generation: owner.generation }));
const workspaces = list(path.join(runtimeV2, 'workspaces')).map((ws) => ({ workspaceId: ws.workspaceId, state: ws.state, ownerRef: ws.ownerRef, generation: ws.generation }));
const activeRuns = runs.filter((run) => ['ready', 'running', 'waiting_approval', 'waiting_subagent', 'verifying'].includes(run.status));
const activeOwners = owners.filter((owner) => owner.state !== 'closed');
const activeWorkspaces = workspaces.filter((ws) => ws.state !== 'closed');
const result = {
  generatedAt: new Date().toISOString(),
  binding: candidateBinding(repo, { loaded: candidateBundles.loaded }),
  agentDir,
  packages,
  workflows: { total: runs.length, active: activeRuns, all: runs },
  runtime: { owners: owners.length, activeOwners, workspaces: workspaces.length, activeWorkspaces },
  blockers: [
    ...activeRuns.map((run) => `ACTIVE_RUN:${run.id}:${run.status}`),
    ...activeOwners.map((owner) => `ACTIVE_OWNER:${owner.ownerRef}`),
    ...activeWorkspaces.map((ws) => `ACTIVE_WORKSPACE:${ws.workspaceId}:${ws.state}`),
  ],
  readyForMigration: activeRuns.length === 0 && activeOwners.length === 0 && activeWorkspaces.length === 0,
};
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ packages: packages.length, runs: runs.length, activeRuns: activeRuns.length, activeOwners: activeOwners.length, activeWorkspaces: activeWorkspaces.length, readyForMigration: result.readyForMigration, blockers: result.blockers }, null, 2));
if (!result.readyForMigration) process.exitCode = 2;
