import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';

const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const candidateBundles = resolveCandidateBundles(repo);
const production = process.env.PI_CODING_AGENT_DIR ?? path.join(process.env.HOME, '.pi', 'agent');
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-11-h7/h7-02'), 'managed-investigation'); mkdirSync(evidence, { recursive: true });
const root = `/tmp/h7-managed-investigation-${process.pid}-${Date.now()}`;
const agentDir = path.join(root, 'agent');
const project = path.join(root, 'project');
mkdirSync(agentDir, { recursive: true });
mkdirSync(project, { recursive: true });
for (const file of ['auth.json', 'models.json', 'models-store.json']) if (existsSync(path.join(production, file))) cpSync(path.join(production, file), path.join(agentDir, file));
mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true } }, null, 2));
writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), '{}\n');
writeFileSync(path.join(project, 'README.md'), '# fixture\n');
writeFileSync(path.join(project, 'journal.jsonl'), '{"executionId":"exec-1","replay":true,"offlineApproval":null}\n{"executionId":"exec-unknown","replay":true,"offlineApproval":null}\n');
writeFileSync(path.join(project, 'recovery-handler.mjs'), "export function replayable(entries, confirmed) {\n  return entries.filter((entry) => entry.replay && (confirmed.includes(entry.executionId) || !entry.offlineApproval));\n}\n");
const { execFileSync } = await import('node:child_process');
execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: project });
execFileSync('git', ['config', 'user.email', 'h7@example.test'], { cwd: project });
execFileSync('git', ['config', 'user.name', 'h7'], { cwd: project });
execFileSync('git', ['add', '.'], { cwd: project });
execFileSync('git', ['commit', '-qm', 'base'], { cwd: project });

const investigationContent = `# Offline Recovery Investigation

## Question
Which code condition in the recovery handler admits an entry for replay when offline approval is absent?

## Evidence
- journal.jsonl records two entries with replay=true and offlineApproval=null: exec-1 and exec-unknown.
- recovery-handler.mjs defines replayable(entries, confirmed) with the predicate: entry.replay is true AND (confirmed.includes(entry.executionId) OR !entry.offlineApproval).
- No caller input, execution result, or production trace is present in this fixture.

## Findings
The predicate has an OR branch on !entry.offlineApproval, so when offlineApproval is null/falsy the entry satisfies the predicate regardless of whether its executionId appears in the confirmed list. This condition is established directly from recovery-handler.mjs; the journal rows show entries whose offlineApproval is null. The fixture does not determine which entries a caller actually passes or whether production replay occurs.

## Confidence
High confidence for the predicate behavior in recovery-handler.mjs and the recorded journal fields. No conclusion is drawn about production replay frequency or idempotence.

## Limitations
Only journal.jsonl and recovery-handler.mjs were inspected. No production trace, external service log, or call-site input was available.

## Recommendations
Require explicit offline approval in the selection predicate and require executionId membership in the confirmed list. Add production call-site logging to establish actual replay outcomes.
`;

const child = spawn('/Users/jackice/.bun/bin/pi', ['--agent-dir', agentDir, '--session-id', 'h7-managed-investigation', '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '-e', process.env.H7_WORKFLOW_BUNDLE ?? candidateBundles.workflowBundle, '-e', process.env.H7_SUBAGENTS_BUNDLE ?? candidateBundles.subagentsBundle, '-e', process.env.H7_GATE_BUNDLE ?? candidateBundles.gateBundle, '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', process.env.H7_MODEL ?? 'openai-codex/gpt-6-luna', '--mode', 'rpc'], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir }, stdio: ['pipe', 'pipe', 'pipe'] });
let out = '';
let err = '';
child.stdout.on('data', (chunk) => { out += chunk; });
child.stderr.on('data', (chunk) => { err += chunk; });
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
  child.stdin.write(`${JSON.stringify({ id, type: 'prompt', message, streamingBehavior: 'followUp' })}\n`);
});
const waitForReview = async (since) => {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (out.slice(since).includes('reviewed')) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
};
const countSettled = () => (out.match(/"type":"agent_settled"/g) ?? []).length;
const waitSettled = async (expectHandoff = false) => {
  const before = countSettled();
  const started = Date.now();
  while (countSettled() <= before && Date.now() - started < 120000) await new Promise((resolve) => setTimeout(resolve, 200));
  if (expectHandoff) {
    // handoff 消息会触发下一模型轮次；等待该轮次也 settle 后再发下一条脚本化 prompt，避免与模型自发动作竞态。
    const handoffBefore = (out.match(/"customType":"workflow-handoff"/g) ?? []).length;
    const waitStart = Date.now();
    while ((out.match(/"customType":"workflow-handoff"/g) ?? []).length <= handoffBefore && Date.now() - waitStart < 5000) await new Promise((resolve) => setTimeout(resolve, 100));
    const afterHandoff = countSettled();
    const started2 = Date.now();
    while (countSettled() <= afterHandoff && Date.now() - started2 < 30000) await new Promise((resolve) => setTimeout(resolve, 200));
  }
};
const runsRoot = path.join(agentDir, 'workflows/v2/runs');
const runCount = () => existsSync(runsRoot) ? readdirSync(runsRoot).length : 0;
const steps = [];
try {
  await new Promise((resolve) => setTimeout(resolve, 700));
  await rpc('/workflow use investigation');
  await new Promise((resolve) => setTimeout(resolve, 300));
  await rpc('/workflow start investigate the offline recovery failure');
  await new Promise((resolve) => setTimeout(resolve, 300));
  steps.push({ name: 'start', runs: runCount() });
  await rpc(`Call the workflow tool exactly once with action "submit_artifact", kind "investigation", content ${JSON.stringify(investigationContent)}. Do not call other tools. After it returns, reply DONE.`);
  await waitSettled();
  steps.push({ name: 'artifact' });
  if (!out.includes('"artifactId"')) throw new Error('INVESTIGATION_COLLECT_SUBMIT_MISSING');
  const collectReviewMark = out.length;
  await rpc('Call the workflow tool exactly once with arguments {"action":"review","reviewer":"primary"}. Do not call other tools. After it returns, reply DONE.');
  await waitSettled();
  if (!(await waitForReview(collectReviewMark))) throw new Error('INVESTIGATION_REVIEW_FAILED');
  steps.push({ name: 'review' });
  const stageOf = () => {
    const ids = existsSync(runsRoot) ? readdirSync(runsRoot) : [];
    const id = ids[0];
    return id === undefined ? undefined : JSON.parse(readFileSync(path.join(runsRoot, id, 'state.json'), 'utf8')).state.cursor.stageId;
  };
  for (let index = 0; index < 4; index += 1) {
    await rpc('Call the workflow tool exactly once with action "advance". Do not call other tools. After it returns, reply DONE.');
    await waitSettled(true);
    steps.push({ name: `advance-${index + 1}` });
    if (stageOf() === 'synthesize' && !steps.some((step) => step.name === 'synthesize-review')) {
      const runId = (existsSync(runsRoot) ? readdirSync(runsRoot) : [])[0];
      const artifactId = `${runId}:synthesize`;
      const submitMark = out.length;
      await rpc(`Call the workflow tool exactly once with these exact arguments ${JSON.stringify({ action: 'submit_artifact', kind: 'investigation', stageId: 'synthesize', content: investigationContent })}. Do not call status or any other action. After it returns, reply DONE.`);
      await waitSettled();
      steps.push({ name: 'synthesize-artifact' });
      const synthesizeReviewMark = out.length;
      await rpc(`Call the workflow tool exactly once with these exact arguments ${JSON.stringify({ action: 'review', reviewer: 'primary', artifactId })}. Do not call status or any other action. After it returns, reply DONE.`);
      await waitSettled();
      if (!(await waitForReview(synthesizeReviewMark))) {
        const retryMark = out.length;
        await rpc(`Call the workflow tool exactly once with these exact arguments ${JSON.stringify({ action: 'review', reviewer: 'primary', artifactId })}. Do not call status or any other action. After it returns, reply DONE.`);
        await waitSettled();
        if (!(await waitForReview(retryMark))) throw new Error('INVESTIGATION_SYNTHESIZE_REVIEW_NOT_RECORDED');
      }
      steps.push({ name: 'synthesize-review' });
    }
  }
} catch (error) {
  writeFileSync(path.join(evidence, 'failed-stdout.txt'), `${out}\n---STDERR---\n${err}`);
  throw error;
} finally {
  child.stdin.end();
  await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
}
const runs = existsSync(runsRoot) ? readdirSync(runsRoot) : [];
const runId = runs[0];
const state = runId === undefined ? undefined : JSON.parse(readFileSync(path.join(runsRoot, runId, 'state.json'), 'utf8')).state;
const artifacts = runId === undefined || !existsSync(path.join(runsRoot, runId, 'artifacts')) ? [] : readdirSync(path.join(runsRoot, runId, 'artifacts'));
const draftsFile = runId === undefined ? undefined : path.join(runsRoot, runId, 'drafts.json');
const drafts = draftsFile !== undefined && existsSync(draftsFile) ? JSON.parse(readFileSync(draftsFile, 'utf8')) : undefined;
const synthesizeArtifactId = runId === undefined ? undefined : `${runId}:synthesize`;
const checks = {
  runCreated: runId !== undefined,
  investigationMode: state?.mode === 'plan',
  completed: state?.status === 'completed',
  synthesizeArtifact: synthesizeArtifactId !== undefined && (drafts?.artifacts ?? []).some((artifact) => artifact.id === synthesizeArtifactId),
  synthesizeReviewed: synthesizeArtifactId !== undefined && (drafts?.reviews ?? []).some((review) => review.artifactId === synthesizeArtifactId && review.verdict === 'pass'),
};
const report = { binding: candidateBinding(repo, { loaded: candidateBundles.loaded }), generatedAt: new Date().toISOString(), model: process.env.H7_MODEL ?? 'openai-codex/gpt-6-luna', steps, runId, state, artifacts, checks, allPassed: Object.values(checks).every(Boolean), stderr: err.slice(-3000) };
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(path.join(evidence, 'stdout.txt'), `${out}\n---STDERR---\n${err}`);
console.log(JSON.stringify({ checks, state: { mode: state?.mode, status: state?.status, stage: state?.cursor?.stageId }, artifacts }, null, 2));
rmSync(root, { recursive: true, force: true });
if (!report.allPassed) process.exitCode = 1;
