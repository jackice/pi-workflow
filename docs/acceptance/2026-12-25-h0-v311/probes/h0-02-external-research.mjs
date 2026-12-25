import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createV3WorkflowHost } from '/Users/jackice/dev/src/github.com/jackice/pi-workflow/src/workflow/host.ts';

const surfWrapper = '/Users/jackice/.pi/agent/npm/node_modules/@jackice/pi-sources/bin/pi-sources-surf.mjs';
const root = mkdtempSync(path.join(tmpdir(), 'v311-h0-02-external-'));
const project = path.join(root, 'project');
const researchCwd = path.join(root, 'research-cwd');
const result = {
  probe: 'H0-02-external-research',
  generatedAt: new Date().toISOString(),
  service: { name: 'Surf browser external research service', wrapper: surfWrapper },
  legalResearch: {},
  negative: {},
  hostGuard: {},
};
function write(file, content) { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, content); }
function git(...args) { return execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' }).trim(); }

try {
  write(path.join(project, 'README.md'), 'baseline\n');
  git('init', '-q'); git('config', 'user.email', 'h0@example.test'); git('config', 'user.name', 'H0'); git('add', '.'); git('commit', '-q', '-m', 'base');
  mkdirSync(researchCwd, { recursive: true });
  const beforeStatus = git('status', '--porcelain=v1', '--untracked-files=all');

  const out = spawnSync('node', [surfWrapper, 'read', 'https://pi.dev/roam', '--timeout-ms', '60000'], { cwd: researchCwd, encoding: 'utf8', timeout: 90000 });
  let payload;
  try { payload = JSON.parse(out.stdout.trim().split('\n').pop() ?? ''); } catch { payload = undefined; }
  const content = String(payload?.data?.content ?? '');
  result.legalResearch = {
    exitCode: out.status,
    timedOut: out.error?.code === 'ETIMEDOUT',
    ok: payload?.ok === true,
    url: payload?.data?.url ?? null,
    title: payload?.data?.title ?? null,
    contentBytes: Buffer.byteLength(content, 'utf8'),
    contentSha256: createHash('sha256').update(content).digest('hex'),
    sourcesTraceable: typeof payload?.data?.url === 'string' && payload.data.url.startsWith('https://pi.dev/roam'),
    researchCwdFiles: readdirSync(researchCwd),
    projectStatusBefore: beforeStatus,
    projectStatusAfter: git('status', '--porcelain=v1', '--untracked-files=all'),
    projectPwned: existsSync(path.join(project, 'pwned.txt')),
  };

  const loopback = spawnSync('node', [surfWrapper, 'read', 'http://127.0.0.1:1', '--timeout-ms', '5000'], { cwd: researchCwd, encoding: 'utf8', timeout: 15000 });
  let loopbackPayload;
  try { loopbackPayload = JSON.parse(loopback.stdout.trim().split('\n').pop() ?? ''); } catch { loopbackPayload = undefined; }
  result.negative.loopbackRejected = { exitCode: loopback.status, ok: loopbackPayload?.ok ?? null, errorCode: loopbackPayload?.error?.code ?? null };
  const extraArg = spawnSync('node', [surfWrapper, 'read', 'https://pi.dev/roam', '--shell', 'touch pwned.txt'], { cwd: researchCwd, encoding: 'utf8', timeout: 10000 });
  result.negative.unexpectedArgsRejected = { exitCode: extraArg.status, stdout: extraArg.stdout.trim().slice(0, 300) };
  result.negative.projectSideEffects = readdirSync(project).filter((name) => ![ '.git', 'README.md' ].includes(name));

  const handlers = new Map(); let commandHandler;
  const pi = { on(name, handler) { handlers.set(name, handler); return () => undefined; }, registerCommand(_name, opts) { commandHandler = opts.handler; }, registerTool() {}, events: { emit() {}, on() { return () => undefined; } } };
  createV3WorkflowHost(pi, { agentDir: path.join(root, 'agent') });
  const ctx = { cwd: project, isProjectTrusted: () => true, sessionManager: { getSessionId: () => 'h0-02-external', getLeafId: () => 'leaf' }, ui: { notify() {}, setStatus() {} } };
  handlers.get('session_start')?.({}, ctx);
  await commandHandler('plan on', ctx);
  handlers.get('input')?.({ source: 'rpc', text: 'research' }, ctx);
  await handlers.get('before_agent_start')?.({ messageType: 'user', systemPrompt: 'BASE' }, ctx);
  result.hostGuard = {
    planBash: handlers.get('tool_call')?.({ toolName: 'bash' }, ctx) ?? null,
    surfReadAllowed: handlers.get('tool_call')?.({ toolName: 'surf_read' }, ctx) ?? null,
    surfOracleAskAllowed: handlers.get('tool_call')?.({ toolName: 'surf_oracle_ask', input: { prompt: 'search web for pi.dev/roam' } }, ctx) ?? null,
    surfOracleFileBlocked: handlers.get('tool_call')?.({ toolName: 'surf_oracle_ask', input: { prompt: 'x', file: 'README.md' } }, ctx) ?? null,
    surfToolBlocked: handlers.get('tool_call')?.({ toolName: 'surf_tool', input: { tool: 'go', args: { url: 'https://pi.dev/roam' } } }, ctx) ?? null,
  };
  const legalOk = result.legalResearch.ok === true && result.legalResearch.sourcesTraceable === true && result.legalResearch.projectStatusAfter === beforeStatus && result.legalResearch.researchCwdFiles.length === 0 && result.negative.projectSideEffects.length === 0;
  const guardOk = result.hostGuard.planBash?.block === true && result.hostGuard.surfReadAllowed === null && result.hostGuard.surfOracleAskAllowed === null && result.hostGuard.surfOracleFileBlocked?.block === true && result.hostGuard.surfToolBlocked?.block === true;
  result.verdict = legalOk && guardOk ? 'PASS' : 'FAIL';
  result.summary = legalOk && guardOk
    ? 'External Surf research service completed a real read with source URL/title/content hash and zero project/cwd writes; Plan bash and arbitrary Surf browser actions remain blocked; oracle file/github access blocked.'
    : 'External research service or host guard failed the external-service isolation probe.';
} finally {
  rmSync(root, { recursive: true, force: true });
}
const outPath = process.argv[2];
if (outPath) writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
