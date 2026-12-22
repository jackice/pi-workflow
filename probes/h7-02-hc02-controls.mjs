import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { candidateBinding } from './h7-candidate-binding.mjs';

const repo = process.cwd();
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-02'), 'hc02-controls');
rmSync(evidence, { recursive: true, force: true });
mkdirSync(evidence, { recursive: true });
const candidatePath = process.env.H7_CANDIDATE_RESULT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/candidate/result.json');
const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
const packagesDir = path.join(path.dirname(candidatePath), 'packages');
const root = mkdtempSync(path.join(tmpdir(), 'h7-hc02-'));
const sourceNodeModules = {
  workflow: path.join(repo, 'node_modules'),
  subagents: path.resolve(repo, '../pi-subagents/node_modules'),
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
const workflowDir = extractPackage('workflow');
const subagentsDir = extractPackage('subagents');
const workflowBundle = path.join(workflowDir, 'bundle/index.js');
 const subagentsBundle = path.join(subagentsDir, 'bundle/index.js');
 const parentProbe = path.join(repo, 'probes/h1-parent-probe-v251.mjs');
const childProvider = path.join(repo, 'probes/h1-child-provider-v251.mjs');
const piAi = '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';
const piBin = '/Users/jackice/.bun/bin/pi';
const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const loaded = {
  workflow: { path: workflowBundle, sha256: sha256File(workflowBundle) },
  subagents: { path: subagentsBundle, sha256: sha256File(subagentsBundle) },
};

const agentDir = path.join(root, 'agent');
const workDir = path.join(root, 'work');
mkdirSync(agentDir, { recursive: true });
mkdirSync(workDir, { recursive: true });
writeFileSync(path.join(agentDir, 'settings.json'), '{}\n');
const log = path.join(evidence, 'events.jsonl');
const child = spawn(piBin, [
  '--agent-dir', agentDir,
  '--session-dir', path.join(root, 'sessions'),
  '--no-extensions',
  '-e', parentProbe,
  '-e', workflowBundle,
  '-e', subagentsBundle,
  '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
  '--model', 'faux-h1/faux-1', '--mode', 'rpc',
], {
  cwd: workDir,
  env: {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    PI_SUBAGENTS_TEST_HOOKS: '1',
    PI_SUBAGENTS_TEST_PROVIDER_MODULE: childProvider,
    H1_PI_AI: piAi,
    H1_FAUX: '1',
    H1_LOG: log,
    H1_T0: String(Date.now()),
    H1_CHILD_OUTPUT: 'H1_CHILD_OK',
    H1_SCENARIO: 'controls',
  },
  stdio: ['pipe', 'pipe', 'pipe'],
});
let stdout = '';
let stderr = '';
child.stdout.on('data', (chunk) => { stdout += chunk; });
child.stderr.on('data', (chunk) => { stderr += chunk; });
const deadline = Date.now() + 180000;
while (Date.now() < deadline) {
  const content = existsSync(log) ? readFileSync(log, 'utf8') : '';
  if (content.includes('controls_done') || content.includes('controls_error')) break;
  await new Promise((resolve) => setTimeout(resolve, 200));
}
child.stdin.end();
await new Promise((resolve) => {
  const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 5000);
  child.on('close', () => { clearTimeout(timer); resolve(); });
});
writeFileSync(path.join(evidence, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}`);
const events = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
const done = events.find((event) => event.event === 'controls_done');
const error = events.find((event) => event.event === 'controls_error');
const checks = done?.checks ?? error?.checks ?? {};
const artifacts = existsSync(log) ? [
  { path: 'events.jsonl', sha256: sha256File(log) },
  { path: 'stdout.txt', sha256: sha256File(path.join(evidence, 'stdout.txt')) },
] : [{ path: 'stdout.txt', sha256: sha256File(path.join(evidence, 'stdout.txt')) }];
const result = {
  version: 1,
  schema: 'h7-hc02-controls@1',
  generatedAt: new Date().toISOString(),
  binding: candidateBinding(repo, { loaded }),
  checks,
  artifacts,
  allPassed: Object.values(checks).length > 0 && Object.values(checks).every(Boolean) && error === undefined,
  error: error?.message ?? null,
};
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ checks, allPassed: result.allPassed, error: result.error }, null, 2));
rmSync(root, { recursive: true, force: true });
if (!result.allPassed) process.exitCode = 1;
