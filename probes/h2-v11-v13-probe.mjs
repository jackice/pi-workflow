// H2-06 packed V11 autoInline + V13 session Plan matrix.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';
const workflowRepo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const candidateBundles = resolveCandidateBundles(workflowRepo);
const subagentsRepo = '/Users/jackice/dev/src/github.com/jackice/pi-subagents';
const gateRepo = '/Users/jackice/dev/src/github.com/jackice/pi-approval-gate';
const evidenceRoot = process.env.H2_V11_V13_EVIDENCE ?? path.join(workflowRepo, 'docs/acceptance/2026-12-10-h2/v11-v13');
const root = path.join('/tmp', `h2-v11v13-${process.pid}-${Date.now()}`);
const pi = '/Users/jackice/.bun/bin/pi';
const run = (command, args, cwd) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sha = (value) => createHash('sha256').update(value).digest('hex');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const candidateKeyByPackName = { workflow: 'workflow', subagents: 'subagents', gate: 'gate', 'session-todo': 'todo', todo: 'todo' };
function pack(name, _dir, _build = false) {
  const meta = candidateBundles.packages[candidateKeyByPackName[name]];
  if (meta === undefined) throw new Error(`CANDIDATE_PACKAGE_MISSING:${name}`);
  return { packageDir: meta.packageDir, sha256: meta.tarballSha };
}
rmSync(evidenceRoot, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true });
mkdirSync(evidenceRoot, { recursive: true }); mkdirSync(root, { recursive: true });
const workflow = pack('workflow', workflowRepo, true);
const subagents = pack('subagents', subagentsRepo, true);
const gate = pack('gate', gateRepo);
const writeSettings = (agentDir, envExtra = {}) => {
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ approvalGate: { activity: true, mode: 'yolo' } }, null, 2));
  writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ defaultDirectId: 'chat', projectRoots: [], ...(envExtra.PI_WORKFLOW_AUTOINLINE === '1' ? { autoInline: { enabled: true, roots: [envExtra.PI_WORKFLOW_AUTOINLINE_ROOT] } } : { autoInline: { enabled: false } }) }, null, 2));
};
async function runCase(name, envExtra, steps, options = {}) {
  const agentDir = path.join(root, `${name}-agent`); const work = path.join(root, `${name}-work`); const sessions = path.join(root, `${name}-sessions`);
  mkdirSync(agentDir, { recursive: true }); mkdirSync(work, { recursive: true }); mkdirSync(sessions, { recursive: true });
  writeFileSync(path.join(work, 'calc.js'), 'module.exports = 1;\n');
  run('git', ['init', '-q', '-b', 'main'], work); run('git', ['config', 'user.email', 'h2@example.com'], work); run('git', ['config', 'user.name', 'H2'], work); run('git', ['add', '-A'], work); run('git', ['commit', '-qm', 'base'], work);
  writeSettings(agentDir, envExtra);
  const log = path.join(evidenceRoot, `${name}-events.jsonl`);
  const responses = steps.filter((step) => !step.prompt.startsWith('/workflow')).flatMap((step) => [step.response, step.after ?? 'DONE']);
  const planEnv = {};
  if (options.planSpec) {
    const specFile = path.join(agentDir, 'plan-spec.json');
    writeFileSync(specFile, JSON.stringify({ version: 1, scopeDigest: 'a'.repeat(64), scopeRevision: 1, questions: [{ id: 'q1', required: false, sourceIds: ['src'] }], sources: [{ id: 'src', required: false, rootRef: '.', selectors: ['calc.js'], exclude: [] }] }, null, 2));
    planEnv.PI_WORKFLOW_PLAN_SPEC = specFile;
    planEnv.PI_WORKFLOW_PLAN_AGENT = 'reviewer';
  }
  const gateArgs = options.skipGate ? [] : ['-e', path.join(gate.packageDir, 'index.ts')];
  const child = spawn(pi, ['--agent-dir', agentDir, '--session-id', `h2-${name}`, '--session-dir', sessions, '--no-extensions',
    '-e', path.join(workflowRepo, 'probes/h1-parent-probe-v251.mjs'),
    '-e', path.join(workflow.packageDir, 'bundle/index.js'),
    '-e', path.join(subagents.packageDir, 'bundle/index.js'),
    ...gateArgs,
    '--offline', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--model', 'faux-h1/faux-1', '--mode', 'rpc'],
    { cwd: work, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_SUBAGENTS_TEST_HOOKS: '1', PI_SUBAGENTS_TEST_PROVIDER_MODULE: path.join(workflowRepo, 'probes/h1-child-provider-v251.mjs'), H1_PI_AI: '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js', H1_FAUX: '1', H1_LOG: log, H1_T0: String(Date.now()), H1_CHILD_OUTPUT: 'H1_CHILD_OK', H1_RESPONSES: JSON.stringify(responses), PI_APPROVAL_ACTIVITY: '1', PI_WORKFLOW_DEBUG: '1', ...envExtra, ...planEnv }, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = ''; let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; }); child.stderr.on('data', (chunk) => { stderr += chunk; });
  let next = 0;
  const rpc = (record, timeout = 30000) => new Promise((resolve, reject) => {
    const id = record.id ?? `${name}-${++next}`; let buffer = '';
    const onData = (chunk) => { buffer += chunk; for (const line of buffer.split('\n')) { try { const parsed = JSON.parse(line); if (parsed?.type === 'response' && parsed.id === id) { child.stdout.off('data', onData); clearTimeout(timer); resolve(parsed); return; } } catch { /* partial */ } } };
    const timer = setTimeout(() => { child.stdout.off('data', onData); reject(new Error(`timeout ${name} ${id}`)); }, timeout);
    child.stdout.on('data', onData); child.stdin.write(`${JSON.stringify({ ...record, id })}\n`);
  });
  try {
    await sleep(1000);
    for (const step of steps) { await rpc({ type: 'prompt', message: step.prompt }); await sleep(options.stepDelay ?? 900); }
  } finally {
    child.stdin.end(); await new Promise((resolve) => { const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000); child.on('close', () => { clearTimeout(timer); resolve(); }); });
  }
  writeFileSync(path.join(evidenceRoot, `${name}-stdout.txt`), `${stdout}\n---STDERR---\n${stderr}`);
  const entries = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  const results = entries.filter((entry) => entry.event === 'tool_result');
  const runsRoot = path.join(agentDir, 'workflows', 'v2', 'runs');
  return { results, stderr, runCount: existsSync(runsRoot) ? readdirSync(runsRoot).length : 0 };
}
const editCall = { calls: [{ name: 'edit', args: { path: 'calc.js', edits: [{ oldText: 'module.exports = 1;', newText: 'module.exports = 2;' }] } }] };
let result;
try {
  const enabled = await runCase('v11-enabled', { PI_WORKFLOW_AUTOINLINE: '1', PI_WORKFLOW_AUTOINLINE_ROOT: path.join(root, 'v11-enabled-work') }, [{ prompt: 'fix the calc bug', response: editCall }]);
  const submitScope = { calls: [{ name: 'workflow', args: { action: 'submit_scope', content: 'scope: fix calc bug', paths: ['calc.js'] } }] };
  const autoScope = await runCase('v11-auto-scope', { PI_WORKFLOW_AUTOINLINE: '1', PI_WORKFLOW_AUTOINLINE_ROOT: path.join(root, 'v11-auto-scope-work') }, [
    { prompt: '/workflow use bug-fix', response: 'USE', after: 'DONE' },
    { prompt: '/workflow start --risk simple fix the calc bug', response: 'START', after: 'DONE' },
    { prompt: 'submit the scope', response: submitScope, after: 'DONE' },
    { prompt: 'apply fix', response: editCall, after: 'DONE' },
  ]);
  const disabled = await runCase('v11-disabled', {}, [{ prompt: 'fix the calc bug', response: editCall }]);
  const wrongRoot = await runCase('v11-wrong-root', { PI_WORKFLOW_AUTOINLINE: '1', PI_WORKFLOW_AUTOINLINE_ROOT: '/tmp/not-this-root' }, [{ prompt: 'fix the calc bug', response: editCall }]);
  const plan = await runCase('v13-plan', {}, [
    { prompt: '/workflow plan-on', response: 'PLAN_ON', after: 'DONE' },
    { prompt: 'implement this', response: editCall, after: 'DONE' },
    { prompt: '/workflow plan-off', response: 'PLAN_OFF', after: 'DONE' },
    { prompt: 'fix the calc bug', response: editCall, after: 'DONE' },
  ]);
  const pinStart = await runCase('v13-pin-feature', {}, [
    { prompt: '/workflow pin feature', response: 'PIN', after: 'DONE' },
    { prompt: '开始实施', response: editCall, after: 'DONE' },
    { prompt: '/workflow unpin', response: 'UNPIN', after: 'DONE' },
  ]);
  const useFeature = await runCase('v13-use-feature', {}, [
    { prompt: '/workflow use feature', response: 'USE', after: 'DONE' },
    { prompt: 'implement this feature', response: editCall, after: 'DONE' },
  ]);
  const planCommand = await runCase('v13-plan-command', {}, [
    { prompt: '/workflow plan analyze the calc module', response: 'PLAN', after: 'DONE' },
    { prompt: '/workflow refine narrow to calc.js', response: 'REFINE', after: 'DONE' },
  ], { planSpec: true, stepDelay: 3000 });
  const noGuard = await runCase('v13-no-guard', {}, [
    { prompt: '/workflow start implement feature', response: 'START', after: 'DONE' },
    { prompt: 'apply fix', response: editCall, after: 'DONE' },
  ], { skipGate: true });
  const activeSwitch = await runCase('v13-active-switch', {}, [
    { prompt: '/workflow start implement feature', response: 'START', after: 'DONE' },
    { prompt: '/workflow pin translate', response: 'PIN', after: 'DONE' },
    { prompt: '/workflow cancel', response: 'CANCEL', after: 'DONE' },
  ]);
  const enabledText = readFileSync(path.join(evidenceRoot, 'v11-enabled-stdout.txt'), 'utf8');
  const autoScopeText = readFileSync(path.join(evidenceRoot, 'v11-auto-scope-stdout.txt'), 'utf8');
  const pinStartText = readFileSync(path.join(evidenceRoot, 'v13-pin-feature-stdout.txt'), 'utf8');
  const useFeatureText = readFileSync(path.join(evidenceRoot, 'v13-use-feature-stdout.txt'), 'utf8');
  const planCommandText = readFileSync(path.join(evidenceRoot, 'v13-plan-command-stdout.txt'), 'utf8');
  const activeSwitchText = readFileSync(path.join(evidenceRoot, 'v13-active-switch-stdout.txt'), 'utf8');
  const noGuardText = readFileSync(path.join(evidenceRoot, 'v13-no-guard-stdout.txt'), 'utf8');
  const checks = {
    autoInlineUnsubmittedScopeBlocked: enabled.runCount === 1 && enabledText.includes('SCOPE_AUTHORIZATION_REQUIRED'),
    autoInlineSubmittedScopeAuthorized: autoScope.runCount === 1 && autoScopeText.includes('scope_authorized') && autoScopeText.includes('CODING_NATIVE_WRITE_BLOCKED') && !autoScopeText.includes('SCOPE_AUTHORIZATION_REQUIRED'),
    autoInlineDisabledScope: disabled.runCount === 1 && /SCOPE_AUTHORIZATION_REQUIRED/.test(disabled.stderr),
    autoInlineWrongRootScope: wrongRoot.runCount === 1 && /SCOPE_AUTHORIZATION_REQUIRED/.test(wrongRoot.stderr),
    sessionPlanBlocksWrite: /SESSION_PLAN_READ_ONLY/.test(plan.stderr),
    sessionPlanOffReleases: /SCOPE_AUTHORIZATION_REQUIRED/.test(plan.stderr),
    pinFeatureStartsRun: pinStart.runCount === 1 && (pinStartText.includes('feature') || /CODING_NATIVE_WRITE_BLOCKED|SCOPE_AUTHORIZATION_REQUIRED/u.test(pinStartText)),
    useFeatureStartsRun: useFeature.runCount === 1 && (useFeatureText.includes('feature') || /CODING_NATIVE_WRITE_BLOCKED|SCOPE_AUTHORIZATION_REQUIRED/u.test(useFeatureText)),
    independentPlanCommand: planCommand.runCount === 1 && !/PLAN_PORTS_UNAVAILABLE/u.test(planCommandText) && /plan completed/u.test(planCommandText),
    planRefineAccepted: (planCommandText.match(/plan completed/gu) ?? []).length >= 2 && !/PLAN_PORTS_UNAVAILABLE/u.test(planCommandText),
    activeWriteSwitchPreserved: activeSwitch.runCount === 1 && activeSwitchText.includes('workflow started') && activeSwitchText.includes('pinned translate'),
    noGuardCombinationBlocked: noGuard.runCount === 1 && /SCOPE_AUTHORIZATION_REQUIRED|CODING_NATIVE_WRITE_BLOCKED/u.test(noGuardText),
  };
  result = { generatedAt: new Date().toISOString(), binding: candidateBinding(workflowRepo, { loaded: candidateBundles.loaded }), packages: { workflow: workflow.sha256, subagents: subagents.sha256, gate: gate.sha256 }, checks, runs: { enabled: enabled.runCount, autoScope: autoScope.runCount, disabled: disabled.runCount, wrongRoot: wrongRoot.runCount, plan: plan.runCount, pinStart: pinStart.runCount, useFeature: useFeature.runCount, planCommand: planCommand.runCount, noGuard: noGuard.runCount, activeSwitch: activeSwitch.runCount }, allPassed: Object.values(checks).every(Boolean) };
  writeFileSync(path.join(evidenceRoot, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ checks, allPassed: result.allPassed }, null, 2));
  if (!result.allPassed) process.exitCode = 1;
} finally { rmSync(root, { recursive: true, force: true }); }
