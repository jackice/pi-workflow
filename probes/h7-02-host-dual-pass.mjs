import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const candidateBundles = resolveCandidateBundles(repo);
const production = process.env.PI_CODING_AGENT_DIR ?? path.join(process.env.HOME, '.pi', 'agent');
const parentProbe = path.join(repo, 'probes/h9-convergence-parent-probe.mjs');
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-11-h7/h7-02'), 'host-dual-pass'); mkdirSync(evidence, { recursive: true });
const artifactContent = '# Offline Recovery\n\n## Preconditions\n- The local state database is backed up and the backup is verified readable before any recovery step.\n- A human operator has explicitly confirmed the offline window and understands that writes are paused.\n\n## Steps\n1. Stop application writers and confirm no active write transactions remain.\n2. Restore the state database from the verified backup into a fresh directory.\n3. Run the integrity check against the restored database and compare the record count with the backup manifest.\n\n## Verification\n- The integrity check must exit 0.\n- The restored record count must equal the backup manifest record count.\n\n## Rollback\n- If verification fails, discard the restored directory and restore the pre-recovery backup.\n- Do not overwrite the original database until verification passes.\n\n## Approval\n- Explicit human approval is required before restoring over the live database.';
const verdict = (text) => { const value = (text ?? '').trim(); if (value.length === 0) return undefined; const match = /"verdict"\s*:\s*"([^"]+)"/u.exec(value); const parsed = match?.[1]; return parsed === 'pass' || parsed === 'fail' || parsed === 'blocked' ? parsed : undefined; };
async function reviewArtifact(modelName, role) {
  const root = `/tmp/h7-host-review-${process.pid}-${role}`; const agent = path.join(root, 'agent'); mkdirSync(agent, { recursive: true });
  for (const file of ['auth.json', 'models.json', 'models-store.json']) if (existsSync(path.join(production, file))) cpSync(path.join(production, file), path.join(agent, file));
  writeFileSync(path.join(agent, 'settings.json'), '{}\n');
  const reviewer = spawn('/Users/jackice/.bun/bin/pi', ['--agent-dir', agent, '--session-id', `h7-host-review-${role}`, '--session-dir', path.join(agent, 'sessions'), '--no-extensions', '--no-tools', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', modelName, '--mode', 'rpc'], { cwd: root, env: { ...process.env, PI_CODING_AGENT_DIR: agent }, stdio: ['pipe', 'pipe', 'pipe'] });
  let output = ''; let reviewerErr = ''; reviewer.stdout.on('data', (chunk) => { output += chunk; }); reviewer.stderr.on('data', (chunk) => { reviewerErr += chunk; });
  const id = `review-${role}`;
  await new Promise((resolve) => { const timer = setTimeout(resolve, 120000); const onData = (chunk) => { output += chunk; for (const line of output.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { clearTimeout(timer); reviewer.stdout.off('data', onData); resolve(); } } catch { /* partial */ } } }; reviewer.stdout.on('data', onData); setTimeout(() => reviewer.stdin.write(`${JSON.stringify({ id, type: 'prompt', message: `Review this frozen artifact. Return JSON only: {"verdict":"pass|fail","summary":string,"findings":[]}.\n\n${artifactContent}` })}\n`), 900); });
  await new Promise((resolve) => { const started = Date.now(); const timer = setInterval(() => { if (output.includes('"type":"agent_end"') || Date.now() - started > 120000) { clearInterval(timer); resolve(); } }, 200); });
  reviewer.stdin.end(); await new Promise((resolve) => { const timer = setTimeout(() => { reviewer.kill('SIGKILL'); resolve(); }, 2000); reviewer.on('close', () => { clearTimeout(timer); resolve(); }); });
  const text = output.split('\n').filter(Boolean).flatMap((line) => { try { const record = JSON.parse(line); return record?.type === 'message_end' && record.message?.role === 'assistant' ? [Array.isArray(record.message.content) ? record.message.content.map((item) => item.text ?? '').join('') : ''] : []; } catch { return []; } }).at(-1) ?? '';
  rmSync(root, { recursive: true, force: true });
  return { model: modelName, role, text, verdict: verdict(text), stderr: reviewerErr.slice(-2000), contentHash: createHash('sha256').update(artifactContent).digest('hex') };
}
const root = `/tmp/h7-host-dual-${process.pid}-${Date.now()}`; const agentDir = path.join(root, 'agent'); const project = path.join(root, 'project'); mkdirSync(agentDir, { recursive: true }); mkdirSync(project, { recursive: true });
for (const file of ['auth.json', 'models.json', 'models-store.json']) if (existsSync(path.join(production, file))) cpSync(path.join(production, file), path.join(agentDir, file));
mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true } }, null, 2)); writeFileSync(path.join(project, 'README.md'), '# fixture\n');
const { execFileSync } = await import('node:child_process'); execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: project }); execFileSync('git', ['config', 'user.email', 'h7@example.test'], { cwd: project }); execFileSync('git', ['config', 'user.name', 'h7'], { cwd: project }); execFileSync('git', ['add', '.'], { cwd: project }); execFileSync('git', ['commit', '-qm', 'base'], { cwd: project });
const model = process.env.H7_MODEL ?? 'openai-codex/gpt-6-luna';
const primaryModel = process.env.H7_PRIMARY_MODEL ?? 'openai-codex/gpt-6-luna';
const independentModel = process.env.H7_INDEPENDENT_MODEL ?? 'openai-codex/gpt-6.1-sol';
mkdirSync(path.join(agentDir, 'agents'), { recursive: true });
for (const [agentName, agentModel] of [['reviewer-primary', primaryModel], ['reviewer-independent', independentModel]]) {
  writeFileSync(path.join(agentDir, 'agents', `${agentName}.md`), `---\nname: ${agentName}\ndescription: H7 host dual reviewer\ntools: read, grep, find, ls\nmodel: ${agentModel}\n---\nReview only and return the requested JSON.\n`);
}
const child = spawn('/Users/jackice/.bun/bin/pi', ['--agent-dir', agentDir, '--session-id', 'h7-host-dual', '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '-e', parentProbe, '-e', process.env.H7_WORKFLOW_BUNDLE ?? candidateBundles.workflowBundle, '-e', process.env.H7_SUBAGENTS_BUNDLE ?? candidateBundles.subagentsBundle, '-e', process.env.H7_GATE_BUNDLE ?? candidateBundles.gateBundle, '--tools', 'workflow,task', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-conv/conv-1', '--mode', 'rpc'], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H9_LOG: path.join(agentDir, 'h9-events.jsonl') }, stdio: ['pipe', 'pipe', 'pipe'] });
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
const rpc = (message) => new Promise((resolve) => { const id = `d-${++seq}`; let buffer = ''; const timer = setTimeout(() => { child.stdout.off('data', onData); resolve(undefined); }, 120000); const onData = (chunk) => { buffer += chunk; for (const line of buffer.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { clearTimeout(timer); child.stdout.off('data', onData); resolve(parsed); return; } } catch { /* partial */ } } }; child.stdout.on('data', onData); child.stdin.write(`${JSON.stringify({ id, type: 'prompt', message })}\n`); });
const waitSettled = () => new Promise((resolve) => { const before = (out.match(/"type":"agent_settled"/g) ?? []).length; const started = Date.now(); const timer = setInterval(() => { if ((out.match(/"type":"agent_settled"/g) ?? []).length > before || Date.now() - started > 120000) { clearInterval(timer); resolve(); } }, 200); });
const runsRoot = path.join(agentDir, 'workflows/v2/runs'); const runCount = () => existsSync(runsRoot) ? readdirSync(runsRoot).length : 0;
const steps = [];
try {
  await new Promise((resolve) => setTimeout(resolve, 700)); await rpc('/workflow use writing'); await new Promise((resolve) => setTimeout(resolve, 300)); await rpc('/workflow start risk:complex draft an offline recovery note'); await new Promise((resolve) => setTimeout(resolve, 300));
  const runIds = readdirSync(runsRoot); const complex = runIds.map((id) => ({ id, state: JSON.parse(readFileSync(path.join(runsRoot, id, 'state.json'), 'utf8')).state })).find((entry) => entry.state.risk === 'complex'); const runId = complex?.id ?? runIds[0];
  steps.push({ name: 'start', runs: runCount() });
  await rpc(`CONV_ACTION:${Date.now()}:${JSON.stringify({ action: 'submit_scope', content: 'scope: write an offline recovery note with verification and rollback', paths: ['**'] })}`); await waitSettled();
  await rpc('/workflow approve'); await new Promise((resolve) => setTimeout(resolve, 500));
  steps.push({ name: 'scope-approve' });
  await rpc(`CONV_ACTION:${Date.now() + 1}:${JSON.stringify({ action: 'submit_artifact', kind: 'writing', content: artifactContent })}`); await waitSettled();
  steps.push({ name: 'artifact', artifactId: `${runId}:draft` });
  const submittedDigest = out.split('\n').flatMap((line) => {
    try {
      const record = JSON.parse(line);
      if (record?.type !== 'tool_execution_end' || record.toolName !== 'workflow') return [];
      try {
        const body = JSON.parse(String(record.result?.content?.[0]?.text ?? ''));
        return typeof body?.targetDigest === 'string' ? [body.targetDigest] : [];
      } catch { return []; }
    } catch { return []; }
  }).at(-1);
  const primary = { contentHash: createHash('sha256').update(artifactContent).digest('hex') };
  await rpc(`CONV_ACTION:${Date.now() + 2}:${JSON.stringify({ action: 'review', reviewer: 'primary' })}`); await waitSettled();
  steps.push({ name: 'review-primary' });
  await rpc(`CONV_ACTION:${Date.now() + 3}:${JSON.stringify({ action: 'review', reviewer: 'independent' })}`); await waitSettled();
  steps.push({ name: 'review-independent' });
  const state = JSON.parse(readFileSync(path.join(runsRoot, runId, 'state.json'), 'utf8')).state;
  if (state.risk !== 'complex') { writeFileSync(path.join(evidence, 'failed-stdout.txt'), `${out}\n---STDERR---\n${err}`); throw new Error(`EXPECTED_COMPLEX_RISK: ${String(state.risk)}`); }
  const toolResults = out.split('\n').filter(Boolean).flatMap((line) => { try { const record = JSON.parse(line); return record?.type === 'tool_execution_end' ? [String(record.result?.content?.[0]?.text ?? '')] : []; } catch { return []; } });
  const hostReviews = toolResults.flatMap((text) => {
    try {
      const parsed = JSON.parse(text);
      return typeof parsed?.reviewer === 'string' && typeof parsed?.verdict === 'string' && typeof parsed?.targetDigest === 'string' ? [parsed] : [];
    } catch { return []; }
  });
  const hostPrimary = hostReviews.find((review) => String(review.reviewer).startsWith('primary:'));
  const hostIndependent = hostReviews.find((review) => String(review.reviewer).startsWith('independent:'));
  const hostDigests = hostReviews.map((review) => String(review.targetDigest));
  const checks = {
    runCreated: runId !== undefined,
    hostPrimaryRecorded: hostPrimary !== undefined,
    hostIndependentRecorded: hostIndependent !== undefined,
    hostPrimaryVerdict: hostPrimary?.verdict === 'pass' || hostPrimary?.verdict === 'fail' || hostPrimary?.verdict === 'blocked',
    hostIndependentVerdict: hostIndependent?.verdict === 'pass' || hostIndependent?.verdict === 'fail' || hostIndependent?.verdict === 'blocked',
    distinctReviewers: typeof hostPrimary?.reviewer === 'string' && typeof hostIndependent?.reviewer === 'string' && hostPrimary.reviewer !== hostIndependent.reviewer && hostPrimary.reviewer.startsWith('primary:') && hostIndependent.reviewer.startsWith('independent:'),
    sameArtifact: new Set(hostDigests).size === 1 && hostDigests.length === 2 && (() => { const submitted = out.split('\n').filter(Boolean).flatMap((line) => { try { const record = JSON.parse(line); return record?.type === 'tool_execution_start' && record.toolName === 'workflow' && record.args?.action === 'submit_artifact' ? [String(record.args.content ?? '')] : []; } catch { return []; } }).at(-1); return submitted !== undefined && createHash('sha256').update(submitted).digest('hex') === primary.contentHash; })(),
    complexRisk: state.risk === 'complex',
    expectedOutcome: hostPrimary !== undefined && hostIndependent !== undefined && (hostPrimary.verdict !== 'pass' || hostIndependent.verdict !== 'pass') ? toolResults.some((text) => text.includes('DRAFT_REVIEW_FAILED')) : toolResults.some((text) => text.includes('"status": "reviewed"')),
  };
  const report = { binding: candidateBinding(repo, { loaded: candidateBundles.loaded }), generatedAt: new Date().toISOString(), model: 'faux-conv/conv-1', reviewerModels: { primary: primaryModel, independent: independentModel }, runId, hostReviews, toolResults, state: { status: state.status, stage: state.cursor.stageId, mode: state.mode, risk: state.risk }, checks, allPassed: Object.values(checks).every(Boolean), stderr: err.slice(-2000) };
  writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`); writeFileSync(path.join(evidence, 'stdout.txt'), `${out}\n---STDERR---\n${err}`);
  console.log(JSON.stringify({ checks, state: report.state, toolResults: toolResults.slice(-3) }, null, 2));
  if (!report.allPassed) process.exitCode = 1;
} finally { child.stdin.end(); await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 3000); child.on('close', () => { clearTimeout(timer); resolve(); }); }); rmSync(root, { recursive: true, force: true }); }
