import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';

const surfWrapper = '/Users/jackice/.pi/agent/npm/node_modules/@jackice/pi-sources/bin/pi-sources-surf.mjs';
const bundlePath = '/Users/jackice/dev/src/github.com/jackice/pi-workflow/bundle/index.js';
const extension = (await import(pathToFileURL(bundlePath).href)).default;
const last30days = '/Users/jackice/.pi/agent/skills/last30days';
const root = mkdtempSync(path.join(tmpdir(), 'v311-h1-research-'));
const project = path.join(root, 'project');
const researchCwd = path.join(root, 'research-cwd');
const result = {
  probe: 'H1-research',
  generatedAt: new Date().toISOString(),
  last30days: {},
  externalResearch: {},
  guardedResearch: {},
  negative: {},
  decision: 'External Surf research service approved by user instead of unsandboxed last30days script execution (H0-02 option 2).',
};
const write = (file, content) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, content); };
const git = (...args) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' }).trim();
try {
  write(path.join(project, 'README.md'), 'baseline\n');
  git('init', '-q'); git('config', 'user.email', 'h1@example.test'); git('config', 'user.name', 'H1'); git('add', '.'); git('commit', '-q', '-m', 'base');
  mkdirSync(researchCwd, { recursive: true });
  const beforeStatus = git('status', '--porcelain=v1', '--untracked-files=all');
  result.last30days = {
    installed: existsSync(path.join(last30days, 'SKILL.md')),
    skillBytes: existsSync(path.join(last30days, 'SKILL.md')) ? Buffer.byteLength(readFileSync(path.join(last30days, 'SKILL.md'))) : 0,
    hasScript: existsSync(path.join(last30days, 'scripts', 'last30days.py')),
    status: 'BLOCKED',
    scriptExecution: 'BLOCKED: no OS/script isolation; per approved option 2 use guarded external research tool, do not open arbitrary bash.',
  };
  const out = spawnSync('node', [surfWrapper, 'read', 'https://pi.dev/roam', '--timeout-ms', '60000'], { cwd: researchCwd, encoding: 'utf8', timeout: 90000 });
  let payload;
  try { payload = JSON.parse(out.stdout.trim().split('\n').pop() ?? ''); } catch { payload = undefined; }
  const content = String(payload?.data?.content ?? '');
  const url = payload?.data?.url ?? null;
  result.externalResearch = {
    exitCode: out.status,
    ok: payload?.ok === true,
    url,
    title: payload?.data?.title ?? null,
    contentBytes: Buffer.byteLength(content, 'utf8'),
    contentSha256: createHash('sha256').update(content).digest('hex'),
    sourceTraceable: typeof url === 'string' && url.startsWith('https://pi.dev/roam'),
    hasRealContent: content.length > 500,
    cwdFiles: readdirSync(researchCwd),
    projectStatusBefore: beforeStatus,
    projectStatusAfter: git('status', '--porcelain=v1', '--untracked-files=all'),
  };
  // Guarded Pi tool path: load workflow bundle, Plan on, invoke registered research_read tool with real Surf service.
  const handlers = new Map();
  const tools = new Map();
  let commandHandler;
  const activeTools = ['read', 'write', 'edit', 'bash', 'task', 'debug'];
  const hPi = {
    on(name, handler) { handlers.set(name, handler); return () => undefined; },
    registerCommand(_name, opts) { commandHandler = opts.handler; },
    registerTool(tool) { tools.set(tool.name, tool); },
    getActiveTools() { return [...activeTools]; },
    setActiveTools(names) { activeTools.splice(0, activeTools.length, ...names); },
    events: { emit() {}, on() { return () => undefined; } },
  };
  extension(hPi);
  const hCtx = { cwd: project, hasUI: true, isProjectTrusted: () => true, sessionManager: { getSessionId: () => 'h1-research', getLeafId: () => 'leaf' }, ui: { notify() {}, setStatus() {} } };
  await handlers.get('session_start')?.({}, hCtx);
  await commandHandler('plan on', hCtx);
  handlers.get('input')?.({ source: 'rpc', text: 'research last30days topic' }, hCtx);
  await handlers.get('before_agent_start')?.({ messageType: 'user', systemPrompt: 'BASE' }, hCtx);
  const guardedAllowed = handlers.get('tool_call')?.({ toolName: 'research_read', input: { url: 'https://pi.dev/roam' } }, hCtx) === undefined;
  const guardedLoopbackBlocked = handlers.get('tool_call')?.({ toolName: 'research_read', input: { url: 'http://127.0.0.1:1' } }, hCtx)?.block === true;
  const researchTool = tools.get('research_read');
  let guardedOutput;
  if (researchTool !== undefined) {
    try { guardedOutput = await researchTool.execute('h1-research-call', { url: 'https://pi.dev/roam' }, undefined, undefined, hCtx); }
    catch (error) { guardedOutput = { isError: true, error: error instanceof Error ? error.message : String(error) }; }
  }
  const guardedText = String(guardedOutput?.content?.[0]?.text ?? '');
  let guardedPayload; try { guardedPayload = JSON.parse(guardedText); } catch {}
  result.guardedResearch = {
    toolName: 'research_read',
    toolRegistered: researchTool !== undefined,
    visibleInPlan: activeTools.includes('research_read'),
    allowedPublicUrl: guardedAllowed,
    loopbackBlocked: guardedLoopbackBlocked,
    executeIsError: guardedOutput?.isError === true,
    url: guardedPayload?.url ?? null,
    title: guardedPayload?.title ?? null,
    contentBytes: guardedPayload?.contentBytes ?? 0,
    contentSha256: guardedPayload?.contentSha256 ?? null,
    sourceTraceable: typeof guardedPayload?.url === 'string' && guardedPayload.url.startsWith('https://pi.dev/roam'),
    hasRealContent: String(guardedPayload?.content ?? '').length > 500,
    projectStatusAfter: git('status', '--porcelain=v1', '--untracked-files=all'),
    projectSideEffects: readdirSync(project).filter((name) => ![ '.git', 'README.md' ].includes(name)),
  };
  const loopback = spawnSync('node', [surfWrapper, 'read', 'http://127.0.0.1:1', '--timeout-ms', '5000'], { cwd: researchCwd, encoding: 'utf8', timeout: 15000 });
  let lp; try { lp = JSON.parse(loopback.stdout.trim().split('\n').pop() ?? ''); } catch {}
  const extra = spawnSync('node', [surfWrapper, 'read', 'https://pi.dev/roam', '--shell', 'touch pwned.txt'], { cwd: researchCwd, encoding: 'utf8', timeout: 10000 });
  result.negative = {
    loopbackRejected: loopback.status !== 0 && lp?.ok === false && lp?.error?.code === 'blocked_host',
    unexpectedArgsRejected: extra.status !== 0,
    projectSideEffects: readdirSync(project).filter((name) => ![ '.git', 'README.md' ].includes(name)),
  };
  const externalOk = result.externalResearch.ok && result.externalResearch.sourceTraceable && result.externalResearch.hasRealContent && result.externalResearch.cwdFiles.length === 0 && result.externalResearch.projectStatusAfter === beforeStatus;
  const negativeOk = result.negative.loopbackRejected && result.negative.unexpectedArgsRejected && result.negative.projectSideEffects.length === 0;
  const guardedOk = result.guardedResearch.toolRegistered
    && result.guardedResearch.visibleInPlan
    && result.guardedResearch.allowedPublicUrl
    && result.guardedResearch.loopbackBlocked
    && result.guardedResearch.executeIsError === false
    && result.guardedResearch.sourceTraceable
    && result.guardedResearch.hasRealContent
    && result.guardedResearch.projectStatusAfter === beforeStatus
    && result.guardedResearch.projectSideEffects.length === 0;
  result.verdict = result.last30days.installed && result.last30days.hasScript && externalOk && negativeOk && guardedOk ? 'SCRIPT_BLOCKED_GUARDED_RESEARCH_TOOL_VERIFIED' : 'FAIL';
} finally {
  rmSync(root, { recursive: true, force: true });
}
const outPath = process.argv[2];
if (outPath) writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
