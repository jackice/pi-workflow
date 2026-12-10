// H2-02: Workflow holder loss while a command Plan holds a Gate lease.
// Pi serializes command reload until the active command settles; this probe uses holder process loss.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const workflowRepo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const subagentsRepo = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const gateRepo = '/Users/jackice/dev/src/github.com/jackice/pi-approval-gate';
const evidenceRoot = process.env.H2_HOLDER_EVIDENCE ?? path.join(workflowRepo, 'docs/acceptance/2026-12-10-h2/holder-loss');
const root = path.join('/tmp', `h2-holder-${process.pid}-${Date.now()}`);
const pi = '/Users/jackice/.bun/bin/pi';
const run = (command, args, cwd) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sha = (value) => createHash('sha256').update(value).digest('hex');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function pack(name, repo, build = false) {
  const dir = path.join(root, name); mkdirSync(dir, { recursive: true });
  if (build) run('bun', ['run', 'build'], repo);
  const line = run('npm', ['pack', '--pack-destination', dir], repo).trim().split('\n').pop();
  const tarball = path.join(dir, line); const extract = path.join(root, `${name}-extract`); mkdirSync(extract, { recursive: true });
  run('tar', ['-xzf', tarball, '-C', extract], dir);
  const packageDir = path.join(extract, 'package'); symlinkSync(path.join(repo, 'node_modules'), path.join(packageDir, 'node_modules'), 'dir');
  return { packageDir, sha256: sha(readFileSync(tarball)) };
}
rmSync(evidenceRoot, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true });
mkdirSync(evidenceRoot, { recursive: true }); mkdirSync(root, { recursive: true });
const workflow = pack('workflow', workflowRepo, true);
const subagents = pack('subagents', subagentsRepo, true);
const gate = pack('gate', gateRepo);
const agentDir = path.join(root, 'agent'); const work = path.join(root, 'work');
mkdirSync(path.join(work, 'src'), { recursive: true }); mkdirSync(agentDir, { recursive: true });
writeFileSync(path.join(work, 'src', 'file.txt'), 'PLAN_INPUT\n');
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true, mode: 'yolo' } }, null, 2));
const spec = { version: 1, scopeDigest: sha('holder'), scopeRevision: 1, questions: [], sources: [{ id: 'src', required: true, rootRef: 'src', selectors: ['file.txt'] }] };
const specPath = path.join(root, 'spec.json'); writeFileSync(specPath, JSON.stringify(spec, null, 2));
const firstLog = path.join(evidenceRoot, 'holder-1.jsonl');
const env = {
  ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_WORKFLOW_PLAN_SPEC: specPath, PI_WORKFLOW_PLAN_AGENT: 'oracle',
  PI_SUBAGENTS_TEST_HOOKS: '1', PI_SUBAGENTS_TEST_PROVIDER_MODULE: path.join(workflowRepo, 'probes/h1-child-provider-v251.mjs'),
  H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H1_FAUX: '1', H1_LOG: firstLog,
  H1_T0: String(Date.now()), H1_CHILD_OUTPUT: 'H1_CHILD_OK', H1_CHILD_DELAY_MS: '5000', PI_APPROVAL_ACTIVITY: '1',
};
const first = spawn(pi, ['--agent-dir', agentDir, '--no-session', '--no-extensions', '-e', path.join(workflowRepo, 'probes/h1-parent-probe-v251.mjs'), '-e', path.join(workflow.packageDir, 'bundle/index.js'), '-e', path.join(subagents.packageDir, 'bundle/index.js'), '-e', path.join(gate.packageDir, 'index.ts'), '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h1/faux-1', '--mode', 'rpc'], { cwd: work, env, stdio: ['pipe', 'pipe', 'pipe'] });
let firstOut = ''; let firstErr = ''; first.stdout.on('data', (c) => { firstOut += c; }); first.stderr.on('data', (c) => { firstErr += c; });
await sleep(1000);
first.stdin.write(`${JSON.stringify({ id: 'p1', type: 'prompt', message: '/workflow plan investigate the input' })}\n`);
const activityFile = path.join(agentDir, 'approval-gate', 'activity', 'activity.json');
let active = false;
for (let i = 0; i < 100; i += 1) {
  if (existsSync(activityFile)) { const activity = JSON.parse(readFileSync(activityFile, 'utf8')); if (activity.leases?.some((lease) => lease.state === 'active')) { active = true; break; } }
  await sleep(50);
}
first.kill('SIGKILL');
await new Promise((resolve) => first.on('close', resolve));
writeFileSync(path.join(evidenceRoot, 'holder-1-stdout.txt'), `${firstOut}\n---STDERR---\n${firstErr}`);
const queryLog = path.join(evidenceRoot, 'query.jsonl');
const second = spawn(pi, ['--agent-dir', agentDir, '--no-session', '--no-extensions', '-e', path.join(gate.packageDir, 'index.ts'), '-e', path.join(workflowRepo, 'probes/h2-gate-query.mjs'), '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--mode', 'rpc'], { cwd: work, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_APPROVAL_ACTIVITY: '1', H2_QUERY_LOG: queryLog }, stdio: ['pipe', 'pipe', 'pipe'] });
let secondOut = ''; let secondErr = ''; second.stdout.on('data', (c) => { secondOut += c; }); second.stderr.on('data', (c) => { secondErr += c; });
let query;
for (let i = 0; i < 100; i += 1) {
  if (existsSync(queryLog)) { const lines = readFileSync(queryLog, 'utf8').split('\n').filter(Boolean); const hit = lines.map((line) => JSON.parse(line)).find((entry) => entry.event === 'gate_query'); if (hit) { query = hit.query; break; } }
  await sleep(50);
}
second.stdin.end(); await new Promise((resolve) => { const timer = setTimeout(() => { second.kill('SIGKILL'); resolve(); }, 2000); second.on('close', () => { clearTimeout(timer); resolve(); }); });
writeFileSync(path.join(evidenceRoot, 'holder-2-stdout.txt'), `${secondOut}\n---STDERR---\n${secondErr}`);
const runsRoot = path.join(agentDir, 'workflows', 'v2', 'runs');
const planCompleted = existsSync(runsRoot) && readdirSync(runsRoot).some((runId) => existsSync(path.join(runsRoot, runId, 'plan-result.json')));
const checks = {
  leaseActiveBeforeLoss: active,
  holderLost: first.exitCode !== 0 || first.signalCode === 'SIGKILL',
  leasePersistedAfterLoss: query?.busy === true && Array.isArray(query?.leases) && query.leases.some((lease) => lease.state === 'active'),
  noFalsePlanCompletion: planCompleted === false,
};
const result = { generatedAt: new Date().toISOString(), packages: { workflow: workflow.sha256, subagents: subagents.sha256, gate: gate.sha256 }, checks, allPassed: Object.values(checks).every(Boolean), query, evidence: { holder1: firstLog, holder2: queryLog } };
writeFileSync(path.join(evidenceRoot, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ checks, allPassed: result.allPassed }, null, 2));
if (!result.allPassed) process.exitCode = 1;
rmSync(root, { recursive: true, force: true });
