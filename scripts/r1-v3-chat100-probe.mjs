// R1 packed 100 Chat turns: no managed run storage, Chat injection every turn, no side-effect calls.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const evidenceDir = path.join(repo, 'docs/acceptance/2026-12-23-r1/probes/chat100');
const bundle = path.join(repo, 'bundle/index.js');
const driver = path.join(repo, 'probes/r1-v3-packed-driver.mjs');
const piBin = process.env.PI_BIN ?? '/Users/jackice/.bun/bin/pi';
rmSync(evidenceDir, { recursive: true, force: true });
mkdirSync(evidenceDir, { recursive: true });
const root = path.join(tmpdir(), `r1-chat100-${process.pid}-${Date.now()}`);
const agentDir = path.join(root, 'agent'); const project = path.join(root, 'project');
mkdirSync(agentDir, { recursive: true }); mkdirSync(project, { recursive: true });
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({}, null, 2));
writeFileSync(path.join(project, 'README.md'), 'chat fixture\n');
const log = path.join(evidenceDir, 'events.jsonl'); const driverResultFile = path.join(evidenceDir, 'driver-result.json'); const resultPath = path.join(evidenceDir, 'result.json');
const child = spawn(piBin, [
  '--agent-dir', agentDir, '--session-dir', path.join(root, 'sessions'), '--mode', 'rpc',
  '--offline', '--no-extensions', '-e', driver, '-e', bundle,
  '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
  '--model', 'r1-faux/r1-1',
], { cwd: project, env: { ...process.env, R1_LOG: log, R1_RESULT: driverResultFile, R1_MARKER: path.join(project, 'blocked.txt'), R1_CHAT_ONLY: '1', R1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', PI_CODING_AGENT_DIR: agentDir }, stdio: ['pipe', 'pipe', 'pipe'] });
let stdout = ''; let stderr = ''; let buffer = ''; let lines = [];
child.stdout.on('data', (chunk) => { stdout += chunk; buffer += chunk; let i; while ((i = buffer.indexOf('\n')) >= 0) { lines.push(buffer.slice(0, i)); buffer = buffer.slice(i + 1); } });
child.stderr.on('data', (chunk) => { stderr += chunk; });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitSettled(count, timeout = 15000) { const deadline = Date.now() + timeout; while (Date.now() < deadline) { if (lines.filter((l) => l.includes('"agent_settled"')).length >= count) return; await sleep(20); } throw new Error(`timeout settled ${count}`); }
try {
  await sleep(900);
  for (let i = 1; i <= 100; i += 1) {
    child.stdin.write(`${JSON.stringify({ id: `chat-${i}`, type: 'prompt', message: `hello ${i}` })}\n`);
    await waitSettled(i);
  }
  await sleep(300);
  const driverResult = existsSync(driverResultFile) ? JSON.parse(readFileSync(driverResultFile, 'utf8')) : { providerContexts: [], calls: [], ended: [], executedTools: [] };
  const contexts = driverResult.providerContexts ?? [];
  const runsDir = path.join(agentDir, 'workflows/v2/runs');
  const result = {
    version: 1, generatedAt: new Date().toISOString(), turnCount: 100, providerContextCount: contexts.length,
    checks: {
      hundredTurns: lines.filter((l) => l.includes('"agent_settled"')).length >= 100,
      allContextsChat: contexts.length >= 100 && contexts.every((c) => c.hasChat === true),
      noToolCalls: (driverResult.calls?.length ?? 0) === 0 && (driverResult.ended?.length ?? 0) === 0,
      noManagedRunStorage: !existsSync(runsDir),
      noSideEffects: (driverResult.executedTools?.length ?? 0) === 0,
    },
  };
  result.allPassed = Object.values(result.checks).every(Boolean);
  writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
  if (!result.allPassed) process.exitCode = 1;
} catch (error) {
  writeFileSync(path.join(evidenceDir, 'error.txt'), `${String(error)}\n---STDOUT---\n${stdout}\n---STDERR---\n${stderr}\n`);
  console.error(String(error)); process.exitCode = 1;
} finally {
  try { child.stdin.end(); } catch {}
  await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
  writeFileSync(path.join(evidenceDir, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}`);
  rmSync(root, { recursive: true, force: true });
}
