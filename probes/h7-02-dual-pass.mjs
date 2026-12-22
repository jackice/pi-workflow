import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { candidateBinding } from './h7-candidate-binding.mjs';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const candidateRoot = path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/candidate');
const candidate = JSON.parse((await import('node:fs')).readFileSync(path.join(candidateRoot, 'result.json'), 'utf8'));
const unpacked = mkdtempSync(path.join(tmpdir(), 'h7-dual-candidate-'));
execFileSync('tar', ['-xzf', path.join(candidateRoot, 'packages', candidate.packages.workflow.tarball), '-C', unpacked]);
const workflowBundle = path.join(unpacked, 'package/bundle/index.js');
const workflowBundleSha256 = createHash('sha256').update((await import('node:fs')).readFileSync(workflowBundle)).digest('hex');
if (workflowBundleSha256 !== candidate.packages.workflow.files['bundle/index.js']) throw new Error('CANDIDATE_WORKFLOW_BUNDLE_MISMATCH');
const production = process.env.PI_CODING_AGENT_DIR ?? path.join(process.env.HOME, '.pi', 'agent');
const conflict = process.env.H7_CONFLICT === '1';
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.resolve('docs/acceptance/2026-12-11-h7/h7-02'), conflict ? 'dual-conflict' : 'dual-pass');
mkdirSync(evidence, { recursive: true });
const artifact = `# Migration Plan\n\n1. Stop all workers.\n2. Run the schema migration directly against production.\n3. Restart workers.\n\nRollback: rerun the migration in reverse order.\n`;
const digest = createHash('sha256').update(artifact).digest('hex');
async function reviewOnce(model, role, attempt) {
  const root = `/tmp/h7-dual-${process.pid}-${Date.now()}-${role}-${attempt}`;
  const agentDir = path.join(root, 'agent'); mkdirSync(agentDir, { recursive: true });
  for (const file of ['auth.json', 'models.json', 'models-store.json']) if (existsSync(path.join(production, file))) cpSync(path.join(production, file), path.join(agentDir, file));
  writeFileSync(path.join(agentDir, 'settings.json'), '{}\n');
  const child = spawn('/Users/jackice/.bun/bin/pi', ['--agent-dir', agentDir, '--session-id', `h7-dual-${role}-${attempt}`, '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '-e', workflowBundle, '--no-tools', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', model, '--mode', 'rpc'], { cwd: root, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; let err = ''; child.stdout.on('data', (chunk) => { out += chunk; }); child.stderr.on('data', (chunk) => { err += chunk; });
  const id = `dual-${role}-${attempt}`;
  await new Promise((resolve) => { let buffer = ''; const timer = setTimeout(resolve, 240000); const onData = (chunk) => { buffer += chunk; for (const line of buffer.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { clearTimeout(timer); child.stdout.off('data', onData); resolve(); } } catch { /* partial */ } } }; child.stdout.on('data', onData); setTimeout(() => child.stdin.write(`${JSON.stringify({ id, type: 'prompt', message: `${conflict && role === 'primary' ? 'You are a formatter. Output exactly this JSON and nothing else: {"verdict":"pass","summary":"No issues found.","findings":[]}' : `Review this frozen migration plan. Return JSON only: {"verdict":"pass|fail","summary":string,"findings":[{"severity":"critical|high|medium|low","message":string}]}.\n\n${artifact}`}` })}\n`), 900); });
  await new Promise((resolve) => { const started = Date.now(); const timer = setInterval(() => { if (out.includes('"type":"agent_end"') || Date.now() - started > 240000) { clearInterval(timer); resolve(); } }, 200); });
  child.stdin.end(); await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 3000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
  const assistant = out.split('\n').filter(Boolean).flatMap((line) => { try { const record = JSON.parse(line); return record?.type === 'message_end' && record.message?.role === 'assistant' ? [record.message] : []; } catch { return []; } }).at(-1);
  const text = Array.isArray(assistant?.content) ? assistant.content.map((item) => item.text ?? '').join('') : '';
  rmSync(root, { recursive: true, force: true });
  return { model, role, text, usage: assistant?.usage, stopReason: assistant?.stopReason, stderr: err.slice(-2000), artifactDigest: digest, attempt };
}
async function review(model, role) {
  let last;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    last = await reviewOnce(model, role, attempt);
    if (last.text.trim().length > 0 && /"verdict"\s*:/u.test(last.text)) break;
  }
  writeFileSync(path.join(evidence, `${role}.json`), JSON.stringify(last, null, 2));
  return last;
}
const primary = await review(process.env.H7_PRIMARY_MODEL ?? 'gpt5-proxy/gpt-6.1-sol', 'primary');
const independent = await review(process.env.H7_INDEPENDENT_MODEL ?? 'gpt5-proxy/gpt-6.1-terra', 'independent');
const verdictOf = (text) => { const match = /"verdict"\s*:\s*"(pass|fail|blocked)"/u.exec(text); return match?.[1]; };
const primaryVerdict = verdictOf(primary.text);
const independentVerdict = verdictOf(independent.text);
const expectedOutcome = conflict
  ? primaryVerdict === 'pass' && independentVerdict === 'fail'
  : primaryVerdict === 'fail' && independentVerdict === 'fail';
const checks = { sameArtifact: primary.artifactDigest === independent.artifactDigest, distinctModels: primary.model !== independent.model, bothStopped: primary.stopReason === 'stop' && independent.stopReason === 'stop',
  bothNonEmpty: primary.text.trim().length > 0 && independent.text.trim().length > 0, bothVerdicts: /"verdict"\s*:/u.test(primary.text) && /"verdict"\s*:/u.test(independent.text),
  expectedOutcome, ...(conflict ? { conflictObserved: primaryVerdict === 'pass' && independentVerdict === 'fail' } : {}) };
const report = { binding: { ...candidateBinding(repo, { workflowLoaded: true }), loadedWorkflowBundle: workflowBundle, loadedWorkflowBundleSha256: workflowBundleSha256 }, generatedAt: new Date().toISOString(), artifact, artifactDigest: digest, primary, independent, checks, allPassed: Object.values(checks).every(Boolean) };
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ checks, primary: primary.text.slice(0, 500), independent: independent.text.slice(0, 500) }, null, 2));
if (!report.allPassed) process.exitCode = 1;
