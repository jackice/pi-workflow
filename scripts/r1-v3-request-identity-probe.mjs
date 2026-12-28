// 真实 Pi 宿主请求身份探针：验证同文新请求、session_tree 复用 leaf 与无文本 dedupe。
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const bundle = path.join(repo, 'bundle/index.js');
const driver = path.join(repo, 'probes/r1-v3-identity-driver.mjs');
const piBin = process.env.PI_BIN ?? '/Users/jackice/.bun/bin/pi';
const piAi = process.env.R1_PI_AI ?? '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';
const outPath = process.argv[2];
const root = mkdtempSync(path.join(tmpdir(), 'pi-workflow-identity-'));
const agentDir = path.join(root, 'agent');
const work = path.join(root, 'work');
const sessions = path.join(root, 'sessions');
mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
mkdirSync(work, { recursive: true });
mkdirSync(sessions, { recursive: true });
writeFileSync(path.join(agentDir, 'settings.json'), '{}');
writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ mode: 'auto' }, null, 2));
const logFile = path.join(root, 'events.jsonl');

const child = spawn(piBin, [
  '--agent-dir', agentDir,
  '--session-dir', sessions,
  '--no-extensions',
  '-e', bundle,
  '-e', driver,
  '--offline',
  '--no-skills',
  '--no-prompt-templates',
  '--no-themes',
  '--no-context-files',
  '--model', 'r1-identity-faux/identity-1',
  '--mode', 'rpc',
], {
  cwd: work,
  env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, R1_IDENTITY_LOG: logFile, R1_PI_AI: piAi },
  stdio: ['pipe', 'pipe', 'pipe'],
});

let stdout = '';
let stderr = '';
let buffer = '';
const lines = [];
const pending = new Map();
child.stdout.on('data', (chunk) => {
  stdout += chunk;
  buffer += chunk;
  let index = buffer.indexOf('\n');
  while (index >= 0) {
    const line = buffer.slice(0, index).replace(/\r$/, '');
    buffer = buffer.slice(index + 1);
    lines.push(line);
    let record;
    try { record = JSON.parse(line); } catch { record = null; }
    if (record?.type === 'response' && record.id && pending.has(record.id)) {
      pending.get(record.id)(record);
      pending.delete(record.id);
    }
    index = buffer.indexOf('\n');
  }
});
child.stderr.on('data', (chunk) => { stderr += chunk; });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let sequence = 0;
function request(record, timeoutMs = 30000) {
  sequence += 1;
  const id = `identity-${sequence}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`timeout waiting ${record.type}`)); }, timeoutMs);
    pending.set(id, (response) => { clearTimeout(timer); resolve(response); });
    child.stdin.write(`${JSON.stringify({ ...record, id })}\n`);
  });
}
function settledCount() {
  return lines.filter((line) => line.includes('"agent_settled"')).length;
}
async function waitSettled(previous, timeoutMs = 30000) {
  const limit = Date.now() + timeoutMs;
  while (Date.now() < limit) {
    if (settledCount() > previous) return true;
    await sleep(25);
  }
  return false;
}
function readEvents() {
  if (!existsSync(logFile)) return [];
  return readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}
async function waitEvent(predicate, nth = 0, timeoutMs = 30000) {
  const limit = Date.now() + timeoutMs;
  while (Date.now() < limit) {
    const matches = readEvents().filter(predicate);
    if (matches.length > nth) return matches[nth];
    await sleep(25);
  }
  return undefined;
}

const result = { version: 1, generatedAt: new Date().toISOString(), ok: false };
try {
  await waitEvent((event) => event.event === 'session_start');
  const prompt1 = await request({ type: 'prompt', message: 'same text' });
  const settled1 = await waitSettled(0);
  const before1 = await waitEvent((event) => event.event === 'before_agent_start' && event.hasAutoRouting, 0);

  const prompt2 = await request({ type: 'prompt', message: 'same text' });
  const settled2 = await waitSettled(1);
  const before2 = await waitEvent((event) => event.event === 'before_agent_start' && event.hasAutoRouting, 1);

  const nav = await request({ type: 'prompt', message: '/probe-nav-reused-leaf' });
  const tree = await waitEvent((event) => event.event === 'session_tree', 0);

  const prompt3 = await request({ type: 'prompt', message: 'same text' });
  const settled3 = await waitSettled(2);
  const before3 = await waitEvent((event) => event.event === 'before_agent_start' && event.hasAutoRouting, 2);

  const events = readEvents();
  const inputs = events.filter((event) => event.event === 'input');
  result.evidence = {
    prompts: [
      { success: prompt1?.success === true, settled: settled1, input: inputs[0], before: before1 },
      { success: prompt2?.success === true, settled: settled2, input: inputs[1], before: before2 },
      { success: prompt3?.success === true, settled: settled3, input: inputs[2], before: before3 },
    ],
    nav: { success: nav?.success === true, tree },
  };
  result.checks = {
    realInputHasNoRequestId: inputs.length === 3 && inputs.every((event) => event.hasRequestId === false),
    sameTextNewLeafAccepted: before1?.hasAutoRouting === true && before2?.hasAutoRouting === true && before1.leaf !== before2.leaf,
    sessionTreeReusesLeaf: tree?.newLeafId === before2?.leaf,
    reusedLeafGenerationAccepted: before3?.hasAutoRouting === true && before3.leaf === tree?.newLeafId,
  };
  result.ok = Object.values(result.checks).every(Boolean);
} catch (error) {
  result.error = String(error);
} finally {
  try { child.stdin.end(); } catch {}
  await new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 3000);
    child.on('close', () => { clearTimeout(timer); resolve(); });
  });
  if (!result.ok) result.stderrTail = stderr.slice(-1000);
  rmSync(root, { recursive: true, force: true });
}
if (outPath !== undefined) writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
