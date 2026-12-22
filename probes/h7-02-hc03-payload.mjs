import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';

const repo = process.cwd();
const production = process.env.PI_CODING_AGENT_DIR ?? path.join(process.env.HOME ?? '', '.pi', 'agent');
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-02'), 'hc03-payload');
mkdirSync(evidence, { recursive: true });
const model = process.argv[2] ?? 'openai-codex/gpt-6-luna';
const root = `/tmp/h7-hc03-${process.pid}-${Date.now()}`;
const agentDir = path.join(root, 'agent');
const project = path.join(root, 'project');
mkdirSync(agentDir, { recursive: true });
mkdirSync(project, { recursive: true });
for (const file of ['auth.json', 'models.json', 'models-store.json']) {
  if (existsSync(path.join(production, file))) cpSync(path.join(production, file), path.join(agentDir, file));
}
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ compaction: { keepRecentTokens: 10 } }, null, 2));
writeFileSync(path.join(project, 'README.md'), '# fixture\n');
const payloadLog = path.join(evidence, 'payload.jsonl');
writeFileSync(payloadLog, '');
 const h2Payload = path.join(repo, 'probes/h2-payload-probe.mjs');
 const h2DocInject = path.join(repo, 'probes/h2-doc-inject.mjs');
 const candidateBundles = resolveCandidateBundles(repo);
 const child = spawn('/Users/jackice/.bun/bin/pi', [
  '--agent-dir', agentDir,
  '--session-id', 'h7-hc03',
  '--session-dir', path.join(agentDir, 'sessions'),
  '--no-extensions',
  '--no-tools',
  '-e', process.env.H7_WORKFLOW_BUNDLE ?? candidateBundles.workflowBundle,
  '-e', process.env.H7_SUBAGENTS_BUNDLE ?? candidateBundles.subagentsBundle,
  '-e', process.env.H7_GATE_BUNDLE ?? candidateBundles.gateBundle,
  '-e', h2DocInject,
  '-e', h2Payload,
  '--no-skills',
  '--no-prompt-templates',
  '--no-themes',
  '--no-context-files',
  '--model', model,
  '--mode', 'rpc',
], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, H2_PAYLOAD_LOG: payloadLog }, stdio: ['pipe', 'pipe', 'pipe'] });
let out = '';
let err = '';
child.stdout.on('data', (chunk) => { out += chunk; });
child.stderr.on('data', (chunk) => { err += chunk; });
let seq = 0;
const send = (message) => new Promise((resolve) => {
  const id = `hc03-${++seq}`;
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
  child.stdin.write(`${JSON.stringify({ ...message, id })}\n`);
});
const waitSettled = () => new Promise((resolve) => {
  const before = (out.match(/"type":"agent_settled"/g) ?? []).length;
  const started = Date.now();
  const timer = setInterval(() => {
    if ((out.match(/"type":"agent_settled"/g) ?? []).length > before || Date.now() - started > 120000) { clearInterval(timer); resolve(); }
  }, 100);
});
const rounds = 20;
let completed = 0;
let compactSuccess = false;
let compactResponse;
try {
  await new Promise((resolve) => setTimeout(resolve, 800));
  for (let index = 1; index <= rounds; index += 1) {
    const filler = index === 1
      ? ' Filler context for compaction: ' + Array.from({ length: 120 }, (_, entry) => `note-${entry}: idempotency and retry semantics must preserve exactly-once side effects.`).join(' ')
      : '';
    const response = await send({ type: 'prompt', message: `round ${index}: reply with the single word OK.${filler}` });
    if (response?.success === true) completed += 1;
    await waitSettled();
  }
  const compact = await send({ type: 'compact', customInstructions: 'compact the conversation' });
  compactSuccess = compact?.success === true;
  compactResponse = compact;
  await new Promise((resolve) => setTimeout(resolve, 800));
  const after = await send({ type: 'prompt', message: 'after compaction: reply with the single word OK.' });
  if (after?.success === true) completed += 1;
  await waitSettled();
} finally {
  child.stdin.end();
  await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
}
const payloads = readFileSync(payloadLog, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((entry) => entry.event === 'before_agent_start');
const selectionPresent = payloads.every((entry) => String(entry.systemPrompt ?? '').includes('Workflow selection'));
const docPresent = payloads.every((entry) => String(entry.systemPrompt ?? '').includes('DOC_INJECTION_FIXTURE'));
const checks = {
  roundsCompleted: completed >= rounds + 1,
  payloadCount: payloads.length >= rounds + 1,
  workflowSectionPresent: selectionPresent,
  otherExtensionPromptPreserved: docPresent,
  compactionCompleted: compactSuccess,
};
const report = {
  version: 1,
  schema: 'h7-hc03@1',
  generatedAt: new Date().toISOString(),
  binding: candidateBinding(repo, { loaded: candidateBundles.loaded }),
  payloadLog: { path: 'payload.jsonl', sha256: createHash('sha256').update(readFileSync(payloadLog)).digest('hex') },
  model,
  rounds,
  completed,
  payloadCount: payloads.length,
  compactResponse,
  checks,
  allPassed: Object.values(checks).every(Boolean),
  stderr: err.slice(-2000),
};
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ checks, allPassed: report.allPassed, payloadCount: payloads.length }, null, 2));
rmSync(root, { recursive: true, force: true });
if (!report.allPassed) process.exitCode = 1;
