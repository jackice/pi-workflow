// R0 宿主信任与输入来源探针运行器：untrusted/trusted 两个隔离项目各运行一次真实 Pi RPC。
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const evidenceDir = path.join(repo, 'docs/acceptance/2026-12-23-r0/probes/trust');
const driver = path.join(repo, 'probes/r0-trust-driver.mjs');
const piBin = process.env.PI_BIN ?? '/Users/jackice/.bun/bin/pi';
const piAi = '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';
rmSync(evidenceDir, { recursive: true, force: true });
mkdirSync(evidenceDir, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function runCase(name, trusted) {
  const root = path.join(tmpdir(), `r0-trust-${name}-${process.pid}-${Date.now()}`);
  const agentDir = path.join(root, 'agent');
  const project = path.join(root, 'project');
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(path.join(project, '.pi'), { recursive: true });
  writeFileSync(path.join(project, 'README.md'), 'r0 trust fixture\n');
  writeFileSync(path.join(project, '.pi/settings.json'), JSON.stringify({}, null, 2));
  writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({}, null, 2));
  if (trusted) writeFileSync(path.join(agentDir, 'trust.json'), `${JSON.stringify({ [realpathSync(project)]: true }, null, 2)}\n`);
  const log = path.join(evidenceDir, `${name}-events.jsonl`);
  const resultFile = path.join(evidenceDir, `${name}-result.json`);
  const child = spawn(piBin, [
    '--agent-dir', agentDir,
    '--session-dir', path.join(root, 'sessions'),
    '--mode', 'rpc',
    '--offline', '--no-extensions',
    '-e', driver,
    '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
    '--model', 'r0-faux/r0-1',
  ], { cwd: project, env: { ...process.env, R0_TRUST_LOG: log, R0_TRUST_RESULT: resultFile, R0_PI_AI: piAi, PI_CODING_AGENT_DIR: agentDir }, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  try {
    await sleep(900);
    child.stdin.write(`${JSON.stringify({ id: 'r0-rpc-1', type: 'prompt', message: 'R0_RPC_INPUT' })}\n`);
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline && !existsSync(resultFile)) await sleep(100);
    if (!existsSync(resultFile)) throw new Error(`${name}: no result; stderr=${stderr.slice(-1000)}`);
  } finally {
    try { child.stdin.end(); } catch {}
    await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
    writeFileSync(path.join(evidenceDir, `${name}-stdout.txt`), `${stdout}\n---STDERR---\n${stderr}`);
    rmSync(root, { recursive: true, force: true });
  }
  return JSON.parse(readFileSync(resultFile, 'utf8'));
}
const untrusted = await runCase('untrusted', false);
const trusted = await runCase('trusted', true);
const summary = {
  version: 1,
  generatedAt: new Date().toISOString(),
  untrusted,
  trusted,
  checks: {
    untrustedTrustedFalse: untrusted.trusted === false,
    trustedTrustedTrue: trusted.trusted === true,
    rpcProvenance: untrusted.inputs.some((entry) => entry.source === 'rpc') && trusted.inputs.some((entry) => entry.source === 'rpc'),
    extensionProvenance: untrusted.inputs.some((entry) => entry.source === 'extension') && trusted.inputs.some((entry) => entry.source === 'extension'),
  },
  allPassed: false,
};
summary.allPassed = Object.values(summary.checks).every(Boolean);
writeFileSync(path.join(evidenceDir, 'result.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
if (!summary.allPassed) process.exitCode = 1;
