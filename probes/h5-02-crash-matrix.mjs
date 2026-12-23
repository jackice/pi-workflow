import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const subagents = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const evidence = process.env.H5_CRASH_EVIDENCE ?? path.join(repo, 'docs/acceptance/2026-12-11-h5/crash');
const candidatePath = process.env.H7_CANDIDATE_RESULT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/candidate/result.json');
const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
const work = `/tmp/h5-02-matrix-${process.pid}-${Date.now()}`;
mkdirSync(evidence, { recursive: true }); mkdirSync(work, { recursive: true });
const inventory = JSON.parse(readFileSync(path.join(evidence, 'inventory.json'), 'utf8'));
const run = (command, args, options = {}) => spawnSync(command, args, { encoding: 'utf8', ...options });
const scenarios = [];

function record(name, result, kind, extra = {}) {
  scenarios.push({ name, kind, exitCode: result.status, signal: result.signal ?? null, stdout: (result.stdout ?? '').slice(-2000), stderr: (result.stderr ?? '').slice(-4000), ...extra });
}

{
  const dir = path.join(evidence, 'h1-parent-crash');
  const result = run('node', [path.join(repo, 'probes/h1-crash-probe-v251.mjs')], { cwd: repo, env: { ...process.env, H1_CRASH_EVIDENCE: dir, H1_CRASH_WORK: path.join(work, 'h1') }, timeout: 120000 });
  writeFileSync(path.join(dir, 'matrix-run.log'), `${result.stdout ?? ''}\n---STDERR---\n${result.stderr ?? ''}`);
  record('h1-parent-crash', result, 'packed', { evidence: dir, summary: existsSync(path.join(dir, 'result.json')) ? JSON.parse(readFileSync(path.join(dir, 'result.json'), 'utf8')) : undefined });
}
{
  const dir = path.join(evidence, 'managed-check');
  const result = run('node', [path.join(repo, 'probes/h3-managed-check-probe.mjs')], { cwd: repo, env: { ...process.env, H3_EVIDENCE: dir, H3_WORK: path.join(work, 'h3') }, timeout: 180000 });
  writeFileSync(path.join(dir, 'matrix-run.log'), `${result.stdout ?? ''}\n---STDERR---\n${result.stderr ?? ''}`);
  record('managed-check-crash-recover', result, 'packed', { evidence: dir, summary: existsSync(path.join(dir, 'result.json')) ? JSON.parse(readFileSync(path.join(dir, 'result.json'), 'utf8')) : undefined });
}
{
  const files = ['tests/unit/runtime-recovery.test.ts', 'tests/integration/real-crash-recovery.test.ts', 'tests/integration/parent-crash-recovery.test.ts', 'tests/integration/load-order.test.ts'].map((file) => path.join(subagents, file));
  const result = run('node', ['--test', '--test-concurrency=1', ...files], { cwd: subagents, env: { ...process.env, PI_SUBAGENTS_TEST_HOOKS: '1' }, timeout: 180000 });
  const log = path.join(evidence, 'subagents-crash-tests.log');
  writeFileSync(log, `${result.stdout ?? ''}\n---STDERR---\n${result.stderr ?? ''}`);
  record('subagents-receipt-claim-cancel-repair', result, 'source-tests-non-candidate', { evidence: log, note: 'runs sibling repo tests; not a candidate artifact' });
}
{
  const result = run('node', [path.join(repo, 'probes/h5-02-combined-recovery.mjs')], { cwd: repo, env: { ...process.env, H5_COMBINED_EVIDENCE: path.join(evidence, 'combined') }, timeout: 180000 });
  const combinedDir = path.join(evidence, 'combined');
  writeFileSync(path.join(combinedDir, 'matrix-run.log'), `${result.stdout ?? ''}\n---STDERR---\n${result.stderr ?? ''}`);
  record('combined-offline-recovery', result, 'packed', { evidence: combinedDir, summary: existsSync(path.join(combinedDir, 'result.json')) ? JSON.parse(readFileSync(path.join(combinedDir, 'result.json'), 'utf8')) : undefined });
}
{
  const dir = path.join(evidence, 'a03-a05');
  const result = run('node', [path.join(repo, 'probes/h5-02-a03-a05-probe.mjs')], { cwd: repo, env: { ...process.env, H5_A03_A05_EVIDENCE: path.join(evidence, 'a03-a05') }, timeout: 120000 });
  writeFileSync(path.join(dir, 'matrix-run.log'), `${result.stdout ?? ''}\n---STDERR---\n${result.stderr ?? ''}`);
  record('a03-a05-packed', result, 'packed', { evidence: dir, summary: existsSync(path.join(dir, 'result.json')) ? JSON.parse(readFileSync(path.join(dir, 'result.json'), 'utf8')) : undefined });
}
{
  const dir = path.join(evidence, 'workspace');
  const result = run('node', [path.join(repo, 'probes/h5-02-workspace-probe.mjs')], { cwd: repo, env: { ...process.env, H5_WORKSPACE_EVIDENCE: path.join(evidence, 'workspace') }, timeout: 120000 });
  writeFileSync(path.join(dir, 'matrix-run.log'), `${result.stdout ?? ''}\n---STDERR---\n${result.stderr ?? ''}`);
  record('workspace-claims-close', result, 'packed', { evidence: dir, summary: existsSync(path.join(dir, 'result.json')) ? JSON.parse(readFileSync(path.join(dir, 'result.json'), 'utf8')) : undefined });
}
{
  const dir = path.join(evidence, 'two-runtime');
  const result = run('node', [path.join(repo, 'probes/h5-02-two-runtime-probe.mjs')], { cwd: repo, env: { ...process.env, H5_TWO_RUNTIME_EVIDENCE: path.join(evidence, 'two-runtime') }, timeout: 120000 });
  writeFileSync(path.join(dir, 'matrix-run.log'), `${result.stdout ?? ''}\n---STDERR---\n${result.stderr ?? ''}`);
  record('two-runtime-claims', result, 'packed', { evidence: dir, summary: existsSync(path.join(dir, 'result.json')) ? JSON.parse(readFileSync(path.join(dir, 'result.json'), 'utf8')) : undefined });
}
{
  const dir = path.join(evidence, 'a23-packed');
  const result = run('node', [path.join(repo, 'probes/h9-convergence-packed-e2e.mjs')], { cwd: repo, env: { ...process.env, H9_ONLY: 'standard', H9_OUT: dir }, timeout: 180000 });
  writeFileSync(path.join(dir, 'matrix-run.log'), `${result.stdout ?? ''}\n---STDERR---\n${result.stderr ?? ''}`);
  record('a23-packed-fail-replay', result, 'packed', { evidence: dir, summary: existsSync(path.join(dir, 'result.json')) ? JSON.parse(readFileSync(path.join(dir, 'result.json'), 'utf8')) : undefined });
}
const candidateBundles = resolveCandidateBundles(repo);
const binding = candidateBinding(repo, { loaded: candidateBundles.loaded });
const checks = {
  inventoryAllHashes: Object.values(inventory.packages).every((entry) => /^[0-9a-f]{64}$/u.test(entry.sha256)),
  inventoryCandidateBound: inventory.binding?.candidateHead === binding.candidateHead && inventory.allClean === true
    && Object.entries(inventory.packages).every(([name, entry]) => candidate.packages?.[name]?.sha256 === entry.sha256),
  h1ParentCrash: scenarios[0]?.exitCode === 0 && scenarios[0]?.summary?.allPassed === true,
  managedCheckCrash: scenarios[1]?.exitCode === 0 && scenarios[1]?.summary?.allPassed === true,
  receiptClaimCancelRepairTests: scenarios[2]?.exitCode === 0,
  combinedOfflineRecovery: scenarios[3]?.exitCode === 0 && scenarios[3]?.summary?.allPassed === true,
  a03A05Packed: scenarios[4]?.exitCode === 0 && scenarios[4]?.summary?.allPassed === true,
  workspaceClaims: scenarios[5]?.exitCode === 0 && scenarios[5]?.summary?.allPassed === true,
  twoRuntimeClaims: scenarios[6]?.exitCode === 0 && scenarios[6]?.summary?.allPassed === true,
  a23PackedFailReplay: scenarios[7]?.exitCode === 0 && (scenarios[7]?.summary?.ok === true || scenarios[7]?.summary?.allPassed === true),
};
const result = { generatedAt: new Date().toISOString(), binding, inventory: 'inventory.json', scenarios, checks, allPassed: Object.values(checks).every(Boolean) };
writeFileSync(path.join(evidence, 'matrix.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ checks, scenarios: scenarios.map((entry) => ({ name: entry.name, kind: entry.kind, exitCode: entry.exitCode })) }, null, 2));
if (!result.allPassed) process.exitCode = 1;
