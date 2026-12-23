import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { candidateBinding } from './h7-candidate-binding.mjs';

const repo = process.cwd();
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-02'), 'hc09-version');
mkdirSync(evidence, { recursive: true });
const candidatePath = process.env.H7_CANDIDATE_RESULT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/candidate/result.json');
const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
const packagesDir = path.join(path.dirname(candidatePath), 'packages');
const root = mkdtempSync(path.join(tmpdir(), 'h7-hc09-'));
const sourceNodeModules = {
  workflow: path.join(repo, 'node_modules'),
  subagents: path.resolve(repo, '../pi-subagents/node_modules'),
  gate: path.resolve(repo, '../pi-approval-gate/node_modules'),
};
const extractPackage = (name) => {
  const pkg = candidate.packages[name];
  const tarball = path.join(packagesDir, pkg.tarball);
  if (!existsSync(tarball)) throw new Error(`CANDIDATE_TARBALL_MISSING:${name}`);
  const dest = path.join(root, name);
  mkdirSync(dest, { recursive: true });
  execFileSync('tar', ['-xzf', tarball, '-C', dest]);
  const packageDir = path.join(dest, 'package');
  if (existsSync(sourceNodeModules[name])) {
    try { symlinkSync(sourceNodeModules[name], path.join(packageDir, 'node_modules')); } catch { /* best effort */ }
  }
  return packageDir;
};
const workflowBundle = path.join(extractPackage('workflow'), 'bundle/index.js');
const subagentsBundle = path.join(extractPackage('subagents'), 'bundle/index.js');
 const gateEntry = path.join(extractPackage('gate'), 'index.ts');
 const h0Probe = path.join(repo, 'probes/h0-host-probe.mjs');
const piBin = process.env.HC09_PI_BIN ?? '/Users/jackice/.bun/bin/pi';
const piAi = process.env.HC09_PI_AI ?? '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';
const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const loaded = {
  workflow: { path: workflowBundle, sha256: sha256File(workflowBundle) },
  subagents: { path: subagentsBundle, sha256: sha256File(subagentsBundle) },
  gate: { path: gateEntry, sha256: sha256File(gateEntry) },
};

const versionText = execFileSync(piBin, ['--version'], { encoding: 'utf8' }).trim();
const versionMatch = versionText.match(/(\d+)\.(\d+)\.(\d+)/u);
const version = versionMatch === null ? null : { major: Number(versionMatch[1]), minor: Number(versionMatch[2]), patch: Number(versionMatch[3]) };
const agentDir = path.join(root, 'agent');
const workDir = path.join(root, 'work');
mkdirSync(agentDir, { recursive: true });
mkdirSync(workDir, { recursive: true });
writeFileSync(path.join(agentDir, 'settings.json'), '{}\n');
const logFile = path.join(evidence, 'events.jsonl');
const child = spawn(piBin, [
  '--agent-dir', agentDir, '--no-session', '--no-extensions',
  '-e', h0Probe, '-e', gateEntry, '-e', subagentsBundle, '-e', workflowBundle,
  '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
  '--model', 'faux-h0/faux-1', '--mode', 'rpc',
], {
  cwd: workDir,
  env: {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    H0_FAUX: '1',
    H0_PI_AI: piAi,
    H0_LOG: logFile,
    H0_T0: String(Date.now()),
    H0_FAUX_RESPONSES: '[]',
  },
  stdio: ['pipe', 'pipe', 'pipe'],
});
let stderr = '';
child.stderr.on('data', (chunk) => { stderr += chunk; });
const response = await new Promise((resolve) => {
  const id = 'hc09-state';
  let buffer = '';
  const timer = setTimeout(() => { child.stdout.off('data', onData); resolve(undefined); }, 15000);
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
  child.stdin.write(`${JSON.stringify({ id, type: 'get_state' })}\n`);
});
child.stdin.end();
await new Promise((resolve) => {
  const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000);
  child.on('close', () => { clearTimeout(timer); resolve(); });
});
const events = existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
const sessionStart = events.find((event) => event.event === 'session_start');
const activeTools = sessionStart?.activeTools;
const checks = {
  versionRecorded: version !== null,
  versionAtLeast180: version !== null && (version.major > 1 || (version.major === 1 && (version.minor > 8 || (version.minor === 8 && version.patch >= 0)))),
  candidateLoaded: response?.success === true && Array.isArray(activeTools) && activeTools.includes('workflow') && activeTools.includes('task'),
};
const artifacts = existsSync(logFile) ? [{ path: 'events.jsonl', sha256: sha256File(logFile) }] : [];
const report = {
  version: 1,
  schema: 'h7-hc09-version@1',
  generatedAt: new Date().toISOString(),
  binding: candidateBinding(repo, { loaded }),
  piVersion: versionText,
  activeTools,
  artifacts,
  checks,
  allPassed: Object.values(checks).every(Boolean),
  stderr: stderr.slice(-1000),
};
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ piVersion: versionText, checks, allPassed: report.allPassed }, null, 2));
rmSync(root, { recursive: true, force: true });
if (!report.allPassed) process.exitCode = 1;
