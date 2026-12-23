// R1 packed v3 host probe: real Pi loads built bundle, tests Direct guard + Chat instruction + workflow command.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const evidenceDir = path.join(repo, 'docs/acceptance/2026-12-23-r1/probes/packed-host');
const bundle = path.join(repo, 'bundle/index.js');
const driver = path.join(repo, 'probes/r1-v3-packed-driver.mjs');
const piBin = process.env.PI_BIN ?? '/Users/jackice/.bun/bin/pi';
rmSync(evidenceDir, { recursive: true, force: true });
mkdirSync(evidenceDir, { recursive: true });
const root = path.join(tmpdir(), `r1-packed-${process.pid}-${Date.now()}`);
const agentDir = path.join(root, 'agent');
const project = path.join(root, 'project');
mkdirSync(agentDir, { recursive: true });
mkdirSync(project, { recursive: true });
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({}, null, 2));
writeFileSync(path.join(project, 'README.md'), 'r1 packed fixture\n');
const marker = path.join(project, 'blocked.txt');
const bashMarker = path.join(project, 'user-bash.txt');
const log = path.join(evidenceDir, 'events.jsonl');
const driverResultFile = path.join(evidenceDir, 'driver-result.json');
const resultPath = path.join(evidenceDir, 'result.json');
const child = spawn(piBin, [
  '--agent-dir', agentDir, '--session-dir', path.join(root, 'sessions'), '--mode', 'rpc',
  '--offline', '--no-extensions', '-e', driver, '-e', bundle,
  '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
  '--model', 'r1-faux/r1-1',
], { cwd: project, env: { ...process.env, R1_LOG: log, R1_RESULT: driverResultFile, R1_MARKER: marker, R1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', PI_CODING_AGENT_DIR: agentDir }, stdio: ['pipe', 'pipe', 'pipe'] });
let stdout = ''; let stderr = '';
const lines = [];
let buffer = '';
child.stdout.on('data', (chunk) => { stdout += chunk; buffer += chunk; let i; while ((i = buffer.indexOf('\n')) >= 0) { const line = buffer.slice(0, i); buffer = buffer.slice(i + 1); lines.push(line); } });
child.stderr.on('data', (chunk) => { stderr += chunk; });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const notifications = [];
try {
  await sleep(900);
  child.stdin.write(`${JSON.stringify({ id: 'r1-prompt', type: 'prompt', message: 'hello' })}\n`);
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (lines.some((line) => line.includes('"agent_settled"'))) break;
    await sleep(100);
  }
  // 真实 user_bash enabled: blocked; off: native execution; on: blocked again.
  child.stdin.write(`${JSON.stringify({ id: 'bash-enabled', type: 'bash', command: `echo enabled > ${bashMarker}` })}\n`);
  await sleep(500);
  const blockedBash = lines.some((line) => line.includes('quiescence') || line.includes('Direct/idle guard is active'));
  const enabledMarkerAbsent = !existsSync(bashMarker);
  child.stdin.write(`${JSON.stringify({ id: 'off', type: 'prompt', message: '/workflow off' })}\n`);
  await sleep(300);
  child.stdin.write(`${JSON.stringify({ id: 'bash-off', type: 'bash', command: `echo off > ${bashMarker}` })}\n`);
  await sleep(600);
  const offMarkerPresent = existsSync(bashMarker);
  child.stdin.write(`${JSON.stringify({ id: 'on', type: 'prompt', message: '/workflow on' })}\n`);
  await sleep(300);
  if (existsSync(bashMarker)) rmSync(bashMarker, { force: true });
  child.stdin.write(`${JSON.stringify({ id: 'bash-enabled2', type: 'bash', command: `echo enabled2 > ${bashMarker}` })}\n`);
  await sleep(500);
  const enabledMarkerAbsent2 = !existsSync(bashMarker);
  child.stdin.write(`${JSON.stringify({ id: 'plan-goal', type: 'prompt', message: '/workflow plan 分析仓库' })}\n`);
  await sleep(300);
  child.stdin.write(`${JSON.stringify({ id: 'r1-pin', type: 'prompt', message: '/workflow pin feature' })}\n`);
  await sleep(400);
  child.stdin.write(`${JSON.stringify({ id: 'r1-status', type: 'prompt', message: '/workflow status' })}\n`);
  await sleep(500);
  for (const line of lines) { try { const record = JSON.parse(line); if (record?.type === 'extension_ui_request' && record?.method === 'notify') notifications.push(record.message); } catch { /* ignore */ } }
  const result = existsSync(driverResultFile) ? JSON.parse(readFileSync(driverResultFile, 'utf8')) : { version: 1, checks: {}, injections: [], providerContexts: [], calls: [], started: [], ended: [], executedTools: [], notifications };
  const allCalls = result.calls.map((entry) => entry.toolName);
  result.checks.writeCallObserved = allCalls.includes('write');
  result.checks.bashCallObserved = allCalls.includes('bash');
  result.checks.workflowCommands = notifications.some((message) => String(message).includes('pinned feature')) && notifications.some((message) => String(message).includes('selection=pinned(feature)') || String(message).includes('pinned(feature)'));
  result.checks.userBashBlockedEnabled = enabledMarkerAbsent && enabledMarkerAbsent2;
  result.checks.userBashNativeAfterOff = offMarkerPresent;
  result.checks.planUnavailable = notifications.some((message) => String(message).includes('PLAN_UNAVAILABLE'));
  result.checks.offOnCommands = notifications.some((message) => String(message).includes('workflow off')) && notifications.some((message) => String(message).includes('workflow on'));
  result.checks.noExecutedProbe = result.executedTools.length === 0;
  result.checks.sideEffectsBlocked = result.ended.length === result.calls.length && result.ended.length > 0 && result.ended.every((entry) => entry.isError === true);
  result.checks.markerAbsent = !existsSync(marker) && !existsSync(`${marker}.bash`);
  result.checks.chatInstructionInjected = result.injections.some((entry) => entry.containsChatInstruction === true || entry.providerContextHasChat === true);
  result.appEvents = notifications.slice(-20);
  result.allPassed = Object.values(result.checks).every(Boolean);
  writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ checks: result.checks, calls: result.calls, started: result.started, notifications, allPassed: result.allPassed }, null, 2));
  if (!result.allPassed) process.exitCode = 1;
} catch (error) {
  writeFileSync(path.join(evidenceDir, 'error.txt'), `${String(error)}\n---STDOUT---\n${stdout}\n---STDERR---\n${stderr}\n`);
  console.error(String(error));
  process.exitCode = 1;
} finally {
  try { child.stdin.end(); } catch {}
  await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
  writeFileSync(path.join(evidenceDir, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}`);
}
