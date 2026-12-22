import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';

const repo = process.cwd();
const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-02'), 'hc-host');
mkdirSync(evidence, { recursive: true });
const candidatePath = process.env.H7_CANDIDATE_RESULT ?? path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/candidate/result.json');
const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
const packagesDir = path.join(path.dirname(candidatePath), 'packages');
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
const candidateBundles = resolveCandidateBundles(repo);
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
  const logFile = path.join(agentDir, 'h0.log');
  const child = spawn('/Users/jackice/.bun/bin/pi', ['--agent-dir', agentDir, '--no-extensions', ...extensions.flatMap((entry) => ['-e', entry]), '--offline', '--no-session', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h0/faux-1', '--mode', 'rpc'], {
    cwd: workDir,
    env: { ...process.env, H0_FAUX: '1', H0_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', PI_CODING_AGENT_DIR: agentDir, H0_LOG: logFile },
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
    const events = existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
    const sessionStart = events.find((event) => event.event === 'session_start');
    resolve({ label, state: state?.success === true ? state.data : undefined, commandSuccess: command?.success === true, activeTools: sessionStart?.activeTools, stderr: err.slice(-2000) });
  }, 800);
});
const h0Probe = path.join(repo, 'probes/h0-host-probe.mjs');
const activeReload = () => new Promise((resolve) => {
  const agentDir = path.join(root, 'agent-active');
  const workDir = path.join(root, 'work-active');
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(workDir, { recursive: true });
  writeFileSync(path.join(workDir, 'README.md'), '# fixture\n');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: workDir });
  execFileSync('git', ['config', 'user.email', 'h7@example.test'], { cwd: workDir });
  execFileSync('git', ['config', 'user.name', 'h7'], { cwd: workDir });
  execFileSync('git', ['add', '-A'], { cwd: workDir });
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: workDir });
  writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true } }, null, 2));
  const logFile = path.join(root, 'hc07-active.log');
  const child = spawn('/Users/jackice/.bun/bin/pi', ['--agent-dir', agentDir, '--session-id', 'hc07-active', '--session-dir', path.join(agentDir, 'sessions'), '--no-extensions', '-e', h0Probe, '-e', gateEntry, '-e', workflowBundle, '-e', subagentsBundle, '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h0/faux-1', '--mode', 'rpc'], {
    cwd: workDir,
    env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, H0_FAUX: '1', H0_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H0_LOG: logFile, H0_T0: String(Date.now()), H0_FAUX_RESPONSES: JSON.stringify([{ calls: [{ name: 'workflow', args: { action: 'status' } }] }, 'DONE']) },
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
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  setTimeout(async () => {
    await send({ id: 'a1', type: 'prompt', message: '/workflow start implement the feature' });
    await wait(1500);
    const runsRoot = path.join(agentDir, 'workflows', 'v2', 'runs');
    const runIds = existsSync(runsRoot) ? readdirSync(runsRoot) : [];
    const runtimeFile = runIds.length > 0 ? path.join(runsRoot, runIds[0], 'runtime.json') : undefined;
    const runtimeBefore = runtimeFile !== undefined && existsSync(runtimeFile);
    let runtimeMeta;
    try { runtimeMeta = runtimeFile !== undefined && existsSync(runtimeFile) ? JSON.parse(readFileSync(runtimeFile, 'utf8')) : undefined; } catch { runtimeMeta = undefined; }
    await send({ id: 'a2', type: 'prompt', message: '/h0-reload-command' });
    await wait(2500);
    await send({ id: 'a3', type: 'prompt', message: 'check workflow status' });
    await wait(2000);
    child.stdin.end();
    await new Promise((done) => { const timer = setTimeout(() => { child.kill('SIGKILL'); done(); }, 2000); child.on('close', () => { clearTimeout(timer); done(); }); });
    const events = existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
    const statusResult = out.split('\n').filter(Boolean).flatMap((line) => {
      try {
        const record = JSON.parse(line);
        if (record?.type !== 'tool_execution_end' || record.toolName !== 'workflow') return [];
        return [String(record.result?.content?.[0]?.text ?? '')];
      } catch { return []; }
    }).at(-1);
    let statusBody;
    try { statusBody = JSON.parse(String(statusResult ?? '')); } catch { statusBody = undefined; }
    if (existsSync(logFile)) cpSync(logFile, path.join(scenarioRoot, 'hc07-active.log'));
    const restoredRef = statusBody?.runtime?.workspace?.ref;
    const metaRef = runtimeMeta?.workspaceRef;
    const runtimeRestored = typeof restoredRef?.workspaceId === 'string' && restoredRef.workspaceId === metaRef?.workspaceId && restoredRef.generation === metaRef?.generation && statusBody?.run?.id === runIds[0];
    resolve({
      runCount: runIds.length,
      runtimeBefore,
      runtimeFileAfter: runtimeFile !== undefined && existsSync(runtimeFile),
      runtimeMeta,
      extensionLoads: events.filter((event) => event.event === 'extension_load').length,
      sessionStarts: events.filter((event) => event.event === 'session_start').length,
      reloadShutdown: events.some((event) => event.event === 'session_shutdown' && event.reason === 'reload'),
      runtimeRestored,
      statusBody: statusBody === undefined ? undefined : { runId: statusBody.run?.id, runtime: statusBody.runtime?.workspace?.ref },
      stderr: err.slice(-2000),
    });
  }, 900);
});
const orderA = await rpcSession('orderA', [h0Probe, gateEntry, workflowBundle, subagentsBundle]);
const orderB = await rpcSession('orderB', [h0Probe, workflowBundle, subagentsBundle, gateEntry]);
const todoEntry = path.join(extractPackage('todo'), 'index.ts');
const orderC = await rpcSession('orderC', [
  h0Probe,
  path.resolve(repo, '../hashline/index.ts'),
  path.resolve(repo, '../pi-tool-ui/src/index.ts'),
  path.resolve(repo, '../pi-lsp/src/index.ts'),
  path.resolve(repo, '../pi-dap/src/index.ts'),
  todoEntry,
  gateEntry,
  workflowBundle,
  subagentsBundle,
]);
const hc02A = await rpcSession('hc02A', [h0Probe, workflowBundle, subagentsBundle, gateEntry]);
const hc02B = await rpcSession('hc02B', [h0Probe, workflowBundle, subagentsBundle, gateEntry]);
const hc07Active = await activeReload();

const checks = {
  scenarios: scenarios.every((name) => scenarioResults[name]?.ok === true),
  hc01Guard: scenarioResults['guard-block-edit-write-bash']?.ok === true && scenarioResults['parallel-siblings']?.ok === true && scenarioResults['user-bash-fallthrough']?.ok === true,
  hc04Settle: ['auto-continue-after-settled', 'no-turn-after-settled', 'settle-continue', 'settle-continue-invalid', 'input-block', 'command-waitforidle', 'plan-command-zero-main-turn'].every((name) => scenarioResults[name]?.ok === true),
  hc07Sessions: ['session-clone', 'session-new', 'extension-reload'].every((name) => scenarioResults[name]?.ok === true),
  hc07ActiveReload: hc07Active.runCount === 1 && hc07Active.runtimeBefore === true && hc07Active.runtimeFileAfter === true && hc07Active.extensionLoads >= 2 && hc07Active.sessionStarts >= 2 && hc07Active.reloadShutdown === true && hc07Active.runtimeRestored === true,
  hc02IndependentSessions: hc02A.state?.sessionId !== undefined && hc02B.state?.sessionId !== undefined && hc02A.state.sessionId !== hc02B.state.sessionId,
  hc02CommandsLoaded: hc02A.commandSuccess === true && hc02B.commandSuccess === true,
  hc08LoadOrder: orderA.state?.sessionId !== undefined && orderB.state?.sessionId !== undefined && orderA.commandSuccess === true && orderB.commandSuccess === true
    && !/Failed to load extension/u.test(orderA.stderr) && !/Failed to load extension/u.test(orderB.stderr)
    && Array.isArray(orderA.activeTools) && orderA.activeTools.includes('workflow') && orderA.activeTools.includes('task') && orderA.activeTools.includes('bash')
    && Array.isArray(orderB.activeTools) && orderB.activeTools.length === orderA.activeTools.length && orderB.activeTools.every((tool) => orderA.activeTools.includes(tool))
    && orderC.state?.sessionId !== undefined && orderC.commandSuccess === true && !/Failed to load extension/u.test(orderC.stderr)
    && Array.isArray(orderC.activeTools) && orderC.activeTools.includes('workflow') && orderC.activeTools.includes('task') && orderC.activeTools.includes('bash'),
};
const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const artifacts = [];
const collectArtifacts = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectArtifacts(full);
    else artifacts.push({ path: path.relative(evidence, full), sha256: sha256File(full) });
  }
};
collectArtifacts(scenarioRoot);
artifacts.push({ path: 'host-probe.log', sha256: sha256File(path.join(evidence, 'host-probe.log')) });
artifacts.sort((left, right) => left.path.localeCompare(right.path));
const report = {
  version: 1,
  schema: 'h7-hc-host@1',
  generatedAt: new Date().toISOString(),
  binding: candidateBinding(repo, { loaded: candidateBundles.loaded }),
  artifacts,
  scenarios: scenarioResults,
  sessions: { orderA: { state: orderA.state, commandSuccess: orderA.commandSuccess, activeTools: orderA.activeTools, stderr: orderA.stderr }, orderB: { state: orderB.state, commandSuccess: orderB.commandSuccess, activeTools: orderB.activeTools, stderr: orderB.stderr }, orderC: { state: orderC.state, commandSuccess: orderC.commandSuccess, activeTools: orderC.activeTools, stderr: orderC.stderr }, hc02A: { state: hc02A.state, commandSuccess: hc02A.commandSuccess }, hc02B: { state: hc02B.state, commandSuccess: hc02B.commandSuccess }, hc07Active },
  checks,
  allPassed: Object.values(checks).every(Boolean),
};
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ checks, allPassed: report.allPassed, scenarioFailures: scenarios.filter((name) => scenarioResults[name]?.ok !== true) }, null, 2));
rmSync(root, { recursive: true, force: true });
if (!report.allPassed) process.exitCode = 1;
