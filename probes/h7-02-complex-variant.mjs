import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { candidateBinding } from './h7-candidate-binding.mjs';

const repo = process.cwd();
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-02'), 'complex-variant');
mkdirSync(evidence, { recursive: true });
const candidatePath = process.env.H7_CANDIDATE_RESULT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/candidate/result.json');
const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
const packagesDir = path.join(path.dirname(candidatePath), 'packages');
const root = mkdtempSync(path.join(tmpdir(), 'h7-complex-'));
const sourceNodeModules = {
  workflow: path.join(repo, 'node_modules'),
  subagents: path.resolve(repo, '../pi-subagents/node_modules'),
  gate: path.resolve(repo, '../pi-approval-gate/node_modules'),
};
const extractPackage = (name) => {
  const pkg = candidate.packages[name];
  const tarball = path.join(packagesDir, pkg.tarball);
  if (!existsSync(tarball)) throw new Error(`CANDIDATE_TARBALL_MISSING:${name}`);
  const dest = path.join(root, name);
  mkdirSync(dest, { recursive: true });
  execFileSync('tar', ['-xzf', tarball, '-C', dest]);
  const packageDir = path.join(dest, 'package');
  if (existsSync(sourceNodeModules[name])) {
    try { symlinkSync(sourceNodeModules[name], path.join(packageDir, 'node_modules')); } catch { /* best effort */ }
  }
  return packageDir;
};
const workflowBundle = path.join(extractPackage('workflow'), 'bundle/index.js');
const subagentsBundle = path.join(extractPackage('subagents'), 'bundle/index.js');
const gateEntry = path.join(extractPackage('gate'), 'index.ts');
const h0Probe = path.join(repo, 'probes/h0-host-probe.mjs');
const piBin = '/Users/jackice/.bun/bin/pi';
const piAi = '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';
const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

const agentDir = path.join(root, 'agent');
const workDir = path.join(root, 'work');
mkdirSync(agentDir, { recursive: true });
mkdirSync(workDir, { recursive: true });
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true } }, null, 2));
execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: workDir });
execFileSync('git', ['config', 'user.email', 'h7@example.test'], { cwd: workDir });
execFileSync('git', ['config', 'user.name', 'h7'], { cwd: workDir });
writeFileSync(path.join(workDir, 'README.md'), '# fixture\n');
execFileSync('git', ['add', '-A'], { cwd: workDir });
execFileSync('git', ['commit', '-qm', 'base'], { cwd: workDir });
const logFile = path.join(evidence, 'events.jsonl');
rmSync(logFile, { force: true });
const child = spawn(piBin, [
  '--agent-dir', agentDir, '--session-id', 'h7-complex', '--session-dir', path.join(agentDir, 'sessions'),
  '--no-extensions', '-e', h0Probe, '-e', gateEntry, '-e', workflowBundle, '-e', subagentsBundle,
  '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
  '--model', 'faux-h0/faux-1', '--mode', 'rpc',
], {
  cwd: workDir,
  env: {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    H0_FAUX: '1',
    H0_PI_AI: piAi,
    H0_LOG: logFile,
    H0_T0: String(Date.now()),
    H0_FAUX_RESPONSES: JSON.stringify([{ calls: [{ name: 'workflow', args: { action: 'sdd_run', path: '/nonexistent' } }] }, 'DONE']),
  },
  stdio: ['pipe', 'pipe', 'pipe'],
});
let stderr = '';
child.stderr.on('data', (chunk) => { stderr += chunk; });
let seq = 0;
const rpc = (message, timeout = 30000) => new Promise((resolve) => {
  const id = `complex-${++seq}`;
  let buffer = '';
  const timer = setTimeout(() => { child.stdout.off('data', onData); resolve(undefined); }, timeout);
  const onData = (chunk) => {
    buffer += chunk;
    for (const line of buffer.split('\n')) {
      try {
        const parsed = JSON.parse(line);
        if (parsed?.type === 'response' && parsed.id === id) { clearTimeout(timer); child.stdout.off('data', onData); resolve(parsed); return; }
      } catch { /* partial */ }
    }
  };
  child.stdout.on('data', onData);
  child.stdin.write(`${JSON.stringify({ id, type: 'prompt', message })}\n`);
});
const waitRun = async () => {
  const runsRoot = path.join(agentDir, 'workflows/v2/runs');
  const started = Date.now();
  while (Date.now() - started < 5000) {
    if (existsSync(runsRoot) && readdirSync(runsRoot).length > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};
try {
  await new Promise((resolve) => setTimeout(resolve, 800));
  const start = await rpc('/workflow start --risk complex implement the feature');
  await waitRun();
  const runsRoot = path.join(agentDir, 'workflows/v2/runs');
  const runIds = existsSync(runsRoot) ? readdirSync(runsRoot) : [];
  const runId = runIds[0];
  const state = runId === undefined ? undefined : JSON.parse(readFileSync(path.join(runsRoot, runId, 'state.json'), 'utf8')).state;
  await rpc('Call the workflow tool exactly once with action "sdd_run" and path "/nonexistent". After it returns, reply DONE.');
  const settledDeadline = Date.now() + 10000;
  while (Date.now() < settledDeadline) {
    const content = existsSync(logFile) ? readFileSync(logFile, 'utf8') : '';
    if (content.includes('"event":"agent_settled"')) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const events = existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  const sddResult = events.filter((event) => event.event === 'tool_execution_end' && event.toolName === 'workflow').map((event) => String(event.resultText ?? event.result?.content?.[0]?.text ?? event.result?.content?.map?.((item) => item.text ?? '').join('') ?? '')).at(-1) ?? '';
  const checks = {
    startAccepted: start?.success === true,
    runCreated: runId !== undefined,
    complexRisk: state?.risk === 'complex',
    complexPlaybook: typeof state?.playbookId === 'string' && state.playbookId.endsWith('-complex'),
    initialStage: state?.cursor?.stageId === 'discover',
    sddRunBlockedAtDiscover: sddResult.includes('SDD_STAGE_NOT_READY'),
  };
  child.stdin.end();
  await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
  const artifacts = existsSync(logFile) ? [{ path: 'events.jsonl', sha256: sha256File(logFile) }] : [];
  const report = {
    version: 1,
    schema: 'h7-complex-variant@1',
    generatedAt: new Date().toISOString(),
    binding: candidateBinding(repo, { loaded: { workflow: { path: workflowBundle, sha256: sha256File(workflowBundle) }, subagents: { path: subagentsBundle, sha256: sha256File(subagentsBundle) }, gate: { path: gateEntry, sha256: sha256File(gateEntry) } } }),
    runId,
    playbookId: state?.playbookId,
    risk: state?.risk,
    stageId: state?.cursor?.stageId,
    artifacts,
    checks,
    allPassed: Object.values(checks).every(Boolean),
    stderr: stderr.slice(-2000),
  };
  writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ checks, allPassed: report.allPassed, playbookId: report.playbookId, risk: report.risk }, null, 2));
  if (!report.allPassed) process.exitCode = 1;
} finally {
  child.stdin.end();
  await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
  rmSync(root, { recursive: true, force: true });
}
