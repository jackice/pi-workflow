import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..', '..', '..');
const evidenceDir = path.join(repo, 'docs', 'acceptance', '2026-12-28-h7-v312', 'probes', 'full-variants');
const bundle = path.join(repo, 'bundle', 'index.js');
const subagents = path.resolve(repo, '..', 'pi-subagents');
const subagentsBundle = path.join(subagents, 'bundle', 'index.js');
const gate = path.resolve(repo, '..', 'pi-approval-gate');
const gateExtension = path.join(gate, 'index.ts');
const driver = path.join(repo, 'probes', 'v311-packed-variants-driver.mjs');
const providerModule = path.join(repo, 'tests', 'fixtures', 'r4-variants-child-provider.mjs');
const piBin = process.env.PI_BIN ?? 'pi';
const piAi = process.env.PI_AI_MODULE ?? path.join(process.env.HOME ?? '', '.bun', 'install', 'global', 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'index.js');
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const gitHead = (dir) => { try { return execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; } };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

rmSync(evidenceDir, { recursive: true, force: true });
mkdirSync(evidenceDir, { recursive: true });

const cases = [];
for (const workflow of ['feature', 'bug-fix', 'refactoring', 'performance', 'review', 'investigation']) {
  for (const risk of ['simple', 'standard', 'complex']) {
    cases.push({ name: `${workflow}-${risk}`, workflow, risk, target: 'response' });
  }
}
for (const risk of ['simple', 'standard', 'complex']) {
  for (const target of ['response', 'project-file']) {
    cases.push({ name: `writing-${risk}-${target}`, workflow: 'writing', risk, target });
  }
}

function scriptCheck(id, phase, expectedCase, expectedFailure) {
  return {
    id, argv: ['node', `test/${id}.mjs`], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0],
    ...(phase === 'red-green' ? { redExpectedExitCodes: [1], regression: { id, expectedFailure, testInputs: [`test/${id}.mjs`] } } : {}),
    purpose: 'local-test', phase, dispatchInputs: [`test/${id}.mjs`], report: { format: 'tap', path: `.test-output/${id}.tap`, expectedCase },
  };
}

function minReviews(testCase) {
  if (testCase.workflow === 'review') return testCase.risk === 'complex' ? 2 : 1;
  if (testCase.workflow === 'investigation') return 0;
  if (testCase.workflow === 'writing') {
    if (testCase.risk === 'simple') return testCase.target === 'project-file' ? 1 : 0;
    if (testCase.risk === 'standard') return testCase.target === 'project-file' ? 2 : 1;
    return testCase.target === 'project-file' ? 4 : 1;
  }
  return testCase.risk === 'complex' ? 4 : 2;
}

function needsApprovals(testCase) {
  if (['feature', 'bug-fix', 'refactoring', 'performance'].includes(testCase.workflow)) return testCase.risk === 'complex';
  return testCase.workflow === 'writing' && (testCase.risk === 'standard' || testCase.risk === 'complex');
}

function hasChecks(testCase) {
  if (testCase.workflow === 'review' || testCase.workflow === 'investigation') return false;
  return testCase.workflow !== 'writing';
}

function readStates(agentDir) {
  const dir = path.join(agentDir, 'workflows', 'v3', 'runs');
  if (!existsSync(dir)) return [];
  const states = [];
  for (const id of readdirSync(dir)) {
    try { states.push(JSON.parse(readFileSync(path.join(dir, id, 'state.json'), 'utf8')).state); } catch { /* partial */ }
  }
  return states.filter((state) => state !== null && state !== undefined);
}

async function runCase(testCase) {
  const root = path.join(tmpdir(), `v311-${testCase.name}-${process.pid}-${Date.now()}`);
  const agentDir = path.join(root, 'agent');
  const project = path.join(root, 'project');
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  mkdirSync(path.join(agentDir, 'agents'), { recursive: true });
  mkdirSync(path.join(project, 'test'), { recursive: true });
  const git = (...args) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'v311@example.test'); git('config', 'user.name', 'V311');
  writeFileSync(path.join(project, 'README.md'), 'v311 variants fixture\n');
  writeFileSync(path.join(project, 'test', 'benchmark.mjs'), "import { mkdirSync, writeFileSync } from 'node:fs';\nmkdirSync('.test-output', { recursive: true });\nwriteFileSync('.test-output/benchmark.json', JSON.stringify({ tests: [{ name: 'benchmark', status: 'passed' }], metrics: { ms: 1 } }));\n");
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  const baseHead = git('rev-parse', 'HEAD').trim();
  const canonicalProject = realpathSync(project);
  writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true, mode: 'yolo' } }, null, 2));
  writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: canonicalProject, allowedPaths: ['README.md', 'test/**'], maxRisk: 'complex' }] }, null, 2));
  writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify({
    task1: scriptCheck('task1', 'red-green', 'task1 adds', 'task1 adds broken'),
    task2: scriptCheck('task2', 'red-green', 'task2 adds', 'task2 adds broken'),
    integration: {
      id: 'integration', argv: ['node', 'test/task1.mjs'], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0],
      purpose: 'local-test', phase: 'integration', dispatchInputs: ['test/task1.mjs'],
      report: { format: 'tap', path: '.test-output/task1.tap', expectedCase: 'task1 adds' },
    },
    benchmark: {
      id: 'benchmark', argv: ['node', 'test/benchmark.mjs'], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0],
      purpose: 'benchmark', phase: 'integration', dispatchInputs: ['test/benchmark.mjs'],
      benchmark: { metric: 'ms', unit: 'ms', direction: 'lower', threshold: 100 },
      report: { format: 'json', path: '.test-output/benchmark.json' },
    },
  }, null, 2));
  const readonlyAgents = ['architect', 'planner', 'design-reviewer', 'reviewer', 'writer', 'editorial-reviewer', 'investigator', 'evidence-verifier'];
  for (const id of readonlyAgents) writeFileSync(path.join(agentDir, 'agents', `${id}.md`), `---\nname: ${id}\ndescription: ${id} role\ntools: read, grep, find, ls\n---\n${id} role.\n`);
  writeFileSync(path.join(agentDir, 'agents', 'implementer.md'), '---\nname: implementer\ndescription: implementer\ntools: read, grep, find, ls, edit, write\n---\nImplementer role.\n');

  const log = path.join(evidenceDir, `${testCase.name}-events.jsonl`);
  const driverResultFile = path.join(evidenceDir, `${testCase.name}-driver.json`);
  const child = spawn(piBin, [
    '--agent-dir', agentDir, '--session-dir', path.join(root, 'sessions'), '--mode', 'rpc',
    '--offline', '--no-extensions', '-e', driver, '-e', gateExtension, '-e', subagentsBundle, '-e', bundle,
    '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
    '--model', 'v311-faux/v311-1',
  ], {
    cwd: project,
    env: {
      ...process.env,
      V311_LOG: log, V311_RESULT: driverResultFile, V311_WORKFLOW: testCase.workflow, V311_RISK: testCase.risk, V311_TARGET: testCase.target,
      V311_PI_AI: piAi, R4_PI_AI: piAi, R4V_WORKFLOW: testCase.workflow,
      PI_CODING_AGENT_DIR: agentDir, PI_APPROVAL_ACTIVITY: '1',
      PI_SUBAGENTS_TEST_HOOKS: '1', PI_SUBAGENTS_TEST_PROVIDER_MODULE: providerModule,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = ''; let stderr = ''; let buffer = ''; const lines = [];
  child.stdout.on('data', (chunk) => { stdout += chunk; buffer += chunk; let i; while ((i = buffer.indexOf('\n')) >= 0) { lines.push(buffer.slice(0, i)); buffer = buffer.slice(i + 1); } });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const waitFor = async (predicate, timeout = 60000) => { const deadline = Date.now() + timeout; while (Date.now() < deadline) { if (predicate()) return true; await sleep(100); } return false; };
  const findState = (predicate) => readStates(agentDir).find(predicate);
  const send = (id, message) => child.stdin.write(`${JSON.stringify({ id, type: 'prompt', message })}\n`);
  try {
    await sleep(800);
    send('use', `/workflow use ${testCase.workflow}`); await sleep(250);
    send('risk', `/workflow risk ${testCase.risk}`); await sleep(250);
    if (testCase.workflow === 'writing' && testCase.target === 'project-file') { send('target', '/workflow target project-file'); await sleep(250); }
    send('goal', testCase.workflow === 'writing' && testCase.target === 'project-file' ? 'write README.md' : `run ${testCase.name}`);
    if (needsApprovals(testCase)) {
      await waitFor(() => lines.some((line) => line.includes('WAITING_SPEC_APPROVAL')) || findState((state) => state.cursor?.step === 'await-approval') !== undefined, 45000);
      await sleep(600);
      const approvalStages = ['outline-approval', 'spec-approve', 'plan-approve'];
      for (const approvalStage of approvalStages) {
        const stateAtStage = findState((state) => state.cursor?.stageId === approvalStage && state.cursor?.step === 'await-approval');
        if (stateAtStage === undefined) {
          const stages = findState((state) => Array.isArray(state.stages))?.stages ?? [];
          if (!stages.some((stage) => stage.id === approvalStage)) continue;
          const reached = await waitFor(() => findState((state) => state.cursor?.stageId === approvalStage && state.cursor?.step === 'await-approval') !== undefined, 30000);
          if (!reached) continue;
        }
        for (let attempt = 0; attempt < 4; attempt += 1) {
          const current = findState((state) => state.cursor?.stageId === approvalStage && state.cursor?.step === 'await-approval');
          if (current === undefined) break;
          const challenge = current?.approvalChallenge?.challengeId;
          send(`approve-${approvalStage}-${attempt}`, `/workflow approve ${approvalStage}${typeof challenge === 'string' && challenge.length > 0 ? ` ${challenge}` : ''}`);
          await sleep(900);
          const after = findState((state) => state.cursor?.stageId === approvalStage && state.cursor?.step === 'await-approval');
          if (after === undefined) break;
        }
      }
      if (testCase.workflow === 'writing') {
        let lastKey = '';
        for (let round = 0; round < 20; round += 1) {
          const state = findState((entry) => entry.status === 'completed' || entry.status === 'blocked') ?? findState(() => true);
          if (state?.status === 'completed' || state?.status === 'blocked') break;
          const key = `${state?.status ?? ''}:${state?.cursor?.stageId ?? ''}:${state?.cursor?.step ?? ''}`;
          if (state?.cursor?.step === 'await-approval') {
            const challenge = state?.approvalChallenge?.challengeId;
            send(`approve-follow-${round}`, `/workflow approve ${state.cursor.stageId}${typeof challenge === 'string' && challenge.length > 0 ? ` ${challenge}` : ''}`);
            lastKey = '';
          } else if ((state?.cursor?.stageId === 'draft' || state?.cursor?.stageId === 'polish') && state?.cursor?.step === 'enter' && key !== lastKey) {
            send(`continue-after-approval-${round}`, 'Continue the workflow.');
            lastKey = key;
          }
          await sleep(1200);
        }
      }
    }
    await waitFor(() => findState((state) => state.status === 'completed' || state.status === 'blocked') !== undefined, 75000);
    await sleep(400);
    const states = readStates(agentDir);
    const finalRun = states.find((state) => state.status === 'completed') ?? states.find((state) => state.status === 'blocked') ?? states[0];
    const driverState = existsSync(driverResultFile) ? JSON.parse(readFileSync(driverResultFile, 'utf8')) : { calls: [], providerContexts: [] };
    const originStatus = git('status', '--porcelain');
    const activityFile = path.join(agentDir, 'approval-gate', 'activity', 'activity.json');
    const gateActivity = existsSync(activityFile) ? JSON.parse(readFileSync(activityFile, 'utf8')) : undefined;
    const leases = Array.isArray(gateActivity?.leases) ? gateActivity.leases : [];
    const wsRoot = typeof finalRun?.root === 'string' && existsSync(finalRun.root) ? finalRun.root : project;
    const readme = existsSync(path.join(wsRoot, 'README.md')) ? readFileSync(path.join(wsRoot, 'README.md'), 'utf8') : '';
    const expectMainSubmit = !(testCase.workflow === 'investigation' && testCase.risk === 'standard');
    const checkRequired = hasChecks(testCase);
    const expectInlineChange = finalRun?.strategy === 'inline' && !(testCase.workflow === 'writing' && testCase.target === 'response');
    const checks = {
      runCompleted: finalRun?.status === 'completed',
      workflowToolCalled: !expectMainSubmit || driverState.calls.some((call) => call.toolName === 'workflow'),
      reviewsRecorded: (finalRun?.reviews?.length ?? 0) >= minReviews(testCase),
      artifactsRecorded: (finalRun?.artifacts ?? []).length > 0,
      originStateOk: finalRun?.strategy === 'inline' ? (expectInlineChange ? originStatus.length > 0 : originStatus === '') : originStatus === '',
      ...(checkRequired ? { gateLeaseUsed: leases.length >= 1, gateLeaseReleased: leases.length >= 1 && leases.every((lease) => lease.state === 'released') } : {}),
      ...(testCase.workflow === 'writing' && testCase.target === 'project-file' ? { artifactWritten: readme.includes('written document') } : {}),
      ...(finalRun?.strategy !== 'inline' ? { approvalInputsUnchanged: git('rev-parse', 'HEAD').trim() === baseHead } : {}),
    };
    const result = {
      version: 1, case: testCase.name, workflow: testCase.workflow, risk: testCase.risk, target: testCase.target, generatedAt: new Date().toISOString(),
      environment: {
        workflowBundleSha256: sha256(bundle), subagentsCommit: gitHead(subagents), subagentsBundleSha256: sha256(subagentsBundle),
        gateExtensionSha256: sha256(gateExtension), gateCommit: gitHead(gate), piWorkflowCommit: gitHead(repo), piBin,
      },
      checks,
      finalRun: finalRun === undefined ? null : {
        id: finalRun.id, status: finalRun.status, strategy: finalRun.strategy, risk: finalRun.risk, target: finalRun.target,
        root: finalRun.root, workspaceRef: finalRun.workspaceRef, approvals: finalRun.approvals?.length ?? 0, reviews: finalRun.reviews?.length ?? 0,
        checkCount: finalRun.checkRecords?.length ?? 0, artifacts: (finalRun.artifacts ?? []).map((artifact) => artifact.type), terminalChangedPaths: finalRun.terminal?.changedPaths ?? [],
      },
      originStatus, gateLeases: leases.length, gateLeaseStates: leases.map((lease) => lease.state),
      driver: { calls: driverState.calls.map((call) => call.toolName), providerContexts: driverState.providerContexts.length },
    };
    result.allPassed = Object.values(checks).every(Boolean);
    writeFileSync(path.join(evidenceDir, `${testCase.name}-result.json`), `${JSON.stringify(result, null, 2)}\n`);
    writeFileSync(path.join(evidenceDir, `${testCase.name}-stdout.txt`), `${stdout}\n---STDERR---\n${stderr}`);
    return result;
  } catch (error) {
    writeFileSync(path.join(evidenceDir, `${testCase.name}-error.txt`), `${String(error)}\n---STDOUT---\n${stdout}\n---STDERR---\n${stderr}\n`);
    return { case: testCase.name, allPassed: false, error: String(error), stderr };
  } finally {
    try { child.stdin.end(); } catch { /* ignore */ }
    await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 1500); child.on('close', () => { clearTimeout(timer); resolve(); }); });
    if (process.env.KEEP_V311 !== '1') rmSync(root, { recursive: true, force: true });
  }
}

const selectedCases = process.env.V311_CASE === undefined ? cases : cases.filter((testCase) => testCase.name === process.env.V311_CASE);
const results = [];
for (const testCase of selectedCases) {
  const result = await runCase(testCase);
  results.push(result);
  console.log(`${testCase.name}: ${result.allPassed ? 'PASS' : 'FAIL'}${result.error !== undefined ? ` ${result.error}` : ''}${result.allPassed ? '' : ` checks=${JSON.stringify(result.checks)}`}`);
}
const suite = {
  version: 1, generatedAt: new Date().toISOString(),
  environment: {
    workflowBundleSha256: sha256(bundle), subagentsCommit: gitHead(subagents), subagentsBundleSha256: sha256(subagentsBundle),
    gateExtensionSha256: sha256(gateExtension), gateCommit: gitHead(gate), piWorkflowCommit: gitHead(repo), piBin,
  },
  cases: results,
  allPassed: results.every((result) => result.allPassed === true),
};
writeFileSync(path.join(evidenceDir, 'result.json'), `${JSON.stringify(suite, null, 2)}\n`);
if (!suite.allPassed) process.exitCode = 1;
