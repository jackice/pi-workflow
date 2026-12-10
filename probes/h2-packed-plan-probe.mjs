// H2-02 packed command Plan: real pi-workflow + pi-subagents + Gate, read-only child, Gate lease.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const workflowRepo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const subagentsRepo = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const gateRepo = '/Users/jackice/dev/src/github.com/jackice/pi-approval-gate';
const evidenceRoot = process.env.H2_PLAN_EVIDENCE ?? path.join(workflowRepo, 'docs/acceptance/2026-12-10-h2/packed-plan');
const root = path.join('/tmp', `h2-packed-plan-${process.pid}-${Date.now()}`);
const pi = '/Users/jackice/.bun/bin/pi';
const run = (command, args, cwd) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sha = (value) => createHash('sha256').update(value).digest('hex');
const now = () => Date.now();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function pack(name, repo, build = false) {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  if (build) run('bun', ['run', 'build'], repo);
  const line = run('npm', ['pack', '--pack-destination', dir], repo).trim().split('\n').pop();
  const tarball = path.join(dir, line);
  const extract = path.join(root, `${name}-extract`);
  mkdirSync(extract, { recursive: true });
  run('tar', ['-xzf', tarball, '-C', extract], dir);
  const packageDir = path.join(extract, 'package');
  symlinkSync(path.join(repo, 'node_modules'), path.join(packageDir, 'node_modules'), 'dir');
  return { packageDir, tarball, sha256: sha(readFileSync(tarball)) };
}

rmSync(evidenceRoot, { recursive: true, force: true });
rmSync(root, { recursive: true, force: true });
mkdirSync(evidenceRoot, { recursive: true });
mkdirSync(root, { recursive: true });
const workflow = pack('workflow', workflowRepo, true);
const subagents = pack('subagents', subagentsRepo, true);
const gate = pack('gate', gateRepo);
const agentDir = path.join(root, 'agent');
const work = path.join(root, 'work');
mkdirSync(path.join(work, 'src'), { recursive: true });
mkdirSync(agentDir, { recursive: true });
writeFileSync(path.join(work, 'src', 'file.txt'), 'PLAN_INPUT\n');
writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true, mode: 'yolo' }, ...(process.env.H2_A19 === 'compact' ? { compaction: { keepRecentTokens: 1 } } : {}) }, null, 2));
const spec = {
  version: 1,
  scopeDigest: sha('plan-scope'),
  scopeRevision: 1,
  questions: [],
  sources: [{ id: 'src', required: true, rootRef: 'src', selectors: ['file.txt'] }],
};
const specPath = path.join(root, 'plan-spec.json');
writeFileSync(specPath, JSON.stringify(spec, null, 2));
const reloadMode = process.env.H2_RELOAD === '1';
const driftMode = process.env.H2_DRIFT === '1';
const reopenMode = process.env.H2_REOPEN === '1';
const noGateMode = process.env.H2_NO_GATE === '1';
const a19Mode = process.env.H2_A19;
const a20Mode = process.env.H2_A20 === '1';
const a12Mode = process.env.H2_A12 === '1';
const a12Confirm = process.env.H2_A12_CONFIRM === '1';
const reloadLog = path.join(evidenceRoot, 'reload.jsonl');
const log = path.join(evidenceRoot, 'events.jsonl');
const childProvider = path.join(workflowRepo, 'probes/h1-child-provider-v251.mjs');
const parentProbe = path.join(workflowRepo, 'probes/h1-parent-probe-v251.mjs');
const child = spawn(pi, [
  '--agent-dir', agentDir, ...(reopenMode || a19Mode !== undefined ? ['--session-id', 'h2-plan-session', '--session-dir', path.join(root, 'sessions')] : ['--no-session']), '--no-extensions',
  '-e', parentProbe,
  '-e', path.join(workflow.packageDir, 'bundle/index.js'),
  '-e', path.join(subagents.packageDir, 'bundle/index.js'),
  ...(noGateMode ? [] : ['-e', path.join(gate.packageDir, 'index.ts')]),
  ...(reloadMode || reopenMode || a12Mode ? ['-e', path.join(workflowRepo, 'probes/h2-holder-reload.mjs')] : []),
  '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
  '--model', 'faux-h1/faux-1', '--mode', 'rpc',
], {
  cwd: work,
  env: {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    PI_WORKFLOW_PLAN_SPEC: specPath,
    PI_WORKFLOW_PLAN_AGENT: 'oracle',
    PI_SUBAGENTS_TEST_HOOKS: '1',
    PI_SUBAGENTS_TEST_PROVIDER_MODULE: childProvider,
    H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js',
    H1_FAUX: '1',
    H1_LOG: log,
    H1_T0: String(now()),
    H1_CHILD_OUTPUT: 'H1_CHILD_OK',
    ...(a19Mode === 'compact' ? { H1_RESPONSES: JSON.stringify([...Array(24)].map((_, index) => `H2_COMPACT_SEED_${index}_${'x'.repeat(4000)}`)) } : {}),
    ...(a19Mode === 'fork' ? { H1_RESPONSES: JSON.stringify(['H2_FORK_ANCHOR']) } : {}),
    ...(a20Mode ? { H1_RESPONSES: JSON.stringify([{ calls: [{ name: 'bash', args: { command: `echo H2_A20_SHOULD_NOT > ${path.join(work, 'a20-guard-marker')}` } }] }, 'H2_A20_DONE', 'H2_A20_NORMAL', 'H2_A20_NORMAL_DONE']) } : {}),
    ...(a12Mode ? { H2_RELOAD_LOG: reloadLog } : {}),
    H1_CHILD_LOG: path.join(evidenceRoot, 'child.jsonl'),
    ...(driftMode ? { H1_CHILD_DELAY_MS: '1000', H2_DRIFT_PATH: path.join(work, 'src', 'file.txt') } : {}),
    ...(reloadMode ? { H1_CHILD_DELAY_MS: '5000', H2_RELOAD_LOG: reloadLog, H2_AUTO_RELOAD: '1', H2_RELOAD_STATE: path.join(root, 'reload-state.txt'), H2_ACTIVITY_FILE: path.join(agentDir, 'approval-gate', 'activity', 'activity.json') } : {}),
    ...(reopenMode ? { H2_RELOAD_LOG: reloadLog } : {}),
    PI_APPROVAL_ACTIVITY: '1',
  },
  stdio: ['pipe', 'pipe', 'pipe'],
});
let stdout = '';
let stderr = '';
const uiMessages = [];
child.stdout.on('data', (chunk) => { stdout += chunk; });
child.stderr.on('data', (chunk) => { stderr += chunk; });
child.stdout.on('data', (chunk) => {
  for (const line of String(chunk).split('\n')) {
    try {
      const entry = JSON.parse(line);
      if (entry?.type === 'extension_ui_request' && entry?.method === 'confirm') {
        uiMessages.push(entry.message);
        child.stdin.write(`${JSON.stringify({ type: 'extension_ui_response', id: entry.id, confirmed: a12Confirm })}\n`);
      }
    } catch { /* partial line */ }
  }
});
let next = 0;
function rpc(record, timeout = 30000) {
  const id = record.id ?? `h2-plan-${++next}`;
  return new Promise((resolve, reject) => {
    let buffer = '';
    const onData = (chunk) => {
      buffer += chunk;
      for (const line of buffer.split('\n')) {
        try {
          const parsed = JSON.parse(line);
          if (parsed?.type === 'response' && parsed.id === id) {
            child.stdout.off('data', onData);
            clearTimeout(timer);
            resolve(parsed);
            return;
          }
        } catch { /* partial */ }
      }
    };
    const timer = setTimeout(() => { child.stdout.off('data', onData); reject(new Error(`rpc timeout ${id}`)); }, timeout);
    child.stdout.on('data', onData);
    child.stdin.write(`${JSON.stringify({ ...record, id })}\n`);
  });
}
let result;
try {
  await sleep(1000);
  const prompt = await rpc({ type: 'prompt', message: '/workflow plan investigate the input' });
  const runsRoot = path.join(agentDir, 'workflows', 'v2', 'runs');
  let planFile;
  const deadline = now() + 30000;
  while (now() < deadline) {
    if (existsSync(runsRoot)) {
      for (const runId of readdirSync(runsRoot)) {
        const candidate = path.join(runsRoot, runId, 'plan-result.json');
        if (existsSync(candidate)) { planFile = candidate; break; }
      }
    }
    if (planFile !== undefined) break;
    await sleep(100);
  }
  if (planFile === undefined) throw new Error('timeout waiting for plan-result.json');
  const plan = JSON.parse(readFileSync(planFile, 'utf8'));
  const activityFile = path.join(agentDir, 'approval-gate', 'activity', 'activity.json');
  const activity = existsSync(activityFile) ? JSON.parse(readFileSync(activityFile, 'utf8')) : undefined;
  const runs = existsSync(path.join(agentDir, 'subagents', 'runs')) ? readdirSync(path.join(agentDir, 'subagents', 'runs')) : [];
  const subagentResults = runs.flatMap((runId) => {
    const attemptsRoot = path.join(agentDir, 'subagents', 'runs', runId, 'attempts');
    if (!existsSync(attemptsRoot)) return [];
    return readdirSync(attemptsRoot).map((attemptId) => {
      const file = path.join(attemptsRoot, attemptId, 'run.json');
      return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
    }).filter(Boolean);
  });
  const events = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  let reloadResult;
  let reopenResult;
  if (reopenMode) {
    const runDirs = () => readdirSync(runsRoot);
    const beforeRuns = runDirs();
    const reload = await rpc({ type: 'prompt', message: '/h2-reload' });
    let reloaded = false;
    for (let i = 0; i < 100; i += 1) {
      if (existsSync(reloadLog)) {
        const text = readFileSync(reloadLog, 'utf8');
        if (text.includes('session_shutdown') && (text.match(/session_start/g) ?? []).length >= 2) { reloaded = true; break; }
      }
      await sleep(50);
    }
    await sleep(500);
    await rpc({ type: 'prompt', message: '/workflow status-json' });
    await sleep(500);
    const notifications = stdout.split('\n').filter(Boolean).map((line) => { try { return JSON.parse(line); } catch { return undefined; } }).filter((entry) => entry?.type === 'extension_ui_request' && entry?.method === 'notify');
    const statusText = notifications.map((entry) => typeof entry.message === 'string' ? entry.message : '').find((text) => text.includes('"run"')) ?? '';
    reopenResult = {
      checks: {
        reopenReloaded: reloaded,
        reopenCommandAccepted: reload.success === true,
        restoredRun: statusText.includes(plan.runId),
        noDuplicateRun: runDirs().length === beforeRuns.length && runDirs().length === 1,
      },
      statusText: statusText.slice(0, 4000),
    };
  }
  let a19Result;
  if (a19Mode !== undefined) {
    const runDirs = () => readdirSync(runsRoot);
    const runId = readdirSync(runsRoot)[0];
    const runDir = path.join(runsRoot, runId);
    const lockFile = path.join(runDir, 'controller.lock');
    const stateFile = path.join(runDir, 'state.json');
    if (a19Mode === 'fork') {
      await rpc({ type: 'prompt', message: 'fork anchor' });
      await sleep(800);
      const beforeRuns = runDirs().length;
      const clone = await rpc({ type: 'clone' }, 30000);
      await sleep(1200);
      a19Result = { checks: {
        forkAccepted: clone.success === true,
        forkDidNotTakeover: !existsSync(lockFile),
        noDuplicateRun: runDirs().length === beforeRuns,
      } };
    } else if (a19Mode === 'two-process') {
      const beforeLock = existsSync(lockFile) ? readFileSync(lockFile, 'utf8') : '';
      const beforeRuns = runDirs().length;
      const second = spawn(pi, [
        '--agent-dir', agentDir, '--session-id', 'h2-plan-session', '--session-dir', path.join(root, 'sessions'),
        '--no-extensions', '-e', path.join(workflow.packageDir, 'bundle/index.js'),
        '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--mode', 'rpc',
      ], { cwd: work, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir }, stdio: ['pipe', 'pipe', 'pipe'] });
      await sleep(1500);
      const afterLock = existsSync(lockFile) ? readFileSync(lockFile, 'utf8') : '';
      a19Result = { checks: {
        secondProcessStarted: second.exitCode === null && second.signalCode === null,
        controllerExclusive: beforeLock.length > 0 && afterLock === beforeLock,
        noDuplicateRun: runDirs().length === beforeRuns,
      } };
      second.kill('SIGKILL');
      await new Promise((resolve) => second.on('close', resolve));
    } else if (a19Mode === 'compact') {
      for (let index = 0; index < 8; index += 1) {
        await rpc({ type: 'prompt', message: `compact seed ${index}` });
        await sleep(250);
      }
      await sleep(500);
      const beforeState = existsSync(stateFile) ? readFileSync(stateFile, 'utf8') : '';
      const beforeRuns = runDirs().length;
      const compact = await rpc({ type: 'compact' }, 30000);
      await sleep(800);
      const afterState = existsSync(stateFile) ? readFileSync(stateFile, 'utf8') : '';
      a19Result = { checks: {
        compactAccepted: compact.success === true,
        cursorUnchanged: beforeState.length > 0 && afterState === beforeState,
        noDuplicateRun: runDirs().length === beforeRuns,
      }, compact };
    }
  }
  let a20Result;
  if (a20Mode) {
    const runId = readdirSync(runsRoot)[0];
    const runDir = path.join(runsRoot, runId);
    const stateFile = path.join(runDir, 'state.json');
    const planFile = path.join(runDir, 'plan-result.json');
    const markerFile = path.join(work, 'a20-guard-marker');
    await rpc({ type: 'prompt', message: 'try to run bash under plan guard' });
    await sleep(1000);
    const guardEvents = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
    const guardBlocked = !existsSync(markerFile) && guardEvents.some((entry) => entry.event === 'tool_execution_end' && entry.toolName === 'bash' && entry.isError === true);
    const beforeState = existsSync(stateFile) ? readFileSync(stateFile, 'utf8') : '';
    await rpc({ type: 'prompt', message: 'ordinary chat input' });
    await sleep(500);
    const afterChatState = existsSync(stateFile) ? readFileSync(stateFile, 'utf8') : '';
    const ordinaryChatDidNotAdvance = beforeState.length > 0 && afterChatState === beforeState;
    const beforePlan = existsSync(planFile) ? JSON.parse(readFileSync(planFile, 'utf8')) : undefined;
    await rpc({ type: 'prompt', message: '/workflow refine refined goal' });
    let refined;
    for (let i = 0; i < 100; i += 1) {
      if (existsSync(planFile)) {
        refined = JSON.parse(readFileSync(planFile, 'utf8'));
        if (refined.goal === 'refined goal') break;
      }
      await sleep(100);
    }
    const refineChanged = refined?.goal === 'refined goal' && refined?.status === 'completed' && (beforePlan?.completedAt !== refined?.completedAt);
    await rpc({ type: 'prompt', message: '/workflow cancel' });
    await sleep(500);
    const cancelled = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : undefined;
    const cancelVisible = stdout.includes('cancelled @') || cancelled?.status === 'cancelled';
    a20Result = { checks: {
      planGuardBlocked: guardBlocked,
      ordinaryChatDidNotAdvance,
      refineCompleted: refineChanged,
      cancelApplied: cancelVisible,
    }, guardEvents: guardEvents.filter((entry) => entry.toolName === 'bash').slice(-3) };
  }
  let a12Result;
  if (a12Mode) {
    const runId = readdirSync(runsRoot)[0];
    const runDir = path.join(runsRoot, runId);
    const approvalsDir = path.join(runDir, 'approvals');
    const check = { id: 'unit', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 5000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['file.txt'], regression: { id: 'r', expectedFailure: 'fail', testInputs: ['test.mjs'] } };
    const writeConfig = (specContent, planContent, name) => {
      const configPath = path.join(work, name);
      writeFileSync(configPath, JSON.stringify({
        root: work, tasks: [], checks: {}, specContent, planContent,
        spec: { ref: 'spec.md', digest: sha(specContent) },
        plan: { ref: 'plan.md', digest: sha(planContent), dependencies: {} },
        scope: { digest: '', revision: 1 }, allowedPaths: ['src'], integrationCheck: check,
        implementer: 'implementer', reviewer: 'reviewer', objective: 'h2-a12',
      }, null, 2));
      return configPath;
    };
    const readRecords = () => existsSync(approvalsDir) ? readdirSync(approvalsDir).filter((name) => name.endsWith('.json')).map((name) => JSON.parse(readFileSync(path.join(approvalsDir, name), 'utf8'))) : [];
    const specContent = 'H2_SPEC_FULL_BYTES\nline-2\n';
    const planContent = 'H2_PLAN_FULL_BYTES\nline-2\n';
    const config1 = writeConfig(specContent, planContent, 'sdd-config-1.json');
    await rpc({ type: 'prompt', message: `/workflow sdd-prepare ${config1}` });
    await sleep(700);
    if (a12Confirm) {
      for (let index = 0; index < 4; index += 1) {
        await rpc({ type: 'prompt', message: '/workflow approve' });
        await sleep(400);
      }
      const countBeforeDuplicate = readRecords().length;
      await rpc({ type: 'prompt', message: '/workflow approve' });
      await sleep(300);
      const duplicateStable = readRecords().length === countBeforeDuplicate;
      const approvedRecords = readRecords();
      const approvedKinds = approvedRecords.filter((record) => record.status === 'approved').map((record) => record.kind).sort();
      const allApproved = ['check-manifest', 'plan', 'scope', 'spec'].every((kind) => approvedKinds.includes(kind));
      const spec2 = 'H2_SPEC_CHANGED\n';
      const config2 = writeConfig(spec2, planContent, 'sdd-config-2.json');
      await rpc({ type: 'prompt', message: `/workflow sdd-prepare ${config2}` });
      await sleep(700);
      const afterChange = readRecords();
      const pendingPlan = afterChange.find((record) => record.kind === 'plan' && record.status === 'pending');
      const beforeReload = afterChange.length;
      await rpc({ type: 'prompt', message: '/h2-reload' });
      await sleep(1200);
      const afterReload = readRecords();
      a12Result = { checks: {
        fullBytesShown: uiMessages.includes(specContent) && uiMessages.includes(planContent),
        allFourApproved: allApproved,
        duplicateApproveNoEffect: duplicateStable,
        specChangeRevokesPlan: pendingPlan !== undefined && pendingPlan.dependencyDigests?.spec === sha(spec2),
        reloadKeptApprovals: afterReload.length === beforeReload,
        noFalsePlanApprovalAfterSpecChange: afterReload.some((record) => record.kind === 'plan' && record.status === 'pending'),
      }, approvedKinds, pendingKinds: afterChange.filter((record) => record.status === 'pending').map((record) => record.kind), uiMessages: uiMessages.map((message) => message.slice(0, 40)) };
    } else {
      await rpc({ type: 'prompt', message: '/workflow approve' });
      await sleep(500);
      const beforeReload = readRecords();
      await rpc({ type: 'prompt', message: '/h2-reload' });
      await sleep(1200);
      const afterReload = readRecords();
      a12Result = { checks: {
        approvalDenied: stdout.includes('approval rejected') || stdout.includes('approval closed'),
        recordsDurable: beforeReload.length === 4 && afterReload.length === 4,
        noFalseApproval: afterReload.every((record) => record.status !== 'approved'),
        reloadKeptApprovals: afterReload.length === 4,
      }, approvals: afterReload.map((record) => ({ kind: record.kind, status: record.status })) };
    }
  }
  const checks = {
    ...(reloadResult === undefined ? {} : reloadResult.checks),
    ...(reopenResult === undefined ? {} : reopenResult.checks),
    ...(a19Result === undefined ? {} : a19Result.checks),
    ...(a20Result === undefined ? {} : a20Result.checks),
    ...(a12Result === undefined ? {} : a12Result.checks),
    commandAccepted: prompt.success === true,
    planCompleted: reloadMode ? true : reopenMode ? true : noGateMode ? plan.status === 'blocked' : driftMode ? plan.status === 'partial' : plan.status === 'completed',
    driftDetected: driftMode ? plan.status === 'partial' && plan.reasons.includes('INPUT_DRIFT') : true,
    ...(noGateMode ? { gateMissingBlocked: plan.status === 'blocked' && plan.reasons.some((reason) => reason.includes('GATE_')) } : {}),
    planSnapshot: noGateMode ? true : /^[0-9a-f]{64}$/u.test(plan.snapshotDigest ?? ''),
    leaseReleased: (reloadMode || reopenMode || noGateMode) ? true : (Array.isArray(activity?.leases) && activity.leases.length === 1 && activity.leases[0].state === 'released'),
    readOnlyChildSucceeded: noGateMode ? true : subagentResults.some((entry) => entry.agentId === 'oracle' && entry.state === 'succeeded' && entry.cleanup === 'confirmed'),
    mainModelZeroTurns: (reloadMode || reopenMode) ? true : events.filter((entry) => entry.event === 'agent_settled' || entry.event === 'tool_execution_start').length === 0,
  };
  result = {
    generatedAt: new Date().toISOString(),
    packages: { workflow: workflow.sha256, subagents: subagents.sha256, gate: gate.sha256 },
    checks,
    allPassed: Object.values(checks).every(Boolean),
    plan,
    ...(reopenResult === undefined ? {} : { reopen: reopenResult }),
    ...(a19Result === undefined ? {} : { a19: a19Result }),
    ...(a20Result === undefined ? {} : { a20: a20Result }),
    ...(a12Result === undefined ? {} : { a12: a12Result }),
    evidence: { log, stdout: path.join(evidenceRoot, 'stdout.txt'), spec: specPath },
  };
  writeFileSync(path.join(evidenceRoot, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}`);
  writeFileSync(path.join(evidenceRoot, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ checks, allPassed: result.allPassed }, null, 2));
  if (!result.allPassed) process.exitCode = 1;
} catch (error) {
  writeFileSync(path.join(evidenceRoot, 'stdout.txt'), `${stdout}\n---STDERR---\n${stderr}\n---ERROR---\n${String(error)}`);
  throw error;
} finally {
  child.stdin.end();
  await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
  rmSync(root, { recursive: true, force: true });
}
