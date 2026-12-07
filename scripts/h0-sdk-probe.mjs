// H0-04 端到端可行性探针：原生编辑 → 真实本地检查 → 全新独立 reviewer；
// 以及手动 Git worktree + 两个 SDK session 同 cwd / 不同 cwd 的行为取证。
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const piPackage = '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-coding-agent/dist/index.js';
const piAi = '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/dist/index.js';
const { createAgentSession, ModelRuntime, SessionManager, DefaultResourceLoader, SettingsManager } = await import(piPackage);
const { fauxProvider, fauxAssistantMessage, fauxToolCall } = await import(piAi);

const here = path.dirname(fileURLToPath(import.meta.url));
const evidenceDir = path.join(path.resolve(here, '..'), 'docs/acceptance/2026-12-07-h0/probes/sdk-e2e');
rmSync(evidenceDir, { recursive: true, force: true });
mkdirSync(evidenceDir, { recursive: true });

const run = (command, args, cwd) => execFileSync(command, args, { cwd, encoding: 'utf8' }).trim();
const log = [];
const record = (step, data = {}) => {
  log.push({ step, ...data });
  writeFileSync(path.join(evidenceDir, 'steps.json'), `${JSON.stringify(log, null, 2)}\n`);
};

const root = path.join(tmpdir(), `h0-sdk-${process.pid}`);
rmSync(root, { recursive: true, force: true });
const repo = path.join(root, 'repo');
const agentDir = path.join(root, 'agent');
mkdirSync(repo, { recursive: true });
mkdirSync(agentDir, { recursive: true });
run('git', ['init', '-q', '-b', 'main'], repo);
run('git', ['config', 'user.email', 'h0@example.com'], repo);
run('git', ['config', 'user.name', 'H0'], repo);
writeFileSync(path.join(repo, 'calc.js'), 'export const add = (a, b) => a - b;\n');
writeFileSync(path.join(repo, 'calc.test.js'), [
  "import assert from 'node:assert/strict';",
  "import { add } from './calc.js';",
  "assert.equal(add(2, 3), 5);",
  "console.log('CALC_OK');",
  '',
].join('\n'));
run('git', ['add', '-A'], repo);
run('git', ['commit', '-qm', 'base'], repo);
const baseOid = run('git', ['rev-parse', 'HEAD'], repo);

writeFileSync(path.join(agentDir, 'auth.json'), JSON.stringify({ 'faux-sdk-h0': { type: 'api_key', key: 'faux-key' } }));

const runtime = await ModelRuntime.create({ allowModelNetwork: false, refreshOnCreate: false, modelsPath: null, authPath: path.join(agentDir, 'auth.json') });
const faux = fauxProvider({ provider: 'faux-sdk-h0', api: 'faux', models: [{ id: 'faux-1', reasoning: false }] });
runtime.registerNativeProvider(faux.provider);
const model = runtime.getModel('faux-sdk-h0', 'faux-1');

const loader = () => new DefaultResourceLoader({
  cwd: repo,
  agentDir,
  settingsManager: SettingsManager.inMemory({}),
  noExtensions: true,
  noSkills: true,
  noPromptTemplates: true,
  noThemes: true,
  noContextFiles: true,
});

const newSession = async () => {
  const created = await createAgentSession({
    cwd: repo,
    agentDir,
    modelRuntime: runtime,
    model,
    thinkingLevel: 'off',
    sessionManager: SessionManager.inMemory(repo),
    resourceLoader: loader(),
  });
  return created;
};

const implementer = await newSession();
const reviewer = await newSession();
record('sessions_created', { implementer: implementer.session.sessionId, reviewer: reviewer.session.sessionId, sameCwd: repo });
if (implementer.session.sessionId === reviewer.session.sessionId) throw new Error('session ids must differ');

faux.setResponses([
  fauxAssistantMessage([fauxToolCall('write', { path: path.join(repo, 'calc.js'), content: 'export const add = (a, b) => a + b;\n' })], { stopReason: 'toolUse' }),
  fauxAssistantMessage('IMPLEMENTED'),
]);
await implementer.session.prompt('Fix add so calc.test.js passes.');
const implemented = readFileSync(path.join(repo, 'calc.js'), 'utf8');
record('implementer_done', { implemented, text: implementer.session.getLastAssistantText() });

let checkOk = false;
let checkOutput = '';
try {
  // 真实本地检查：退出码 0 且输出固定 token
  checkOutput = run('node', ['calc.test.js'], repo);
  checkOk = checkOutput.includes('CALC_OK');
} catch (error) {
  checkOutput = String(error?.stdout ?? error?.message ?? error);
}
record('check', { checkOk, checkOutput, exitCode: checkOk ? 0 : 1 });

faux.setResponses([
  fauxAssistantMessage(JSON.stringify({ version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'calc.test.js passes with native edit', findings: [] })),
]);
await reviewer.session.prompt('You are a fresh independent reviewer. Read calc.js and calc.test.js and report a JSON verdict.');
const reviewText = reviewer.session.getLastAssistantText();
const review = (() => { try { return JSON.parse(reviewText); } catch { return null; } })();
record('reviewer_done', { reviewText, review, fresh: reviewer.session.sessionId !== implementer.session.sessionId });

// worktree：独立链路，验证同 cwd 的两个 session 与父树不变
const worktreeRoot = path.join(root, 'wt');
run('git', ['worktree', 'add', '--detach', worktreeRoot, baseOid], repo);
const parentAfter = readFileSync(path.join(repo, 'calc.js'), 'utf8');
record('worktree_created', { worktreeRoot, baseOid, parentCalc: parentAfter, worktreeCalc: readFileSync(path.join(worktreeRoot, 'calc.js'), 'utf8') });

const wtLoader = new DefaultResourceLoader({
  cwd: worktreeRoot,
  agentDir,
  settingsManager: SettingsManager.inMemory({}),
  noExtensions: true,
  noSkills: true,
  noPromptTemplates: true,
  noThemes: true,
  noContextFiles: true,
});
const worker = await createAgentSession({ cwd: worktreeRoot, agentDir, modelRuntime: runtime, model, thinkingLevel: 'off', sessionManager: SessionManager.inMemory(worktreeRoot), resourceLoader: wtLoader });
faux.setResponses([
  fauxAssistantMessage([fauxToolCall('write', { path: path.join(worktreeRoot, 'calc.js'), content: 'export const add = (a, b) => a + b;\n' })], { stopReason: 'toolUse' }),
  fauxAssistantMessage('WORKTREE_EDIT_DONE'),
]);
await worker.session.prompt('Fix add in this worktree.');
const wtCalc = readFileSync(path.join(worktreeRoot, 'calc.js'), 'utf8');
const parentUnchanged = readFileSync(path.join(repo, 'calc.js'), 'utf8') === parentAfter;
record('worktree_worker_done', { wtCalc, parentUnchanged });

for (const session of [implementer.session, reviewer.session, worker.session]) session.dispose();

const result = {
  name: 'sdk-e2e',
  ok: checkOk && review?.verdict === 'pass' && implemented.includes('a + b') && parentUnchanged && wtCalc.includes('a + b'),
  baseOid,
  sessionIds: { implementer: implementer.session.sessionId, reviewer: reviewer.session.sessionId },
  checkOk,
  reviewVerdict: review?.verdict ?? null,
  parentUnchanged,
};
writeFileSync(path.join(evidenceDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
