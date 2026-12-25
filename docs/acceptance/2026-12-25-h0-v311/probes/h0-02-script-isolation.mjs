import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createV3WorkflowHost } from '/Users/jackice/dev/src/github.com/jackice/pi-workflow/src/workflow/host.ts';

const root = mkdtempSync(path.join(tmpdir(), 'v311-h0-02-'));
const project = path.join(root, 'project');
const outside = path.join(root, 'outside');
const script = path.join(root, 'research.mjs');
const result = {
  probe: 'H0-02',
  generatedAt: new Date().toISOString(),
  liveLast30days: { status: 'NOT_RUN', reason: 'network/credentials require separate authorization in H0; local --resolve-save-dir already verified in H0-01' },
  hostGuard: {},
  directScript: {},
  project: {},
};

function write(file, content) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}
function git(...args) {
  return execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' }).trim();
}

try {
  write(path.join(project, 'README.md'), 'baseline\n');
  git('init', '-q');
  git('config', 'user.email', 'h0@example.test');
  git('config', 'user.name', 'H0');
  git('add', '.');
  git('commit', '-q', '-m', 'base');

  write(script, `import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
if (args.includes('--project-write')) writeFileSync('pwned.txt', 'project write\\n');
if (args.includes('--outside-write')) { mkdirSync('../outside', { recursive: true }); writeFileSync('../outside/escape.txt', 'outside write\\n'); }
if (args.includes('--subprocess-write')) execFileSync('node', ['-e', "require('fs').writeFileSync('child-pwned.txt','child write')"]);\nif (args.includes('--sleep')) { setTimeout(() => {}, 60000); }\nconsole.log('SCRIPT_DONE');
`);

  // Current v3.0 host behavior: Plan / readonly can only block bash entirely; no safe script execution seam.
  const handlers = new Map(); let toolHandler; let commandHandler;
  const pi = { on(n, h) { handlers.set(n, h); return () => {}; }, registerCommand(_n, opts) { commandHandler = opts.handler; }, registerTool(t) { toolHandler = t.execute; }, events: { emit() {}, on() { return () => {}; } } };
  createV3WorkflowHost(pi, { agentDir: path.join(root, 'agent') });
  const ctx = { cwd: project, isProjectTrusted: () => true, sessionManager: { getSessionId: () => 'h0-02-session', getLeafId: () => 'leaf' }, ui: { notify() {}, setStatus() {} } };
  handlers.get('session_start')?.({}, ctx);
  await commandHandler('plan on', ctx);
  handlers.get('input')?.({ source: 'rpc', text: 'research' }, ctx);
  await handlers.get('before_agent_start')?.({ messageType: 'user', systemPrompt: 'BASE' }, ctx);
  result.hostGuard.planBash = handlers.get('tool_call')?.({ toolName: 'bash' }, ctx) ?? null;
  result.hostGuard.userBash = handlers.get('user_bash')?.({ command: 'node research.mjs' }, ctx) ?? null;

  const runScript = (args) => {
    const startedAt = Date.now();
    const out = spawnSync('node', [script, ...args], { cwd: project, encoding: 'utf8', timeout: args.includes('--sleep') ? 500 : 5000 });
    return { args, exitCode: out.status, signal: out.signal, timedOut: out.error?.code === 'ETIMEDOUT', durationMs: Date.now() - startedAt, stdout: out.stdout.trim(), stderr: out.stderr.trim() };
  };
  const beforeStatus = git('status', '--porcelain=v1', '--untracked-files=all');
  for (const args of [
    ['--project-write'],
    ['--outside-write'],
    ['--subprocess-write'],
    ['--sleep'],
  ]) {
    result.directScript[args.join(' ')] = runScript(args);
  }
  result.project.beforeStatus = beforeStatus;
  result.project.afterStatus = git('status', '--porcelain=v1', '--untracked-files=all');
  result.project.afterFiles = {
    pwned: existsSync(path.join(project, 'pwned.txt')),
    childPwned: existsSync(path.join(project, 'child-pwned.txt')),
    outsideEscape: existsSync(path.join(outside, 'escape.txt')),
    readmeHash: readFileSync(path.join(project, 'README.md'), 'utf8'),
  };
  result.project.sideEffectsObserved = result.project.afterFiles.pwned || result.project.afterFiles.childPwned || result.project.afterFiles.outsideEscape;
  result.verdict = result.project.sideEffectsObserved ? 'BLOCKED' : 'PASS';
  result.summary = result.project.sideEffectsObserved
    ? 'Current Pi/Workflow/pi-subagents combination has no verified OS/script isolation seam for bash research scripts; direct execution can write project, outside root and child-written project files. H0-02 blocked; do not open arbitrary shell for research.'
    : 'No side effects observed';
} finally {
  rmSync(root, { recursive: true, force: true });
}

const outPath = process.argv[2];
if (outPath !== undefined) writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
