#!/usr/bin/env bun
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { candidateBinding, resolveCandidateBundles } from '../probes/h7-candidate-binding.mjs';

const apply = process.argv.includes('--apply');
const agentDir = process.env.PI_CODING_AGENT_DIR ?? path.join(process.env.HOME, '.pi', 'agent');
const stamp = new Date().toISOString().replace(/[:.]/gu, '-');
const backupDir = path.join(agentDir, 'backups', `h6-offline-${stamp}`);
const evidenceFile = path.resolve(process.env.H6_CLOSE_OUT ?? 'docs/acceptance/2026-12-11-h6/offline-close.json');
const read = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; } };
const runsRoot = path.join(agentDir, 'workflows/v2/runs');
const runtimeV2 = path.join(agentDir, 'subagents/runtime-v2');
const listJson = (dir) => existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => ({ name, value: read(path.join(dir, name)) })).filter((entry) => entry.value !== undefined) : [];

const runs = existsSync(runsRoot) ? readdirSync(runsRoot).flatMap((id) => {
  const state = read(path.join(runsRoot, id, 'state.json'))?.state;
  return state === undefined ? [] : [{ id, dir: path.join(runsRoot, id), status: state.status, sessionId: state.sessionId, revision: state.revision }];
}) : [];
const owners = listJson(path.join(runtimeV2, 'owners')).map((entry) => ({ ...entry.value }));
const workspaces = listJson(path.join(runtimeV2, 'workspaces')).map((entry) => ({ ...entry.value }));
const activeRuns = runs.filter((run) => ['ready', 'running', 'waiting_approval', 'waiting_subagent', 'verifying'].includes(run.status));
const activeOwners = owners.filter((owner) => owner.state !== 'closed');
const activeWorkspaces = workspaces.filter((ws) => ws.state !== 'closed');

const candidateBundles = resolveCandidateBundles(process.cwd());
const { WorkflowStore } = await import(pathToFileURL(path.join(candidateBundles.packages.workflow.packageDir, 'src/storage/store.ts')).href);
const { OwnerStore } = await import(pathToFileURL(path.join(candidateBundles.packages.subagents.packageDir, 'src/storage/owner-store.ts')).href);
const { ManagedWorkspaces } = await import(pathToFileURL(path.join(candidateBundles.packages.subagents.packageDir, 'src/worktree/managed.ts')).href);
const receipt = { generatedAt: new Date().toISOString(), binding: candidateBinding(process.cwd(), { loaded: candidateBundles.loaded }), apply, agentDir, backupDir, activeRuns, activeOwners, activeWorkspaces, cancelled: [], closedOwners: [], closedWorkspaces: [], errors: [] };
if (apply) {
  mkdirSync(backupDir, { recursive: true });
  if (existsSync(runsRoot)) cpSync(runsRoot, path.join(backupDir, 'runs'), { recursive: true });
  if (existsSync(path.join(runtimeV2, 'owners'))) cpSync(path.join(runtimeV2, 'owners'), path.join(backupDir, 'owners'), { recursive: true });
  if (existsSync(path.join(runtimeV2, 'workspaces'))) cpSync(path.join(runtimeV2, 'workspaces'), path.join(backupDir, 'workspaces'), { recursive: true });
  writeFileSync(path.join(backupDir, 'receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`);

  for (const run of activeRuns) {
    try {
      const runState = new WorkflowStore(run.dir).apply({ type: 'CANCEL' });
      receipt.cancelled.push({ id: run.id, status: runState.run.status });
    } catch (error) { receipt.errors.push({ kind: 'run', id: run.id, error: String(error) }); }
  }
  const ownersStore = new OwnerStore(agentDir);
  for (const owner of activeOwners) {
    try { receipt.closedOwners.push({ ownerRef: owner.ownerRef, state: ownersStore.offlineClose(owner.ownerRef).state }); }
    catch (error) { receipt.errors.push({ kind: 'owner', ref: owner.ownerRef, error: String(error) }); }
  }
  for (const ws of activeWorkspaces) {
    try {
      const repoRoot = path.dirname(ws.repoCommonDir);
      if (!existsSync(repoRoot)) throw new Error(`repo root missing: ${repoRoot}`);
      const closed = new ManagedWorkspaces({ agentDir, repoRoot }).close({ operationId: `h6-offline-close-${ws.workspaceId}`, ref: { workspaceId: ws.workspaceId, generation: ws.generation }, disposition: 'retain' });
      receipt.closedWorkspaces.push({ workspaceId: ws.workspaceId, state: closed.state });
    } catch (error) { receipt.errors.push({ kind: 'workspace', id: ws.workspaceId, error: String(error) }); }
  }
}
mkdirSync(path.dirname(evidenceFile), { recursive: true });
writeFileSync(evidenceFile, `${JSON.stringify(receipt, null, 2)}\n`);
console.log(JSON.stringify({ apply, activeRuns: activeRuns.length, activeOwners: activeOwners.length, activeWorkspaces: activeWorkspaces.length, cancelled: receipt.cancelled.length, closedOwners: receipt.closedOwners.length, closedWorkspaces: receipt.closedWorkspaces.length, errors: receipt.errors }, null, 2));
if (receipt.errors.length > 0) process.exitCode = 1;
