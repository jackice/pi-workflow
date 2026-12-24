import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const evidenceDir = path.join(repo, 'docs/acceptance/2026-12-24-r4/probes/packed-matrix');
const bundle = path.join(repo, 'bundle/index.js');
const subagentsBundle = path.resolve(repo, '..', 'pi-subagents', 'bundle', 'index.js');
const driver = path.join(repo, 'probes/r4-packed-matrix-driver.mjs');
const providerModule = path.join(repo, 'tests/fixtures/r3-review-provider.mjs');
const piBin = process.env.PI_BIN ?? 'pi';
const piAi = process.env.PI_AI_MODULE ?? path.join(process.env.HOME ?? '', '.bun', 'install', 'global', 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'index.js');
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const subagentsCommit = (() => { try { return execFileSync('git', ['-C', path.resolve(repo, '..', 'pi-subagents'), 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; } })();
rmSync(evidenceDir, { recursive: true, force: true });
mkdirSync(evidenceDir, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cases = [
  { name: 'feature-simple', workflow: 'feature', kind: 'code', checks: ['workflowToolCalled', 'nativeWriteCalled', 'runCompleted', 'reviewsRecorded'] },
  { name: 'bug-fix-simple', workflow: 'bug-fix', kind: 'code', checks: ['workflowToolCalled', 'nativeWriteCalled', 'runCompleted', 'reviewsRecorded'] },
  { name: 'refactoring-simple', workflow: 'refactoring', kind: 'code', checks: ['workflowToolCalled', 'nativeWriteCalled', 'runCompleted', 'reviewsRecorded'] },
  { name: 'performance-simple', workflow: 'performance', kind: 'code', checks: ['workflowToolCalled', 'nativeWriteCalled', 'runCompleted', 'reviewsRecorded'] },
  { name: 'custom-simple', workflow: 'custom-simple', kind: 'code', custom: true, checks: ['workflowToolCalled', 'nativeWriteCalled', 'runCompleted', 'reviewsRecorded'] },
  { name: 'writing-simple-response', workflow: 'writing', kind: 'writing-response', target: 'response', checks: ['workflowToolCalled', 'runCompleted', 'originClean'] },
  { name: 'writing-simple-project-file', workflow: 'writing', kind: 'writing-project', target: 'project-file', projectDelivery: true, checks: ['workflowToolCalled', 'nativeWriteCalled', 'runCompleted', 'artifactWritten'] },
  { name: 'review-simple', workflow: 'review', kind: 'review', checks: ['workflowToolCalled', 'runCompleted', 'reviewsRecorded', 'reportsRecorded', 'originClean'] },
  { name: 'investigation-simple', workflow: 'investigation', kind: 'investigation', checks: ['workflowToolCalled', 'runCompleted', 'reportsRecorded', 'originClean'] },
];
async function runCase(testCase) {
  const root = path.join(tmpdir(), `r4m-${testCase.name}-${process.pid}-${Date.now()}`);
  const agentDir = path.join(root, 'agent');
  const project = path.join(root, 'project');
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  mkdirSync(path.join(project, 'test'), { recursive: true });
  const git = (...args) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'r4m@example.test'); git('config', 'user.name', 'R4M');
  writeFileSync(path.join(project, 'calc.js'), 'export function add(a, b) { return a + b - 1; }\n');
  writeFileSync(path.join(project, 'test', 'calc.mjs'), 'process.exit(1);\n');
  writeFileSync(path.join(project, 'README.md'), 'original readme\n');
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  const baseHead = git('rev-parse', 'HEAD').trim();
  const canonicalProject = realpathSync(project);
  writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({}, null, 2));
  writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: canonicalProject, allowedPaths: ['calc.js', 'README.md', 'test/**'], maxRisk: 'simple' }] }, null, 2));
  writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify({
    unit: { id: 'unit', argv: ['node', 'test/calc.mjs'], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['test/calc.mjs'], report: { format: 'tap', path: '.test-output/unit.tap', expectedCase: 'calc adds' }, regression: { id: 'calc-add', expectedFailure: 'calc broken', testInputs: ['test/calc.mjs'] } },
    integration: { id: 'integration', argv: ['node', 'test/calc.mjs'], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0], purpose: 'local-test', phase: 'integration', dispatchInputs: ['test/calc.mjs'], report: { format: 'tap', path: '.test-output/unit.tap', expectedCase: 'calc adds' } },
  }, null, 2));
  if (testCase.custom) {
    writeFileSync(path.join(agentDir, 'workflows', 'custom-simple.yaml'), `version: 3\nid: custom-simple\nname: Custom Simple\ndescription: custom simple inline\nexecution: managed\naccess: write\ndelivery: code\nrisk: { minimum: simple }\nvariants:\n  simple:\n    strategy: inline\n    requires: [independent-review]\n    stages:\n      - { id: discover, kind: agent, agent: main, task: discover, output: { id: req, type: requirements } }\n      - { id: implement, kind: task-loop, agent: main, reviewer: reviewer, strategy: inline }\n      - { id: verify, kind: verify, scope: integration }\n      - { id: final-review, kind: review, agent: reviewer, target: changeset }\n      - { id: done, kind: complete }\n  standard:\n    strategy: serial-sdd\n    requires: [independent-review]\n    stages:\n      - { id: discover, kind: agent, agent: main, task: discover, output: { id: req, type: requirements } }\n      - { id: planning, kind: agent, agent: planner, task: plan, inputs: [req], output: { id: short-plan, type: plan } }\n      - { id: implement, kind: task-loop, agent: implementer, reviewer: reviewer, strategy: serial-sdd }\n      - { id: verify, kind: verify, scope: integration }\n      - { id: final-review, kind: review, agent: reviewer, target: changeset }\n      - { id: done, kind: complete }\n  complex:\n    strategy: serial-sdd\n    requires: [independent-review]\n    stages:\n      - { id: discover, kind: agent, agent: main, task: discover, output: { id: req, type: requirements } }\n      - { id: spec, kind: agent, agent: architect, task: spec, output: { id: spec, type: spec }, inputs: [req] }\n      - { id: spec-review, kind: review, agent: reviewer, target: spec }\n      - { id: approve-spec, kind: approval, target: spec }\n      - { id: plan, kind: agent, agent: planner, task: plan, output: { id: plan, type: plan }, inputs: [spec] }\n      - { id: plan-review, kind: review, agent: reviewer, target: plan }\n      - { id: approve-plan, kind: approval, target: plan }\n      - { id: implement, kind: task-loop, agent: implementer, reviewer: reviewer, strategy: serial-sdd }\n      - { id: verify, kind: verify, scope: integration }\n      - { id: final-review, kind: review, agent: reviewer, target: changeset }\n      - { id: done, kind: complete }\n`);
  }
  const log = path.join(evidenceDir, `${testCase.name}-events.jsonl`);
  const driverResultFile = path.join(evidenceDir, `${testCase.name}-driver.json`);
  const child = spawn(piBin, [
    '--agent-dir', agentDir, '--session-dir', path.join(root, 'sessions'), '--mode', 'rpc',
    '--offline', '--no-extensions', '-e', driver, '-e', subagentsBundle, '-e', bundle,
    '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files',
    '--model', 'r4-faux/r4-1',
  ], { cwd: project, env: { ...process.env, R4_LOG: log, R4_RESULT: driverResultFile, R4_KIND: testCase.kind, R4_PI_AI: piAi, PI_CODING_AGENT_DIR: agentDir, PI_SUBAGENTS_TEST_HOOKS: '1', PI_SUBAGENTS_TEST_PROVIDER_MODULE: providerModule, R3_PI_AI: piAi, R3_REVIEW_LOG: path.join(evidenceDir, `${testCase.name}-review.jsonl`) }, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = ''; let stderr = ''; let buffer = ''; const lines = [];
  child.stdout.on('data', (chunk) => { stdout += chunk; buffer += chunk; let i; while ((i = buffer.indexOf('\n')) >= 0) { lines.push(buffer.slice(0, i)); buffer = buffer.slice(i + 1); } });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  try {
    await sleep(900);
    child.stdin.write(`${JSON.stringify({ id: 'use', type: 'prompt', message: `/workflow use ${testCase.workflow}` })}\n`);
    await sleep(350);
    if (testCase.target !== undefined) { child.stdin.write(`${JSON.stringify({ id: 'target', type: 'prompt', message: `/workflow target ${testCase.target}` })}\n`); await sleep(300); }
    child.stdin.write(`${JSON.stringify({ id: 'goal', type: 'prompt', message: `run ${testCase.name}` })}\n`);
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) { if (lines.some((line) => line.includes('R4_DONE')) || lines.filter((line) => line.includes('"agent_settled"')).length >= 1) break; await sleep(100); }
    await sleep(400);
    const notifications = [];
    for (const line of lines) { try { const r = JSON.parse(line); if (r?.type === 'extension_ui_request' && r?.method === 'notify') notifications.push(r.message); if (r?.type === 'response' && r?.command === 'prompt') notifications.push(JSON.stringify(r.data)); } catch { /* ignore */ } }
    const driverState = existsSync(driverResultFile) ? JSON.parse(readFileSync(driverResultFile, 'utf8')) : { calls: [], started: [], ended: [], providerContexts: [] };
    const stateFiles = existsSync(path.join(agentDir, 'workflows', 'v3', 'runs')) ? (await import('node:fs')).readdirSync(path.join(agentDir, 'workflows', 'v3', 'runs')) : [];
    const finalRun = stateFiles.map((id) => JSON.parse(readFileSync(path.join(agentDir, 'workflows', 'v3', 'runs', id, 'state.json'), 'utf8')).state).find(Boolean);
    const originStatus = git('status', '--porcelain');
    const checks = {
      workflowToolCalled: driverState.calls.some((call) => call.toolName === 'workflow'),
      nativeWriteCalled: driverState.calls.some((call) => call.toolName === 'write'),
      runCompleted: finalRun?.status === 'completed',
      redEvidence: finalRun?.checkRecords?.some((record) => record.phase === 'red') ?? false,
      greenEvidence: finalRun?.checkRecords?.some((record) => record.phase === 'green') ?? false,
      integrationEvidence: finalRun?.checkRecords?.some((record) => record.phase === 'integration') ?? false,
      reviewsRecorded: (finalRun?.reviews?.length ?? 0) >= 1,
      reportsRecorded: (finalRun?.artifacts ?? []).some((artifact) => artifact.type === 'report' || artifact.type === 'document'),
      originClean: originStatus === '',
      artifactWritten: readFileSync(path.join(project, 'README.md'), 'utf8').includes('written project document'),
    };
    const selected = Object.fromEntries(testCase.checks.map((key) => [key, checks[key] === true]));
    const result = { version: 1, case: testCase.name, workflow: testCase.workflow, kind: testCase.kind, target: testCase.target ?? null, generatedAt: new Date().toISOString(), environment: { workflowBundleSha256: sha256(bundle), subagentsCommit, subagentsBundleSha256: sha256(subagentsBundle), piBin }, checks: selected, allChecks: checks, notifications, stdoutTail: stdout.slice(-800), stderr, finalRun: finalRun ? { id: finalRun.id, status: finalRun.status, strategy: finalRun.strategy, worktree: finalRun.worktree !== undefined, checkCount: finalRun.checkRecords?.length ?? 0, reviews: finalRun.reviews?.length ?? 0, artifacts: (finalRun.artifacts ?? []).map((artifact) => artifact.type) } : null };
    result.allPassed = Object.values(selected).every(Boolean);
    writeFileSync(path.join(evidenceDir, `${testCase.name}-result.json`), JSON.stringify(result, null, 2) + '\n');
    writeFileSync(path.join(evidenceDir, `${testCase.name}-stdout.txt`), `${stdout}\n---STDERR---\n${stderr}`);
    return result;
  } catch (error) {
    return { case: testCase.name, allPassed: false, error: String(error), stderr };
  } finally {
    try { child.stdin.end(); } catch { /* ignore */ }
    await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 1500); child.on('close', () => { clearTimeout(timer); resolve(); }); });
    rmSync(root, { recursive: true, force: true });
  }
}
const results = [];
for (const testCase of cases) {
  const result = await runCase(testCase);
  results.push(result);
  console.log(`${testCase.name}: ${result.allPassed ? 'PASS' : 'FAIL'}${result.error !== undefined ? ` ${result.error}` : ''}`);
}
const suite = { version: 1, generatedAt: new Date().toISOString(), environment: { workflowBundleSha256: sha256(bundle), subagentsCommit, subagentsBundleSha256: sha256(subagentsBundle) }, cases: results, allPassed: results.every((entry) => entry.allPassed) };
writeFileSync(path.join(evidenceDir, 'result.json'), JSON.stringify(suite, null, 2) + '\n');
if (!suite.allPassed) process.exitCode = 1;
