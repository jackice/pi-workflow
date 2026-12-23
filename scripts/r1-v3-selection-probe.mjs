// R1 packed custom direct workflow single-use selection probe.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const evidenceDir = path.join(repo, 'docs/acceptance/2026-12-23-r1/probes/selection');
const bundle = path.join(repo, 'bundle/index.js');
const driver = path.join(repo, 'probes/r1-v3-packed-driver.mjs');
const piBin = process.env.PI_BIN ?? '/Users/jackice/.bun/bin/pi';
rmSync(evidenceDir, { recursive: true, force: true });
mkdirSync(evidenceDir, { recursive: true });
const root = path.join(tmpdir(), `r1-select-${process.pid}-${Date.now()}`);
const agentDir = path.join(root, 'agent');
const project = path.join(root, 'project');
mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
mkdirSync(project, { recursive: true });
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({}, null, 2));
writeFileSync(path.join(project, 'README.md'), 'r1 selection fixture\n');
const translateYaml = `version: 3
id: translate
name: Translate
description: custom translate direct
execution: direct
access: read-only
agent: main
instructions: |
  TRANSLATE_CUSTOM_8421
  翻译用户文本，禁止写入项目文件。
`;
writeFileSync(path.join(agentDir, 'workflows/translate.yaml'), translateYaml);
writeFileSync(path.join(evidenceDir, 'translate.yaml'), translateYaml);
const marker = path.join(project, 'blocked.txt');
const log = path.join(evidenceDir, 'events.jsonl');
const driverResultFile = path.join(evidenceDir, 'driver-result.json');
const resultPath = path.join(evidenceDir, 'result.json');
const child = spawn(piBin, [
  '--agent-dir', agentDir, '--session-dir', path.join(root, 'sessions'), '--mode', 'rpc',
  '--offline', '--no-extensions', '-e', driver, '-e', bundle,
  '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
  '--model', 'r1-faux/r1-1',
], { cwd: project, env: { ...process.env, R1_LOG: log, R1_RESULT: driverResultFile, R1_MARKER: marker, R1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', PI_CODING_AGENT_DIR: agentDir }, stdio: ['pipe', 'pipe', 'pipe'] });
let stdout = ''; let stderr = ''; let buffer = ''; let lines = [];
child.stdout.on('data', (chunk) => { stdout += chunk; buffer += chunk; let i; while ((i = buffer.indexOf('\n')) >= 0) { lines.push(buffer.slice(0, i)); buffer = buffer.slice(i + 1); } });
child.stderr.on('data', (chunk) => { stderr += chunk; });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitSettled(count, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (lines.filter((line) => line.includes('"agent_settled"')).length >= count) return;
    await sleep(100);
  }
  throw new Error(`timeout waiting settled ${count}`);
}
const notifications = [];
try {
  await sleep(900);
  child.stdin.write(`${JSON.stringify({ id: 'p1', type: 'prompt', message: 'hello' })}\n`);
  await waitSettled(1);
  child.stdin.write(`${JSON.stringify({ id: 'use', type: 'prompt', message: '/workflow use translate' })}\n`);
  await sleep(400);
  child.stdin.write(`${JSON.stringify({ id: 'p2', type: 'prompt', message: 'bonjour' })}\n`);
  await waitSettled(2);
  child.stdin.write(`${JSON.stringify({ id: 'p3', type: 'prompt', message: 'hello again' })}\n`);
  await waitSettled(3);
  child.stdin.write(`${JSON.stringify({ id: 'pin', type: 'prompt', message: '/workflow pin translate' })}\n`);
  await sleep(300);
  child.stdin.write(`${JSON.stringify({ id: 'p4', type: 'prompt', message: 'pinned turn' })}\n`);
  await waitSettled(4);
  child.stdin.write(`${JSON.stringify({ id: 'unpin', type: 'prompt', message: '/workflow unpin' })}\n`);
  await sleep(300);
  child.stdin.write(`${JSON.stringify({ id: 'p5', type: 'prompt', message: 'unpinned turn' })}\n`);
  await waitSettled(5);
  await sleep(300);
  for (const line of lines) { try { const r = JSON.parse(line); if (r?.type === 'extension_ui_request' && r?.method === 'notify') notifications.push(r.message); } catch {} }
  const driverResult = existsSync(driverResultFile) ? JSON.parse(readFileSync(driverResultFile, 'utf8')) : { providerContexts: [], calls: [], ended: [], executedTools: [], checks: {} };
  const contexts = driverResult.providerContexts ?? [];
  const result = {
    version: 1, generatedAt: new Date().toISOString(), notifications,
    providerContexts: contexts,
    checks: {
      useNotification: notifications.some((m) => String(m).includes('next request will use translate')),
      firstTurnChat: contexts[0]?.hasChat === true && contexts[0]?.hasTranslate === false,
      useTurnTranslate: contexts[2]?.hasTranslate === true,
      useConsumedOnce: contexts[4]?.hasChat === true && contexts[4]?.hasTranslate === false,
      pinnedCustomTurn: contexts[6]?.hasTranslate === true && notifications.some((m) => String(m).includes('pinned translate')),
      unpinnedReturnsChat: contexts[8]?.hasChat === true && contexts[8]?.hasTranslate === false && notifications.some((m) => String(m).includes('selection: auto')),
      sideEffectsBlocked: driverResult.ended?.length > 0 && driverResult.ended.every((e) => e.isError === true) && (driverResult.executedTools?.length ?? 0) === 0,
      markerAbsent: !existsSync(marker) && !existsSync(`${marker}.bash`),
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
}
