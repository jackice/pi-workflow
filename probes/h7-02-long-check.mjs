import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const candidateBundles = resolveCandidateBundles(repo);
const production = process.env.PI_CODING_AGENT_DIR ?? path.join(process.env.HOME, '.pi', 'agent');
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-11-h7/h7-02'), 'long-check'); mkdirSync(evidence, { recursive: true });
const startedAt = Date.now();
const root = `/tmp/h7-managed-write-${process.pid}-${Date.now()}`; const agentDir = path.join(root, 'agent'); const project = path.join(root, 'project'); mkdirSync(agentDir, { recursive: true }); mkdirSync(project, { recursive: true });
for (const file of ['auth.json', 'models.json', 'models-store.json']) if (existsSync(path.join(production, file))) cpSync(path.join(production, file), path.join(agentDir, file));
mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true } }, null, 2));
writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify({ 'writing-check': { id: 'writing-check', argv: ['node', '-e', 'setTimeout(() => process.exit(0), 305000)'], cwd: '.', timeoutMs: 320000, expectedExitCodes: [0], purpose: 'smoke', phase: 'integration', dispatchInputs: [] } }, null, 2)); writeFileSync(path.join(project, 'README.md'), '# fixture\n');
const { execFileSync } = await import('node:child_process'); execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: project }); execFileSync('git', ['config', 'user.email', 'h7@example.test'], { cwd: project }); execFileSync('git', ['config', 'user.name', 'h7'], { cwd: project }); execFileSync('git', ['add', '.'], { cwd: project }); execFileSync('git', ['commit', '-qm', 'base'], { cwd: project });
const child = spawn('/Users/jackice/.bun/bin/pi', ['--agent-dir', agentDir, '--session-id', 'h7-managed-writing', '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '-e', process.env.H7_WORKFLOW_BUNDLE ?? candidateBundles.workflowBundle, '-e', process.env.H7_SUBAGENTS_BUNDLE ?? candidateBundles.subagentsBundle, '-e', process.env.H7_GATE_BUNDLE ?? candidateBundles.gateBundle, '--tools', 'workflow,task', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', process.env.H7_MODEL ?? 'openai-codex/gpt-6-luna', '--mode', 'rpc'], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir }, stdio: ['pipe', 'pipe', 'pipe'] });
let out = ''; let err = ''; child.stdout.on('data', (chunk) => { out += chunk; }); child.stderr.on('data', (chunk) => { err += chunk; });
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
const rpc = (message) => new Promise((resolve) => { const id = `w-${++seq}`; let buffer = ''; const timer = setTimeout(() => { child.stdout.off('data', onData); resolve(undefined); }, 400000); const onData = (chunk) => { buffer += chunk; for (const line of buffer.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { clearTimeout(timer); child.stdout.off('data', onData); resolve(parsed); return; } } catch { /* partial */ } } }; child.stdout.on('data', onData); child.stdin.write(`${JSON.stringify({ id, type: 'prompt', message })}\n`); });
const waitSettled = () => new Promise((resolve) => { const before = (out.match(/"type":"agent_settled"/g) ?? []).length; const started = Date.now(); const timer = setInterval(() => { if ((out.match(/"type":"agent_settled"/g) ?? []).length > before || Date.now() - started > 400000) { clearInterval(timer); resolve(); } }, 200); });
const runsRoot = path.join(agentDir, 'workflows/v2/runs'); const runCount = () => existsSync(runsRoot) ? readdirSync(runsRoot).length : 0;
const steps = [];
try {
  await new Promise((resolve) => setTimeout(resolve, 700)); await rpc('/workflow use writing'); await new Promise((resolve) => setTimeout(resolve, 300)); await rpc('/workflow start draft an offline recovery note'); await new Promise((resolve) => setTimeout(resolve, 300));
  steps.push({ name: 'start', runs: runCount() });
  await rpc('Call the workflow tool exactly once with action "submit_scope", content "scope: write an offline recovery note with verification and rollback", paths ["**"]. Do not call other tools. After it returns, reply DONE.'); await waitSettled();
  steps.push({ name: 'scope' });
  await rpc('/workflow approve');
  await new Promise((resolve) => setTimeout(resolve, 500));
  const writingContent = `# Offline Recovery

## Preconditions
- Operator has local shell access and a verified backup of local state; the backup SHA-256 digest matches the manifest before recovery starts.
- Recovery target is offline and no other writer is active.
- The backup manifest records the original backup SHA-256 state digest, the expected post-replay SHA-256 state digest, and execution IDs.
- The same verified backup is used for rollback; no unverified backup is ever restored.

## Steps
1. Stop the recovery service and record its process identity.
2. Compute the SHA-256 digest of the backup and compare it with the last known-good manifest digest. If the digest does not match, stop and do not proceed with replay.
3. Obtain explicit offline confirmation from the operator.
4. Replay only confirmed execution IDs and reject unknown IDs.
5. Record the replay result and the final state digest.

## Verification
- Compute the SHA-256 digest of the final state and compare it with the expected post-replay SHA-256 digest recorded in the verified manifest; record both digests. If the backup digest check failed before replay, do not run recovery.
- Check invariants: no unknown execution ID was replayed, and every confirmed ID appears exactly once.
- If all verification checks pass, record the final digest and restart the recovery service only after the operator explicitly approves resuming service.
- If any verification check fails, stop the recovery service, restore the same verified backup, confirm the restored state SHA-256 digest equals the manifest original backup digest, and do not mark recovery complete; if the restored digest does not match, escalate and stay stopped.

## Rollback
1. Stop the recovery service and keep it stopped.
2. Restore the same verified backup whose digest matched the manifest before recovery.
3. Compute the SHA-256 digest of the restored state and compare it with the original backup manifest SHA-256 digest; record both digests.
4. If the comparison fails, escalate, keep the service stopped, and do not resume service.
5. Record the rollback result and the restored digest.
6. After a successful rollback, keep the service stopped and require explicit operator approval before restarting service.

## Approval
Recovery requires explicit operator confirmation before any replay; the confirmation is recorded with the run.
`;
  await rpc(`Call the workflow tool exactly once with action "submit_artifact", kind "writing", content ${JSON.stringify(writingContent)}. Do not call other tools. After it returns, reply DONE.`); await waitSettled();
  steps.push({ name: 'artifact' });
  const submittedDigest = out.split('\n').flatMap((line) => { try { const record = JSON.parse(line); if (record?.type !== 'tool_execution_end' || record.toolName !== 'workflow') return []; try { const body = JSON.parse(String(record.result?.content?.[0]?.text ?? '')); return typeof body?.targetDigest === 'string' ? [body.targetDigest] : []; } catch { return []; } } catch { return []; } }).at(-1);
  await rpc('/workflow approve');
  await new Promise((resolve) => setTimeout(resolve, 500));
  steps.push({ name: 'draft-approve' });
  await rpc('Call the workflow tool exactly once with action "advance". Do not call other tools. After it returns, reply DONE.'); await waitSettled();
  steps.push({ name: 'advance' });
  const runStateFile = path.join(runsRoot, readdirSync(runsRoot)[0] ?? '', 'state.json');
  const doneDeadline = Date.now() + 420000;
  let finalStatus = 'unknown';
  while (Date.now() < doneDeadline) {
    try { finalStatus = JSON.parse(readFileSync(runStateFile, 'utf8')).state.status; if (['completed', 'blocked', 'failed'].includes(finalStatus)) break; } catch { /* not yet */ }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  steps.push({ name: 'check', status: finalStatus });
} catch (error) { writeFileSync(path.join(evidence, 'failed-stdout.txt'), `${out}\n---STDERR---\n${err}`); throw error; } finally { child.stdin.end(); await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); }); }
const runs = existsSync(runsRoot) ? readdirSync(runsRoot) : []; const runId = runs[0];
const state = runId === undefined ? undefined : JSON.parse(readFileSync(path.join(runsRoot, runId, 'state.json'), 'utf8')).state;
const artifacts = runId === undefined || !existsSync(path.join(runsRoot, runId, 'artifacts')) ? [] : readdirSync(path.join(runsRoot, runId, 'artifacts'));
const checkDir = path.join(runsRoot, runId ?? '', 'check-evidence');
const checkRecords = existsSync(checkDir) ? readdirSync(checkDir).filter((name) => name.endsWith('.json')).map((name) => JSON.parse(readFileSync(path.join(checkDir, name), 'utf8'))) : [];
const checkRecord = checkRecords.find((record) => record.checkId === 'writing-check');
const checkMs = checkRecord === undefined ? 0 : Number(checkRecord.endedAt) - Number(checkRecord.startedAt);
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: 0 };
for (const line of out.split('\n')) {
  try {
    const record = JSON.parse(line);
    if (record?.type === 'message_end' && record.message?.role === 'assistant' && record.message.usage !== undefined) {
      const u = record.message.usage;
      for (const key of ['input', 'output', 'cacheRead', 'cacheWrite', 'totalTokens']) usage[key] += u[key] ?? 0;
      usage.cost += u.cost?.total ?? 0;
    }
  } catch { /* partial line */ }
}
const endedAt = Date.now();
const wallMs = endedAt - startedAt;
const slo = { minCheckMs: 300000, checkMs, checkPassed: checkMs >= 300000, wallMs, usageTotalTokens: usage.totalTokens, usageRecorded: usage.totalTokens > 0 };
const checks = { runCreated: runId !== undefined, writingMode: state?.mode === 'writing', checkEvidence: checkRecords.length > 0, completed: state?.status === 'completed', checkDuration: slo.checkPassed, usageRecorded: slo.usageRecorded };
const allPassed = Object.values(checks).every(Boolean);
const binding = candidateBinding(repo, { loaded: candidateBundles.loaded });
const report = { binding, generatedAt: new Date().toISOString(), model: process.env.H7_MODEL ?? 'openai-codex/gpt-6-luna', steps, runId, state, artifacts, checks, timing: { startedAt, endedAt, wallMs, checkMs }, usage, slo, allPassed, stderr: err.slice(-3000) };
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(path.join(evidence, 'evidence.json'), `${JSON.stringify({ binding, generatedAt: report.generatedAt, timing: report.timing, usage, slo, checks, allPassed, ...(checkRecord === undefined ? {} : { checkRecord }) }, null, 2)}\n`);
writeFileSync(path.join(evidence, 'stdout.txt'), `${out}\n---STDERR---\n${err}`);
console.log(JSON.stringify({ checks, timing: report.timing, slo, state: { mode: state?.mode, status: state?.status, stage: state?.cursor?.stageId }, artifacts }, null, 2));
rmSync(root, { recursive: true, force: true }); if (!allPassed) process.exitCode = 1;
