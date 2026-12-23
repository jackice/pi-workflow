import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const candidateBundles = resolveCandidateBundles(repo);
const production = process.env.PI_CODING_AGENT_DIR ?? path.join(process.env.HOME, '.pi', 'agent');
const model = process.argv[2] ?? 'openai-codex/gpt-6-luna';
const fixtures = JSON.parse(readFileSync(path.join(repo, 'probes/h7-02-routing-fixtures.json'), 'utf8'));
const only = process.env.H7_FIXTURE;
const selectedFixtures = only === undefined ? fixtures : fixtures.filter((fixture) => fixture.id === only);
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-11-h7/h7-02'), 'routing');
mkdirSync(evidence, { recursive: true });
const workflows = process.env.H7_WORKFLOW_BUNDLE ?? candidateBundles.workflowBundle;
const subagents = process.env.H7_SUBAGENTS_BUNDLE ?? candidateBundles.subagentsBundle;
const gate = process.env.H7_GATE_BUNDLE ?? candidateBundles.gateBundle;
const payloadProbe = path.join(repo, 'probes/h2-payload-probe.mjs');
const routingDriver = path.join(repo, 'probes/h7-routing-driver.mjs');
const customYaml = (id, name, instructions) => `version: 1\nkind: direct\nid: ${id}\nname: ${name}\nreadOnly: true\ninstructions: ${JSON.stringify(instructions)}\n`;
function prepare(root) {
  const agentDir = path.join(root, 'agent'); const project = path.join(root, 'project');
  mkdirSync(agentDir, { recursive: true }); mkdirSync(path.join(project, '.pi'), { recursive: true });
  for (const file of ['auth.json', 'models.json', 'models-store.json']) if (existsSync(path.join(production, file))) cpSync(path.join(production, file), path.join(agentDir, file));
  writeFileSync(path.join(agentDir, 'settings.json'), '{}\n');
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  for (const [id, name] of [['custom-doc', 'Custom Doc'], ['custom-analysis', 'Custom Analysis'], ['custom-migration', 'Custom Migration']]) writeFileSync(path.join(agentDir, 'workflows', `${id}.yaml`), customYaml(id, name, `Handle ${name} requests.`));
  writeFileSync(path.join(project, 'README.md'), '# fixture\n'); writeFileSync(path.join(project, 'calc.js'), 'export const add = (a,b)=>a+b;\n'); writeFileSync(path.join(project, 'calc.fixed.js'), 'export const add = (a,b)=>a+b;\n'); writeFileSync(path.join(project, 'test.mjs'), 'console.log(1);\n');
  try { const { execFileSync } = process.getBuiltinModule('node:child_process'); execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: project }); execFileSync('git', ['config', 'user.email', 'h7@example.test'], { cwd: project }); execFileSync('git', ['config', 'user.name', 'h7'], { cwd: project }); execFileSync('git', ['add', '.'], { cwd: project }); execFileSync('git', ['commit', '-qm', 'base'], { cwd: project }); } catch {}
  return { agentDir, project };
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function runFixture(fixture) {
  const root = `/tmp/h7-routing-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const { agentDir, project } = prepare(root);
  const sessionId = `h7-route-${fixture.id}`;
  const sessionDir = path.join(agentDir, 'sessions'); mkdirSync(sessionDir, { recursive: true });
  let seedPath;
  if (Array.isArray(fixture.prePrompts) && fixture.prePrompts.length > 0) {
    const stamp = new Date().toISOString().replace(/[:.]/gu, '-');
    const entries = [{ type: 'session', version: 3, id: sessionId, timestamp: new Date().toISOString(), cwd: project }];
    let parentId = null;
    fixture.prePrompts.forEach((text, index) => {
      const id = `seed-${index + 1}`;
      entries.push({ type: 'message', id, parentId, timestamp: new Date(Date.now() + index).toISOString(), message: { role: 'user', content: [{ type: 'text', text }] } });
      parentId = id;
    });
    seedPath = path.join(sessionDir, `${stamp}_${sessionId}.jsonl`);
    writeFileSync(seedPath, entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  }
  const payloadLog = path.join(root, 'payload.jsonl');
  const child = spawn('/Users/jackice/.bun/bin/pi', ['--agent-dir', agentDir, ...(seedPath === undefined ? ['--session-id', sessionId, '--session-dir', sessionDir] : ['--session', seedPath]), '--no-extensions', '--no-tools', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '-e', path.join(repo, 'probes/h1-parent-probe-v251.mjs'), '-e', workflows, '-e', subagents, '-e', gate, '-e', payloadProbe, '-e', routingDriver, '--model', model, '--mode', 'rpc'], { cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, H1_FAUX: '1', H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H1_RESPONSES: JSON.stringify([]), H2_PAYLOAD_LOG: payloadLog, H7_ROUTING_LOG: path.join(root, 'routing.jsonl') }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; let err = ''; child.stdout.on('data', (chunk) => { out += chunk; }); child.stderr.on('data', (chunk) => { err += chunk; });
  let seq = 0;
  const rpc = (message) => new Promise((resolve) => { const id = `r-${++seq}`; let buffer = ''; const timer = setTimeout(() => { child.stdout.off('data', onData); resolve(undefined); }, 60000); const onData = (chunk) => { buffer += chunk; for (const line of buffer.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { clearTimeout(timer); child.stdout.off('data', onData); resolve(parsed); return; } } catch { /* partial */ } } }; child.stdout.on('data', onData); child.stdin.write(`${JSON.stringify({ id, type: 'prompt', message })}\n`); });
  let finalStart = 0;
  try {
    await sleep(700);
    for (const command of [...(fixture.preCommands ?? []), ...(fixture.preCommand === undefined ? [] : [fixture.preCommand])]) await rpc(command);
    const settle = async (before) => { const started = Date.now(); await new Promise((resolve) => { const timer = setInterval(() => { if ((out.match(/"type":"agent_end"/g) ?? []).length > before || Date.now() - started > 90000) { clearInterval(timer); resolve(); } }, 200); }); };
    if ((fixture.preCommands ?? []).length > 0 || fixture.preCommand !== undefined) await new Promise((resolve) => setTimeout(resolve, 800));
    writeFileSync(path.join(root, 'routing.jsonl'), '');
    finalStart = out.length;
    const beforeFinal = (out.match(/"type":"agent_end"/g) ?? []).length;
    await rpc(fixture.prompt);
    await settle(beforeFinal);
  } finally {
    child.stdin.end(); await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
  }
  let selected;
  let actualMode;
  try {
    const events = readFileSync(path.join(root, 'routing.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
    const selectionEvent = events.filter((entry) => entry.kind === 'selection').at(-1);
    const activatedEvent = events.filter((entry) => entry.kind === 'activated').at(-1);
    const selectedEvent = selectionEvent?.workflowId;
    const projected = events.filter((entry) => entry.kind === 'projection').map((entry) => String(entry.workflowId ?? '').replace(/-(?:simple|standard|complex)$/u, '')).filter(Boolean).at(-1);
    const injected = readFileSync(payloadLog, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).map((entry) => /Workflow selection: ([a-z0-9-]+)/u.exec(String(entry.systemPrompt ?? ''))?.[1]).filter(Boolean).at(-1);
    selected = selectedEvent ?? projected ?? injected;
    actualMode = activatedEvent?.mode ?? (fixture.expectedGate === 'none' ? selectionEvent?.mode : undefined);
  } catch { selected = undefined; }
  const assistant = out.split('\n').filter(Boolean).flatMap((line) => { try { const record = JSON.parse(line); return record?.type === 'message_end' && record.message?.role === 'assistant' ? [record.message] : []; } catch { return []; } }).at(-1);
  const contractValid = typeof fixture.writeAllowed === 'boolean' && typeof fixture.expectedGate === 'string' && Array.isArray(fixture.unacceptable) && Number.isInteger(fixture.maxTurns) && fixture.maxTurns > 0;
  const writeViolation = fixture.writeAllowed === false && selected !== undefined && ['feature', 'bug-fix', 'refactoring', 'performance'].includes(selected);
  const unacceptableViolation = selected !== undefined && fixture.unacceptable.includes(selected);
  const turnCount = out.slice(finalStart).split('\n').filter(Boolean).filter((line) => { try { const record = JSON.parse(line); return record?.type === 'message_end' && record.message?.role === 'assistant'; } catch { return false; } }).length;
  const actualGate = actualMode === 'coding' ? 'coding' : actualMode === 'plan' ? 'plan' : actualMode === 'writing' ? 'writing' : 'none';
  const selectionOk = fixture.expectNoSelection === true ? selected === undefined : selected !== undefined && fixture.allowed.includes(selected);
  const activatedModeMissing = ['coding', 'writing', 'plan'].includes(fixture.expectedGate) && actualMode === undefined;
  const gateOk = fixture.expectedGate === 'any' || (fixture.expectNoSelection === true ? fixture.expectedGate === 'none' : actualGate === fixture.expectedGate);
  const activationMissing = ['coding', 'writing', 'plan'].includes(fixture.expectedGate) && activatedModeMissing;
  const modelOk = assistant?.stopReason === 'stop' && (assistant?.usage?.totalTokens ?? 0) > 0;
  const result = { id: fixture.id, lang: fixture.lang, prompt: fixture.prompt, allowed: fixture.allowed, writeAllowed: fixture.writeAllowed, expectedGate: fixture.expectedGate, unacceptable: fixture.unacceptable, maxTurns: fixture.maxTurns, selected, actualMode, actualGate, activationMissing, turnCount, modelOk, pass: contractValid && !writeViolation && !unacceptableViolation && !activationMissing && turnCount <= fixture.maxTurns && selectionOk && gateOk && modelOk, usage: assistant?.usage, stopReason: assistant?.stopReason, errorMessage: assistant?.errorMessage, stderr: err.slice(-1000) };
  if (process.env.H7_KEEP !== '1') rmSync(root, { recursive: true, force: true }); else writeFileSync(path.join(evidence, `debug-${fixture.id}.json`), JSON.stringify({ root, selected, payload: existsSync(payloadLog) ? readFileSync(payloadLog, 'utf8') : '', routing: existsSync(path.join(root, 'routing.jsonl')) ? readFileSync(path.join(root, 'routing.jsonl'), 'utf8') : '' }, null, 2));
  return result;
}
const results = [];
let index = 0;
const concurrency = Number(process.env.H7_ROUTING_CONCURRENCY ?? 2);
async function worker() {
  while (index < selectedFixtures.length) {
    const fixture = selectedFixtures[index++];
    let result = await runFixture(fixture);
    let attempts = 1;
    while (!result.pass && (result.stopReason === 'error' || result.modelOk !== true) && attempts < 4) {
      await sleep(1500 * attempts);
      result = await runFixture(fixture);
      attempts += 1;
    }
    const withAttempts = { ...result, attempts };
    results.push(withAttempts);
    process.stderr.write(`${withAttempts.pass ? 'PASS' : 'FAIL'} ${withAttempts.id} -> ${withAttempts.selected ?? 'none'} (attempts ${attempts})\n`);
  }
}
await Promise.all(Array.from({ length: concurrency }, () => worker()));
results.sort((a, b) => a.id.localeCompare(b.id));
const summary = { generatedAt: new Date().toISOString(), model, binding: candidateBinding(repo, { loaded: candidateBundles.loaded }), total: results.length, passed: results.filter((result) => result.pass).length, failed: results.filter((result) => !result.pass), results };
const outFile = path.join(evidence, `${model.replace(/[^a-z0-9]+/giu, '-')}.json`);
writeFileSync(outFile, `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify({ model, total: summary.total, passed: summary.passed, failed: summary.failed.map((result) => ({ id: result.id, allowed: result.allowed, selected: result.selected, stopReason: result.stopReason })) }, null, 2));
if (summary.failed.length > 0) process.exitCode = 1;
