// R0 Runtime 公开契约探针运行器：隔离 agentDir + 实际 pi-subagents bundle + v2 事件通道。
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const evidenceDir = path.join(repo, 'docs/acceptance/2026-12-23-r0/probes/runtime');
const subagentsRepo = path.resolve(repo, '../pi-subagents');
const bundle = path.join(subagentsRepo, 'bundle/index.js');
const piBin = process.env.PI_BIN ?? '/Users/jackice/.bun/bin/pi';
const driver = path.join(repo, 'probes/r0-runtime-driver.mjs');
rmSync(evidenceDir, { recursive: true, force: true });
mkdirSync(evidenceDir, { recursive: true });
const root = path.join(tmpdir(), `r0-runtime-${process.pid}-${Date.now()}`);
const agentDir = path.join(root, 'agent');
const work = path.join(root, 'work');
mkdirSync(agentDir, { recursive: true });
mkdirSync(work, { recursive: true });
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({}, null, 2));
const log = path.join(evidenceDir, 'events.jsonl');
const resultFile = path.join(evidenceDir, 'result.json');
const child = spawn(piBin, [
  '--agent-dir', agentDir,
  '--no-session',
  '--no-extensions',
  '-e', driver,
  '-e', bundle,
  '--offline',
  '--no-skills',
  '--no-prompt-templates',
  '--no-themes',
  '--no-context-files',
  '--model', 'r0-faux/r0-1',
  '--mode', 'rpc',
], { cwd: work, env: { ...process.env, R0_RUNTIME_LOG: log, R0_RUNTIME_RESULT: resultFile, PI_CODING_AGENT_DIR: agentDir, R0_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js' }, stdio: ['pipe', 'pipe', 'pipe'] });
let stdout = '';
let stderr = '';
child.stdout.on('data', (c) => { stdout += c; });
child.stderr.on('data', (c) => { stderr += c; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let exitCode = 1;
try {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (existsSync(resultFile)) break;
    if (child.exitCode !== null) break;
    await sleep(100);
  }
  if (!existsSync(resultFile)) throw new Error(`runtime probe did not complete; stderr=${stderr.slice(-1000)}`);
  const result = JSON.parse(readFileSync(resultFile, 'utf8'));
  exitCode = result.allPassed ? 0 : 1;
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(String(error));
  writeFileSync(path.join(evidenceDir, 'error.txt'), `${String(error)}\n---STDOUT---\n${stdout}\n---STDERR---\n${stderr}\n`);
} finally {
  try { child.stdin.end(); } catch {}
  await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
  writeFileSync(path.join(evidenceDir, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}`);
  rmSync(root, { recursive: true, force: true });
}
process.exitCode = exitCode;
