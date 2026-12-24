import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const evidenceDir = path.join(repo, 'docs/acceptance/2026-12-24-r4/probes/packed-variants');
const bundle = path.join(repo, 'bundle/index.js');
const subagentsBundle = path.resolve(repo, '..', 'pi-subagents', 'bundle', 'index.js');
const driver = path.join(repo, 'probes/r4-packed-variants-driver.mjs');
const providerModule = path.join(repo, 'tests/fixtures/r4-variants-child-provider.mjs');
const piBin = process.env.PI_BIN ?? 'pi';
const piAi = process.env.PI_AI_MODULE ?? path.join(process.env.HOME ?? '', '.bun', 'install', 'global', 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'index.js');
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const gitHead = (dir) => { try { return execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; } };
rmSync(evidenceDir, { recursive: true, force: true }); mkdirSync(evidenceDir, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cases = [
  { name: 'feature-standard', workflow: 'feature', kind: 'standard', target: 'response', risk: 'standard' },
  { name: 'feature-complex', workflow: 'feature', kind: 'complex', target: 'response', risk: 'complex' },
  { name: 'bug-fix-standard', workflow: 'bug-fix', kind: 'standard', target: 'response', risk: 'standard' },
  { name: 'bug-fix-complex', workflow: 'bug-fix', kind: 'complex', target: 'response', risk: 'complex' },
  { name: 'refactoring-standard', workflow: 'refactoring', kind: 'standard', target: 'response', risk: 'standard' },
  { name: 'refactoring-complex', workflow: 'refactoring', kind: 'complex', target: 'response', risk: 'complex' },
  { name: 'performance-standard', workflow: 'performance', kind: 'standard', target: 'response', risk: 'standard' },
  { name: 'performance-complex', workflow: 'performance', kind: 'complex', target: 'response', risk: 'complex' },
  { name: 'writing-standard-response', workflow: 'writing', kind: 'writing-standard-response', target: 'response', risk: 'standard' },
  { name: 'writing-complex-response', workflow: 'writing', kind: 'writing-complex-response', target: 'response', risk: 'complex' },
  { name: 'writing-standard-project-file', workflow: 'writing', kind: 'writing-standard-project', target: 'project-file', risk: 'standard' },
  { name: 'writing-complex-project-file', workflow: 'writing', kind: 'writing-complex-project', target: 'project-file', risk: 'complex' },
  { name: 'review-standard', workflow: 'review', kind: 'review-standard', target: 'response', risk: 'standard' },
  { name: 'review-complex', workflow: 'review', kind: 'review-complex', target: 'response', risk: 'complex' },
  { name: 'investigation-standard', workflow: 'investigation', kind: 'investigation-standard', target: 'response', risk: 'standard' },
  { name: 'investigation-complex', workflow: 'investigation', kind: 'investigation-complex', target: 'response', risk: 'complex' },
];
async function runCase(testCase) {
  const root = path.join(tmpdir(), `r4v-${testCase.name}-${process.pid}-${Date.now()}`);
  const agentDir = path.join(root, 'agent');
  const project = path.join(root, 'project');
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  mkdirSync(path.join(agentDir, 'agents'), { recursive: true });
  mkdirSync(path.join(project, 'test'), { recursive: true });
  const git = (...args) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'r4v@example.test'); git('config', 'user.name', 'R4V');
  writeFileSync(path.join(project, 'README.md'), 'r4 variants fixture\n');
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  const baseHead = git('rev-parse', 'HEAD').trim();
  const canonicalProject = realpathSync(project);
  writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({}, null, 2));
  writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: canonicalProject, allowedPaths: ['README.md', 'calc.js', 'test/**'], maxRisk: 'complex' }] }, null, 2));
  const scriptCheck = (id, phase, expectedCase, expectedFailure) => ({ id, argv: ['node', `test/${id}.mjs`], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0], ...(phase === 'red-green' ? { redExpectedExitCodes: [1], regression: { id, expectedFailure, testInputs: [`test/${id}.mjs`] } } : {}), purpose: 'local-test', phase, dispatchInputs: [`test/${id}.mjs`], report: { format: 'tap', path: `.test-output/${id}.tap`, expectedCase } });
  writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify({ task1: scriptCheck('task1', 'red-green', 'task1 adds', 'task1 adds broken'), task2: scriptCheck('task2', 'red-green', 'task2 adds', 'task2 adds broken'), integration: scriptCheck('integration', 'integration', 'integration adds') }, null, 2));
  const readonlyAgents = ['architect', 'planner', 'design-reviewer', 'reviewer', 'writer', 'editorial-reviewer', 'investigator', 'evidence-verifier'];
  for (const id of readonlyAgents) writeFileSync(path.join(agentDir, 'agents', `${id}.md`), `---\nname: ${id}\ndescription: ${id} role\ntools: read, grep, find, ls\n---\n${id} role.\n`);
  writeFileSync(path.join(agentDir, 'agents', 'implementer.md'), '---\nname: implementer\ndescription: implementer\ntools: read, grep, find, ls, edit, write\n---\nImplementer role.\n');
  const log = path.join(evidenceDir, `${testCase.name}-events.jsonl`);
  const driverResultFile = path.join(evidenceDir, `${testCase.name}-driver.json`);
  const child = spawn(piBin, ['--agent-dir', agentDir, '--session-dir', path.join(root, 'sessions'), '--mode', 'rpc', '--offline', '--no-extensions', '-e', driver, '-e', subagentsBundle, '-e', bundle, '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'r4v-faux/r4v-1'], { cwd: project, env: { ...process.env, R4V_LOG: log, R4V_RESULT: driverResultFile, R4V_KIND: testCase.kind, R4V_WORKFLOW: testCase.workflow, R4_PI_AI: piAi, PI_CODING_AGENT_DIR: agentDir, PI_SUBAGENTS_TEST_HOOKS: '1', PI_SUBAGENTS_TEST_PROVIDER_MODULE: providerModule }, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = ''; let stderr = ''; let buffer = ''; const lines = [];
  child.stdout.on('data', (chunk) => { stdout += chunk; buffer += chunk; let i; while ((i = buffer.indexOf('\n')) >= 0) { lines.push(buffer.slice(0, i)); buffer = buffer.slice(i + 1); } });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const waitFor = async (predicate, timeout = 60000) => { const deadline = Date.now() + timeout; while (Date.now() < deadline) { if (predicate()) return true; await sleep(100); } return false; };
  try {
    await sleep(900);
    child.stdin.write(`${JSON.stringify({ id: 'use', type: 'prompt', message: `/workflow use ${testCase.workflow}` })}\n`); await sleep(300);
    child.stdin.write(`${JSON.stringify({ id: 'risk', type: 'prompt', message: `/workflow risk ${testCase.risk}` })}\n`); await sleep(250);
    if (testCase.target === 'project-file') { child.stdin.write(`${JSON.stringify({ id: 'target', type: 'prompt', message: '/workflow target project-file' })}\n`); await sleep(250); }
    child.stdin.write(`${JSON.stringify({ id: 'goal', type: 'prompt', message: `run ${testCase.name}` })}\n`);
    const needsApprovals = testCase.kind === 'complex' || testCase.kind === 'writing-complex-project';
    if (needsApprovals) {
      await waitFor(() => lines.some((line) => line.includes('WAITING_SPEC_APPROVAL')), 60000);
      await sleep(400);
      child.stdin.write(`${JSON.stringify({ id: 'approve-spec', type: 'prompt', message: '/workflow approve spec-approve' })}\n`);
      await sleep(1800);
      child.stdin.write(`${JSON.stringify({ id: 'approve-plan', type: 'prompt', message: '/workflow approve plan-approve' })}\n`);
    }
    await waitFor(() => { if (lines.some((line) => line.includes('R4V_DONE'))) return true; const dir = path.join(agentDir, 'workflows', 'v3', 'runs'); if (!existsSync(dir)) return false; return readdirSync(dir).some((id) => { try { const state = JSON.parse(readFileSync(path.join(dir, id, 'state.json'), 'utf8')).state; return state?.status === 'completed' || state?.status === 'blocked'; } catch { return false; } }); }, 60000);
    await sleep(500);
    const notifications = [];
    for (const line of lines) { try { const r = JSON.parse(line); if (r?.type === 'extension_ui_request' && r?.method === 'notify') notifications.push(r.message); } catch { /* ignore */ } }
    const driverState = existsSync(driverResultFile) ? JSON.parse(readFileSync(driverResultFile, 'utf8')) : { calls: [], providerContexts: [] };
    const stateDir = path.join(agentDir, 'workflows', 'v3', 'runs');
    const runDirs = existsSync(stateDir) ? readdirSync(stateDir) : [];
    const states = runDirs.map((id) => JSON.parse(readFileSync(path.join(stateDir, id, 'state.json'), 'utf8')).state).filter(Boolean);
    const finalRun = states.find((state) => state.status === 'completed') ?? states[0];
    const originStatus = git('status', '--porcelain');
    const checks = {
      runCompleted: finalRun?.status === 'completed',
      workflowToolCalled: driverState.calls.some((call) => call.toolName === 'workflow'),
      reviewsRecorded: (finalRun?.reviews?.length ?? 0) >= (testCase.kind === 'complex' || testCase.kind === 'review-complex' || testCase.kind === 'writing-complex-response' ? 1 : 0),
      artifactsRecorded: (finalRun?.artifacts ?? []).length > 0,
      originClean: originStatus === '',
    };
    if (testCase.workflow === 'writing' && testCase.target === 'project-file') {
      const wsRoot = typeof finalRun?.worktree?.path === 'string' ? finalRun.worktree.path : project;
      const readme = existsSync(path.join(wsRoot, 'README.md')) ? readFileSync(path.join(wsRoot, 'README.md'), 'utf8') : '';
      checks.artifactWritten = readme.includes('written project document');
    }
    const result = { version: 1, case: testCase.name, workflow: testCase.workflow, kind: testCase.kind, risk: testCase.risk, target: testCase.target, generatedAt: new Date().toISOString(), environment: { workflowBundleSha256: sha256(bundle), subagentsCommit: gitHead(path.resolve(repo, '..', 'pi-subagents')), subagentsBundleSha256: sha256(subagentsBundle), piWorkflowCommit: gitHead(repo), piBin }, checks, notifications, finalRun: finalRun ? { id: finalRun.id, status: finalRun.status, strategy: finalRun.strategy, risk: finalRun.risk, target: finalRun.target, worktree: finalRun.worktree !== undefined, approvals: finalRun.approvals?.length ?? 0, reviews: finalRun.reviews?.length ?? 0, checkCount: finalRun.checkRecords?.length ?? 0, artifacts: (finalRun.artifacts ?? []).map((artifact) => artifact.type) } : null, stdoutTail: stdout.slice(-800), stderr };
    result.allPassed = Object.values(checks).every(Boolean);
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
const suite = { version: 1, generatedAt: new Date().toISOString(), environment: { workflowBundleSha256: sha256(bundle), subagentsCommit: gitHead(path.resolve(repo, '..', 'pi-subagents')), subagentsBundleSha256: sha256(subagentsBundle), piWorkflowCommit: gitHead(repo) }, cases: results, allPassed: results.every((entry) => entry.allPassed) };
writeFileSync(path.join(evidenceDir, 'result.json'), JSON.stringify(suite, null, 2) + '\n');
if (!suite.allPassed) process.exitCode = 1;
