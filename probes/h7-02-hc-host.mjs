import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { candidateBinding } from './h7-candidate-binding.mjs';

const repo = process.cwd();
const evidence = path.join(repo, 'docs/acceptance/2026-12-11-h7/h7-02/hc-host');
mkdirSync(evidence, { recursive: true });
const candidate = JSON.parse(readFileSync(path.join(repo, 'docs/acceptance/2026-12-11-h7/candidate/result.json'), 'utf8'));
const packagesDir = path.join(repo, 'docs/acceptance/2026-12-11-h7/candidate/packages');
const root = mkdtempSync(path.join(tmpdir(), 'h7-hc-host-'));
const sourceNodeModules = {
  workflow: path.join(repo, 'node_modules'),
  subagents: path.resolve(repo, '../pi-subagents/node_modules'),
  gate: path.resolve(repo, '../pi-approval-gate/node_modules'),
  todo: path.resolve(repo, '../pi-session-todo/node_modules'),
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
const gateDir = extractPackage('gate');
const workflowBundle = path.join(workflowDir, 'bundle/index.js');
const subagentsBundle = path.join(subagentsDir, 'bundle/index.js');
const gateEntry = path.join(gateDir, 'index.ts');
process.env.H7_WORKFLOW_BUNDLE = workflowBundle;
process.env.H7_SUBAGENTS_BUNDLE = subagentsBundle;
process.env.H7_GATE_BUNDLE = gateEntry;

const scenarios = [
  'guard-block-edit-write-bash',
  'parallel-siblings',
  'user-bash-fallthrough',
  'user-bash-operations-intercept',
  'tool-bash-gate-allow',
  'tool-bash-gate-deny',
  'plan-command-zero-main-turn',
  'auto-continue-after-settled',
  'no-turn-after-settled',
  'settle-continue',
  'settle-continue-invalid',
  'input-block',
  'command-waitforidle',
  'session-clone',
  'session-new',
  'extension-reload',
];
const scenarioRoot = path.join(evidence, 'scenarios');
rmSync(scenarioRoot, { recursive: true, force: true });
mkdirSync(scenarioRoot, { recursive: true });
const probeRun = execFileSync(process.execPath, ['scripts/h0-host-probe.mjs', ...scenarios], {
  cwd: repo,
  env: {
    ...process.env,
    H0_EVIDENCE_ROOT: scenarioRoot,
    H0_GATE_PATH: gateEntry,
    H0_EXTRA_EXTENSIONS: `${workflowBundle},${subagentsBundle}`,
    H0_PI_BIN: '/Users/jackice/.bun/bin/pi',
  },
  encoding: 'utf8',
  timeout: 240000,
  maxBuffer: 16 * 1024 * 1024,
});
writeFileSync(path.join(evidence, 'host-probe.log'), probeRun);
const scenarioResults = Object.fromEntries(scenarios.map((name) => {
  const file = path.join(scenarioRoot, name, 'result.json');
  if (!existsSync(file)) return [name, { ok: false, missing: true }];
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return [name, { ok: parsed.ok === true }];
  } catch {
    return [name, { ok: false, invalid: true }];
  }
}));

const rpcSession = (label, extensions) => new Promise((resolve) => {
  const agentDir = path.join(root, `agent-${label}`);
  const workDir = path.join(root, `work-${label}`);
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(workDir, { recursive: true });
  writeFileSync(path.join(agentDir, 'settings.json'), '{}\n');
  const child = spawn('/Users/jackice/.bun/bin/pi', ['--agent-dir', agentDir, '--no-extensions', ...extensions.flatMap((entry) => ['-e', entry]), '--offline', '--no-session', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h0/faux-1', '--mode', 'rpc'], {
    cwd: workDir,
    env: { ...process.env, H0_FAUX: '1', H0_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', PI_CODING_AGENT_DIR: agentDir },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  child.stdout.on('data', (chunk) => { out += chunk; });
  child.stderr.on('data', (chunk) => { err += chunk; });
  const send = (message) => new Promise((done) => {
    const id = message.id;
    let buffer = '';
    const timer = setTimeout(() => { child.stdout.off('data', onData); done(undefined); }, 15000);
    const onData = (chunk) => {
      buffer += chunk;
      for (const line of buffer.split('\n')) {
        try {
          const parsed = JSON.parse(line);
          if (parsed?.type === 'response' && parsed.id === id) { clearTimeout(timer); child.stdout.off('data', onData); done(parsed); return; }
        } catch { /* partial */ }
      }
    };
    child.stdout.on('data', onData);
    child.stdin.write(`${JSON.stringify(message)}\n`);
  });
  setTimeout(async () => {
    const state = await send({ id: 'state-1', type: 'get_state' });
    const command = await send({ id: 'cmd-1', type: 'prompt', message: '/workflow status' });
    child.stdin.end();
    await new Promise((done) => { const timer = setTimeout(() => { child.kill('SIGKILL'); done(); }, 2000); child.on('close', () => { clearTimeout(timer); done(); }); });
    resolve({ label, state: state?.success === true ? state.data : undefined, commandSuccess: command?.success === true, stderr: err.slice(-2000) });
  }, 800);
});
const h0Probe = path.join(repo, 'probes/h0-host-probe.mjs');
const orderA = await rpcSession('orderA', [h0Probe, gateEntry, workflowBundle, subagentsBundle]);
const orderB = await rpcSession('orderB', [h0Probe, workflowBundle, subagentsBundle, gateEntry]);
const hc02A = await rpcSession('hc02A', [h0Probe, workflowBundle, subagentsBundle, gateEntry]);
const hc02B = await rpcSession('hc02B', [h0Probe, workflowBundle, subagentsBundle, gateEntry]);

const checks = {
  scenarios: scenarios.every((name) => scenarioResults[name]?.ok === true),
  hc01Guard: scenarioResults['guard-block-edit-write-bash']?.ok === true && scenarioResults['parallel-siblings']?.ok === true && scenarioResults['user-bash-fallthrough']?.ok === true,
  hc04Settle: ['auto-continue-after-settled', 'no-turn-after-settled', 'settle-continue', 'settle-continue-invalid', 'input-block', 'command-waitforidle', 'plan-command-zero-main-turn'].every((name) => scenarioResults[name]?.ok === true),
  hc07Sessions: ['session-clone', 'session-new', 'extension-reload'].every((name) => scenarioResults[name]?.ok === true),
  hc02IndependentSessions: hc02A.state?.sessionId !== undefined && hc02B.state?.sessionId !== undefined && hc02A.state.sessionId !== hc02B.state.sessionId,
  hc02CommandsLoaded: hc02A.commandSuccess === true && hc02B.commandSuccess === true,
  hc08LoadOrder: orderA.state?.sessionId !== undefined && orderB.state?.sessionId !== undefined && orderA.commandSuccess === true && orderB.commandSuccess === true
    && !/Failed to load extension/u.test(orderA.stderr) && !/Failed to load extension/u.test(orderB.stderr),
};
const report = {
  version: 1,
  schema: 'h7-hc-host@1',
  generatedAt: new Date().toISOString(),
  binding: candidateBinding(repo),
  scenarios: scenarioResults,
  sessions: { orderA: { state: orderA.state, commandSuccess: orderA.commandSuccess, stderr: orderA.stderr }, orderB: { state: orderB.state, commandSuccess: orderB.commandSuccess, stderr: orderB.stderr }, hc02A: { state: hc02A.state, commandSuccess: hc02A.commandSuccess }, hc02B: { state: hc02B.state, commandSuccess: hc02B.commandSuccess } },
  checks,
  allPassed: Object.values(checks).every(Boolean),
};
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ checks, allPassed: report.allPassed, scenarioFailures: scenarios.filter((name) => scenarioResults[name]?.ok !== true) }, null, 2));
rmSync(root, { recursive: true, force: true });
if (!report.allPassed) process.exitCode = 1;
