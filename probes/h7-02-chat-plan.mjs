import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const candidateBundles = resolveCandidateBundles(repo);
const production = process.env.PI_CODING_AGENT_DIR ?? path.join(process.env.HOME, '.pi', 'agent');
const model = process.argv[2] ?? 'openai-codex/gpt-6-luna';
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-11-h7/h7-02'), 'chat-plan');
mkdirSync(evidence, { recursive: true });
const root = `/tmp/h7-chat-plan-${process.pid}-${Date.now()}`;
const agentDir = path.join(root, 'agent'); const project = path.join(root, 'project');
mkdirSync(path.join(agentDir, 'workflows'), { recursive: true }); mkdirSync(project, { recursive: true });
for (const file of ['auth.json', 'models.json', 'models-store.json']) if (existsSync(path.join(production, file))) cpSync(path.join(production, file), path.join(agentDir, file));
writeFileSync(path.join(agentDir, 'settings.json'), '{}\n');
writeFileSync(path.join(agentDir, 'workflows', 'chat.yaml'), 'version: 1\nkind: direct\nid: chat\nname: Chat\nreadOnly: true\ninstructions: "CUSTOM_CHAT_OVERRIDE: answer briefly."\n');
const { execFileSync } = await import('node:child_process');
execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: project }); execFileSync('git', ['config', 'user.email', 'h7@example.test'], { cwd: project }); execFileSync('git', ['config', 'user.name', 'h7'], { cwd: project }); writeFileSync(path.join(project, 'README.md'), '# fixture\n'); execFileSync('git', ['add', '.'], { cwd: project }); execFileSync('git', ['commit', '-qm', 'base'], { cwd: project });
const payloadLog = path.join(evidence, 'payload.jsonl'); const routingLog = path.join(evidence, 'routing.jsonl'); writeFileSync(payloadLog, ''); writeFileSync(routingLog, '');
const child = spawn('/Users/jackice/.bun/bin/pi', ['--agent-dir', agentDir, '--session-id', 'h7-chat-plan', '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '--no-tools', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '-e', path.join(repo, 'probes/h1-parent-probe-v251.mjs'), '-e', process.env.H7_WORKFLOW_BUNDLE ?? candidateBundles.workflowBundle, '-e', process.env.H7_SUBAGENTS_BUNDLE ?? candidateBundles.subagentsBundle, '-e', process.env.H7_GATE_BUNDLE ?? candidateBundles.gateBundle, '-e', path.join(repo, 'probes/h2-payload-probe.mjs'), '-e', path.join(repo, 'probes/h7-routing-driver.mjs'), '--model', model, '--mode', 'rpc'], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, H1_FAUX: '1', H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H1_RESPONSES: JSON.stringify([]), H2_PAYLOAD_LOG: payloadLog, H7_ROUTING_LOG: routingLog }, stdio: ['pipe', 'pipe', 'pipe'] });
let out = ''; let err = ''; child.stdout.on('data', (chunk) => { out += chunk; }); child.stderr.on('data', (chunk) => { err += chunk; });
let seq = 0;
const rpc = (message) => new Promise((resolve) => { const id = `c-${++seq}`; let buffer = ''; const timer = setTimeout(() => { child.stdout.off('data', onData); resolve(undefined); }, 90000); const onData = (chunk) => { buffer += chunk; for (const line of buffer.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { clearTimeout(timer); child.stdout.off('data', onData); resolve(parsed); return; } } catch { /* partial */ } } }; child.stdout.on('data', onData); child.stdin.write(`${JSON.stringify({ id, type: 'prompt', message })}\n`); });
const runsRoot = path.join(agentDir, 'workflows/v2/runs'); const runCount = () => existsSync(runsRoot) ? readdirSync(runsRoot).length : 0;
const steps = [];
async function step(name, messages) { const before = runCount(); const responses = []; for (const message of messages) { const settledBefore = (out.match(/"type":"agent_settled"/g) ?? []).length; responses.push(await rpc(message)); if (String(message).startsWith('/')) { await new Promise((resolve) => setTimeout(resolve, 300)); } else { await new Promise((resolve) => { const started = Date.now(); const timer = setInterval(() => { const settled = (out.match(/"type":"agent_settled"/g) ?? []).length; if (settled > settledBefore || Date.now() - started > 90000) { clearInterval(timer); resolve(); } }, 100); }); } } steps.push({ name, before, after: runCount(), responses: responses.map((response) => response?.success === true) }); }
try {
  await new Promise((resolve) => setTimeout(resolve, 800));
  await step('chat-default', ['hello, explain idempotency']);
  await step('chat-zh', ['你好，请解释幂等性']);
  await step('use-translate', ['/workflow use translate', 'translate this paragraph into Chinese']);
  await step('pin-translate', ['/workflow pin translate', 'translate this note', '/workflow unpin']);
  await step('plan-on', ['/workflow plan-on', 'analyze idempotency without editing', '/workflow plan-off']);
  await step('override-chat', ['hello again']);
  await step('thanks', ['thanks']);
  await step('feature-start', ['/workflow use feature', '/workflow start implement feature', '/workflow status']);
  await step('feature-cancel-chat', ['/workflow cancel', 'hello once more', '谢谢你']);
} finally { child.stdin.end(); await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); }); }
const events = existsSync(routingLog) ? readFileSync(routingLog, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
const payloads = existsSync(payloadLog) ? readFileSync(payloadLog, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
const selections = events.filter((entry) => entry.kind === 'selection').map((entry) => entry.workflowId);
const checks = {
  chatNoRun: steps[0]?.after === 0,
  translateExplicit: selections.includes('translate'),
  pinTranslate: selections.filter((id) => id === 'translate').length >= 2,
  planNoRun: steps[3]?.after === 0,
  planInjected: payloads.some((entry) => String(entry.systemPrompt ?? '').includes('Session Plan: read-only')),
  overrideChatInjected: payloads.some((entry) => String(entry.systemPrompt ?? '').includes('CUSTOM_CHAT_OVERRIDE')),
  chineseChatNoRun: steps.find((entry) => entry.name === 'chat-zh')?.after === 0 && payloads.some((entry) => String(entry.prompt ?? '').includes('你好') && String(entry.systemPrompt ?? '').includes('CUSTOM_CHAT_OVERRIDE')),
  thanksNoRun: steps.find((entry) => entry.name === 'thanks')?.after === 0,
  chatNoNewRunAfterFeature: steps.find((entry) => entry.name === 'feature-cancel-chat')?.before === 1 && steps.find((entry) => entry.name === 'feature-cancel-chat')?.after === 1
    && payloads.some((entry) => String(entry.prompt ?? '').includes('hello once more') && String(entry.systemPrompt ?? '').includes('CUSTOM_CHAT_OVERRIDE'))
    && payloads.some((entry) => String(entry.prompt ?? '').includes('谢谢你') && String(entry.systemPrompt ?? '').includes('CUSTOM_CHAT_OVERRIDE')),
};
const report = { binding: candidateBinding(repo, { loaded: candidateBundles.loaded }), generatedAt: new Date().toISOString(), model, steps, selections, checks, runs: runCount(), allPassed: Object.values(checks).every(Boolean), stderr: err.slice(-2000) };
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(path.join(evidence, 'stdout.txt'), `${out}\n---STDERR---\n${err}`);
console.log(JSON.stringify({ checks, selections, steps }, null, 2));
rmSync(root, { recursive: true, force: true });
if (!report.allPassed) process.exitCode = 1;
