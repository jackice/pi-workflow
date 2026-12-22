import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';

const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const candidateBundles = resolveCandidateBundles(repo);
const production = process.env.PI_CODING_AGENT_DIR ?? path.join(process.env.HOME, '.pi', 'agent');
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-11-h7/h7-02'), 'managed-writing'); mkdirSync(evidence, { recursive: true });
const root = `/tmp/h7-managed-write-${process.pid}-${Date.now()}`;
const agentDir = path.join(root, 'agent');
const project = path.join(root, 'project');
mkdirSync(agentDir, { recursive: true });
mkdirSync(project, { recursive: true });
for (const file of ['auth.json', 'models.json', 'models-store.json']) if (existsSync(path.join(production, file))) cpSync(path.join(production, file), path.join(agentDir, file));
mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true } }, null, 2));
writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify({ 'writing-check': { id: 'writing-check', argv: ['node', '-e', 'process.exit(0)'], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0], purpose: 'smoke', phase: 'integration', dispatchInputs: [] } }, null, 2));
writeFileSync(path.join(project, 'README.md'), '# fixture\n');
const { execFileSync } = await import('node:child_process');
execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: project });
execFileSync('git', ['config', 'user.email', 'h7@example.test'], { cwd: project });
execFileSync('git', ['config', 'user.name', 'h7'], { cwd: project });
execFileSync('git', ['add', '.'], { cwd: project });
execFileSync('git', ['commit', '-qm', 'base'], { cwd: project });

const writingContent = `# Offline Recovery

## Preconditions
- Operator has local shell access and a verified backup of local state.
- Recovery target is offline and no other writer is active.
- The backup manifest records the expected post-replay state digest and the exact list of confirmed execution IDs. The manifest itself has a trusted reference: its SHA-256 digest is printed in the operator's offline runbook; the operator compares the manifest file SHA-256 digest with that sealed runbook digest before trusting any digest or ID inside the manifest.

## Steps
1. Stop the recovery service and record its process identity and local PID.
2. Compute the SHA-256 digest of the manifest file and compare it with the sealed runbook digest; if they differ, stop and do not proceed. Then compute the SHA-256 digest of the backup and compare it with the verified manifest digest; if they differ, stop and do not proceed.
3. Obtain explicit offline confirmation from the operator for the exact backup digest and the exact set of execution IDs to replay; record the operator identity and confirmation time.
4. Replay only execution IDs named in that recorded confirmation; reject every other ID, including unknown IDs, and record each rejected ID with the reason.
5. Record the replay result, the number of accepted IDs, the rejected IDs, and the final state digest.

## Verification
- Compare the final state digest with the expected digest from the verified manifest.
- Check invariants: no execution ID outside the recorded confirmation was replayed; every confirmed ID appears exactly once; no rejected ID appears in the target state.
- If any check fails, stop, run rollback, and do not mark recovery complete.

## Rollback
1. Stop the recovery service and keep it stopped.
2. Restore the verified backup into a fresh target directory.
3. Compare the restored state digest with the backup manifest digest.
4. If the comparison fails, escalate and do not resume service.
5. Record the rollback result, the restored digest, and the operator confirmation reference.

## Approval
Recovery requires explicit operator confirmation naming the verified manifest digest and every replayed execution ID before any replay; the confirmation is recorded with the run and checked before completion.
`;
const child = spawn('/Users/jackice/.bun/bin/pi', ['--agent-dir', agentDir, '--session-id', 'h7-managed-writing', '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '-e', process.env.H7_WORKFLOW_BUNDLE ?? candidateBundles.workflowBundle, '-e', process.env.H7_SUBAGENTS_BUNDLE ?? candidateBundles.subagentsBundle, '-e', process.env.H7_GATE_BUNDLE ?? candidateBundles.gateBundle, '--tools', 'workflow,task', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', process.env.H7_MODEL ?? 'openai-codex/gpt-6-luna', '--mode', 'rpc'], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir }, stdio: ['pipe', 'pipe', 'pipe'] });
let out = '';
let err = '';
child.stdout.on('data', (chunk) => { out += chunk; });
child.stderr.on('data', (chunk) => { err += chunk; });
let uiBuffer = '';
child.stdout.on('data', (chunk) => {
  uiBuffer += chunk;
  for (;;) {
    const index = uiBuffer.indexOf('\n');
    if (index < 0) break;
    const line = uiBuffer.slice(0, index); uiBuffer = uiBuffer.slice(index + 1);
    try {
      const record = JSON.parse(line);
      if (record?.type !== 'extension_ui_request') continue;
      if (record.method === 'confirm') child.stdin.write(`${JSON.stringify({ type: 'extension_ui_response', id: record.id, confirmed: true })}\n`);
      else if (record.method === 'select') child.stdin.write(`${JSON.stringify({ type: 'extension_ui_response', id: record.id, value: record.options?.[0] })}\n`);
      else if (record.method !== 'notify') child.stdin.write(`${JSON.stringify({ type: 'extension_ui_response', id: record.id, value: 'yes' })}\n`);
    } catch { /* partial */ }
  }
});
let seq = 0;
const rpc = (message) => new Promise((resolve) => {
  const id = `w-${++seq}`;
  let buffer = '';
  const timer = setTimeout(() => { child.stdout.off('data', onData); resolve(undefined); }, 120000);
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
const waitSettled = () => new Promise((resolve) => {
  const before = (out.match(/"type":"agent_settled"/g) ?? []).length;
  const started = Date.now();
  const timer = setInterval(() => {
    if ((out.match(/"type":"agent_settled"/g) ?? []).length > before || Date.now() - started > 120000) { clearInterval(timer); resolve(); }
  }, 200);
});
const runsRoot = path.join(agentDir, 'workflows/v2/runs');
const runCount = () => existsSync(runsRoot) ? readdirSync(runsRoot).length : 0;
const steps = [];
try {
  await new Promise((resolve) => setTimeout(resolve, 700));
  await rpc('/workflow use writing');
  await new Promise((resolve) => setTimeout(resolve, 300));
  await rpc('/workflow start draft an offline recovery note');
  await new Promise((resolve) => setTimeout(resolve, 300));
  steps.push({ name: 'start', runs: runCount() });
  await rpc(`Call the workflow tool exactly once with action "submit_scope", content ${JSON.stringify('scope: write an offline recovery note with verification and rollback')}, paths ["**"]. Do not call other tools. After it returns, reply DONE.`);
  await waitSettled();
  steps.push({ name: 'scope' });
  await rpc('/workflow approve');
  await new Promise((resolve) => setTimeout(resolve, 500));
  await rpc(`Call the workflow tool exactly once with action "submit_artifact", kind "writing", content ${JSON.stringify(writingContent)}. Do not call other tools. After it returns, reply DONE.`);
  await waitSettled();
  steps.push({ name: 'artifact' });
  await rpc('/workflow approve');
  await new Promise((resolve) => setTimeout(resolve, 500));
  steps.push({ name: 'draft-approve' });
  const statusOf = () => {
    const ids = existsSync(runsRoot) ? readdirSync(runsRoot) : [];
    const id = ids[0];
    return id === undefined ? undefined : JSON.parse(readFileSync(path.join(runsRoot, id, 'state.json'), 'utf8')).state.status;
  };
  for (let index = 0; index < 4 && statusOf() !== 'completed'; index += 1) {
    await rpc('Call the workflow tool exactly once with action "advance". Do not call other tools. After it returns, reply DONE.');
    await waitSettled();
    steps.push({ name: `advance-${index + 1}` });
  }
} finally {
  child.stdin.end();
  await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
}
const runs = existsSync(runsRoot) ? readdirSync(runsRoot) : [];
const runId = runs[0];
const state = runId === undefined ? undefined : JSON.parse(readFileSync(path.join(runsRoot, runId, 'state.json'), 'utf8')).state;
const artifacts = runId === undefined || !existsSync(path.join(runsRoot, runId, 'artifacts')) ? [] : readdirSync(path.join(runsRoot, runId, 'artifacts'));
const checks = { runCreated: runId !== undefined, writingMode: state?.mode === 'writing', checkEvidence: existsSync(path.join(runsRoot, runId ?? '', 'check-evidence')) && readdirSync(path.join(runsRoot, runId, 'check-evidence')).length > 0, completed: state?.status === 'completed' };
const report = { binding: candidateBinding(repo, { loaded: candidateBundles.loaded }), generatedAt: new Date().toISOString(), model: process.env.H7_MODEL ?? 'openai-codex/gpt-6-luna', steps, runId, state, artifacts, checks, allPassed: Object.values(checks).every(Boolean), stderr: err.slice(-3000) };
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(path.join(evidence, 'stdout.txt'), `${out}\n---STDERR---\n${err}`);
console.log(JSON.stringify({ checks, state: { mode: state?.mode, status: state?.status, stage: state?.cursor?.stageId }, artifacts }, null, 2));
rmSync(root, { recursive: true, force: true });
if (!report.allPassed) process.exitCode = 1;
