import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeTestHost } from './host-helpers.ts';

function gitInit(dir: string): void {
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  writeFileSync(path.join(dir, 'README.md'), '# test\n');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: dir });
}

function authorizeProject(host: ReturnType<typeof makeTestHost>): void {
  gitInit(host.project);
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({
    mode: 'native',
    preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md'], maxRisk: 'complex' }],
  }));
}

test('[T03/N03] Native default, Auto selection, Pinned binding, one-shot use and unpin mode restore', async () => {
  const host = makeTestHost();
  authorizeProject(host);
  host.start(true);

  host.input('rpc', 'plain answer');
  assert.equal(host.before(), undefined);

  await host.command('use', 'investigation');
  host.input('rpc', 'one time investigate');
  const explicit = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  assert.match(String(explicit.systemPrompt), /Workflow: investigation \(explicit\)/u);
  await host.command('cancel', 'finish explicit test');
  host.input('rpc', 'next native request');
  assert.equal(host.before(), undefined);

  await host.command('auto', '');
  host.input('rpc', 'route this');
  assert.match(String((await host.before()).systemPrompt), /Workflow Auto routing/u);
  assert.equal(host.toolCall('write').block, true);
  const selected = await host.tool({ action: 'select', workflowId: 'investigation', goal: 'investigate facts' });
  assert.equal(selected.isError ?? false, false);
  assert.match(selected.content[0].text, /"action":"started"/u);
  const modelCancel = await host.tool({ action: 'cancel', goal: 'model_exit' });
  assert.equal(modelCancel.isError, true);
  assert.match(modelCancel.content[0].text, /user-only/u);
  const modelRecover = await host.tool({ action: 'recover' });
  assert.equal(modelRecover.isError, true);
  await host.command('cancel', 'finish test');

  await host.command('pin', 'investigation');
  host.input('rpc', 'pinned task');
  const pinned = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  assert.match(String(pinned.systemPrompt), /Workflow: investigation \(pinned\)/u);
  await host.command('cancel', 'finish pinned test');

  await host.command('unpin', '');
  host.input('rpc', 'auto restored');
  assert.match(String((await host.before()).systemPrompt), /Workflow Auto routing/u);

  await host.command('off', '');
  host.input('rpc', 'off native');
  assert.equal(host.before(), undefined);
});

test('[T03/N04] default mode setting can start Auto or pinned; bad pinned configuration is blocked', async () => {
  const autoHost = makeTestHost({ settings: { mode: 'auto' } });
  autoHost.start(true);
  autoHost.input('rpc', 'route this');
  assert.match(String((await autoHost.before()).systemPrompt), /Workflow Auto routing/u);

  for (const settings of [{ mode: 'pinned', pinnedId: 'missing-id' }, { mode: 'pinned' }]) {
    const pinnedHost = makeTestHost({ settings });
    pinnedHost.start(true);
    pinnedHost.input('rpc');
    const blocked = await pinnedHost.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(blocked.systemPrompt), /Workflow: blocked/u);
    assert.equal(pinnedHost.toolCall('write').block, true);
  }
});

test('[T03/Q06] real request identity dedupes duplicate event but same text new request re-executes', async () => {
  const host = makeTestHost({ settings: { mode: 'auto' } });
  host.start(true);
  host.input('rpc', 'same text', undefined, false, undefined, 'req-1');
  assert.match(String((await host.before()).systemPrompt), /Workflow Auto routing/u);
  host.input('rpc', 'same text', undefined, false, undefined, 'req-1');
  assert.equal(host.before(), undefined);
  host.input('rpc', 'same text', undefined, false, undefined, 'req-2');
  assert.match(String((await host.before()).systemPrompt), /Workflow Auto routing/u);
  host.input('rpc', 'no-id text');
  assert.match(String((await host.before()).systemPrompt), /Workflow Auto routing/u);
  host.input('rpc', 'no-id text');
  assert.match(String((await host.before()).systemPrompt), /Workflow Auto routing/u);
});

test('[T03/T18] extension input clears stale request; steer/followUp do not create/inject requests', async () => {
  const host = makeTestHost();
  authorizeProject(host);
  host.start(true);
  await host.command('use', 'investigation');
  host.input('extension', 'from extension');
  assert.equal(host.before(), undefined);
  host.input('rpc', 'real request');
  assert.match(String((await host.before()).systemPrompt), /Workflow: investigation \(explicit\)/u);
  await host.command('cancel', 'test done');
  await host.command('use', 'investigation');
  host.input('rpc', 'steer input', 'steer');
  assert.equal(host.before(), undefined);
  host.input('rpc', 'follow input', 'followUp');
  assert.equal(host.before(), undefined);
  host.input('rpc', 'real again');
  assert.match(String((await host.before()).systemPrompt), /Workflow: investigation \(explicit\)/u);
});

test('[T03/Q08/Q07] interactive G0 approval is required without preauth and risk floor upgrades approval', async () => {
  const host = makeTestHost({ settings: { mode: 'auto' } });
  gitInit(host.project);
  let prompts: string[] = [];
  let decision = 'reject';
  host.ctx.ui = { notify() {}, setStatus() {}, async select(title) { prompts.push(title); return decision; } };
  host.start(true);
  host.input('rpc', 'complex architecture migration');
  await host.before();

  const rejected = await host.tool({ action: 'select', workflowId: 'investigation', risk: 'simple', goal: 'complex architecture migration' });
  assert.equal(rejected.isError, true);
  assert.match(rejected.content[0].text, /G0 approval rejected/u);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0]!, /risk=complex/u);
  assert.equal(host.toolCall('write').block, true);

  decision = 'approve';
  prompts = [];
  const approved = await host.tool({ action: 'select', workflowId: 'investigation', risk: 'simple', goal: 'complex architecture migration' });
  assert.equal(approved.isError ?? false, false);
  const payload = JSON.parse(approved.content[0].text);
  assert.equal(payload.action, 'started');
  assert.equal(payload.risk, 'complex');
  assert.equal(prompts.length, 1);
  assert.match(prompts[0]!, /risk=complex/u);
});


test('[T03/N04/V05] bad managed config leaves Native untouched and Auto never silently falls back', async () => {
  const host = makeTestHost({ workflows: { 'bad.yaml': 'version: 3\nid: bad\nname: Bad\nexecution: managed\naccess: write\n' } });
  host.start(true);
  host.input('rpc', 'native still works');
  assert.equal(host.before(), undefined);
  assert.equal(host.toolCall('write'), undefined);
  await host.command('auto', '');
  host.input('rpc', 'route bad');
  const routed = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  assert.match(String(routed.systemPrompt), /Workflow Auto routing/u);
  assert.equal(String(routed.systemPrompt).includes('bad:'), false);
  const selected = await host.tool({ action: 'select', workflowId: 'bad', goal: 'bad workflow' });
  assert.equal(selected.isError, true);
  assert.match(selected.content[0].text, /unknown or unavailable/u);
});


test('[T03/Q08] G0 falls back to ctx.ui.confirm when select is unavailable', async () => {
  const host = makeTestHost({ settings: { mode: 'auto' } });
  gitInit(host.project);
  let prompt = '';
  host.ctx.ui = { notify() {}, setStatus() {}, async confirm(title, message) { prompt = `${title} ${message}`; return true; } };
  host.start(true);
  host.input('rpc', 'write article');
  await host.before();
  const selected = await host.tool({ action: 'select', workflowId: 'investigation', goal: 'write article' });
  assert.equal(selected.isError ?? false, false);
  assert.match(prompt, /G0 approval required/u);
  assert.match(prompt, /Approve this workflow scope/u);
});


test('[T03/Q06] host leaf identity rejects duplicate same-leaf event and accepts same text on a new leaf', async () => {
  const host = makeTestHost({ settings: { mode: 'auto' } });
  host.start(true);
  host.input('rpc', 'same text', undefined, false, 'leaf-A');
  assert.match(String((await host.before()).systemPrompt), /Workflow Auto routing/u);
  host.input('rpc', 'same text', undefined, false, 'leaf-A');
  assert.equal(host.before(), undefined);
  host.input('rpc', 'same text', undefined, false, 'leaf-B');
  assert.match(String((await host.before()).systemPrompt), /Workflow Auto routing/u);
  host.input('rpc', 'different text', undefined, false, 'leaf-B');
  assert.equal(host.before(), undefined);
});

test('[P1-04] host request identity uses host position without text, and session_tree starts a new generation', async () => {
  const host = makeTestHost({ settings: { mode: 'auto' } });
  host.start(true);
  host.input('rpc', 'first text', undefined, false, 'leaf-fixed');
  assert.match(String((await host.before()).systemPrompt), /Workflow Auto routing/u);
  host.input('rpc', 'second different text', undefined, false, 'leaf-fixed');
  assert.equal(host.before(), undefined);
  host.handlers.get('session_tree')?.({ type: 'session_tree', newLeafId: 'root', oldLeafId: 'leaf-fixed' }, host.ctx);
  host.input('rpc', 'first text', undefined, false, 'leaf-fixed');
  assert.match(String((await host.before()).systemPrompt), /Workflow Auto routing/u);
});

test('[P1-04] explicit host request identity remains authoritative across session_tree', async () => {
  const host = makeTestHost({ settings: { mode: 'auto' } });
  host.start(true);
  host.input('rpc', 'same text', undefined, false, 'leaf-explicit-1', 'req-explicit');
  assert.match(String((await host.before()).systemPrompt), /Workflow Auto routing/u);
  host.handlers.get('session_tree')?.({ type: 'session_tree', newLeafId: 'root' }, host.ctx);
  host.input('rpc', 'same text', undefined, false, 'leaf-explicit-2', 'req-explicit');
  assert.equal(host.before(), undefined);
});

test('[P1-04] explicit host request identity rejects duplicate event regardless of changed text or leaf', async () => {
  const host = makeTestHost({ settings: { mode: 'auto' } });
  host.start(true);
  host.input('rpc', 'original text', undefined, false, 'leaf-host-1', 'host-request-1');
  assert.match(String((await host.before()).systemPrompt), /Workflow Auto routing/u);
  host.handlers.get('session_tree')?.({ type: 'session_tree', newLeafId: 'leaf-host-2' }, host.ctx);
  host.input('rpc', 'changed text', undefined, false, 'leaf-host-2', 'host-request-1');
  assert.equal(host.before(), undefined);
});

test('[P0-01] Auto native fallback blocks common write verbs and stale failed-preflight goal cannot bypass', async () => {
  for (const goal of ['add a login endpoint', 'update README docs', 'remove obsolete files', '优化初始化流程', '加一个登录按钮', '写一个登录页', '改一下颜色', 'make a small helper', 'adjust the layout', '调整登录逻辑并说明原因', '请补充 README 的说明', 'rewrite the function and explain', 'clean up README and explain changes', '请说明并格式化 README', '请说明并复制这些函数', '请说明并重命名变量']) {
    const host = makeTestHost({ settings: { mode: 'auto' } });
    host.start(true);
    host.input('rpc', goal);
    assert.match(String((await host.before()).systemPrompt), /Workflow Auto routing/u);
    const native = await host.tool({ action: 'select', workflowId: 'native' });
    assert.equal(native.isError, true, goal);
    assert.match(native.content[0].text, /native fallback blocked/u);
  }

  const staleHost = makeTestHost({ settings: { mode: 'auto' } });
  staleHost.start(true);
  staleHost.input('rpc', 'plain question', undefined, false, 'leaf-preflight');
  staleHost.input('rpc', 'add a login endpoint', undefined, false, 'leaf-preflight');
  assert.match(String((await staleHost.before()).systemPrompt), /Workflow Auto routing/u);
  const staleNative = await staleHost.tool({ action: 'select', workflowId: 'native' });
  assert.equal(staleNative.isError, true);
  assert.match(staleNative.content[0].text, /native fallback blocked/u);
});

test('[P1-04] missing host request identity fails closed for Auto activation but keeps Native transparent', async () => {
  const autoHost = makeTestHost({ settings: { mode: 'auto' } });
  autoHost.start(true);
  autoHost.ctx.sessionManager = { getSessionId: () => 'session-test' } as NonNullable<typeof autoHost.ctx.sessionManager>;
  autoHost.input('rpc', 'route without identity');
  const routed = await autoHost.before({ messageType: 'user', systemPrompt: 'BASE' });
  assert.equal(String(routed?.systemPrompt ?? '').includes('Workflow Auto routing'), false);
  assert.match(String(routed?.systemPrompt ?? ''), /request identity is unavailable/u);
  const selected = await autoHost.tool({ action: 'select', workflowId: 'investigation', goal: 'investigate' });
  assert.equal(selected.isError, true);
  assert.match(selected.content[0].text, /identity/u);

  const nativeHost = makeTestHost();
  nativeHost.start(true);
  nativeHost.ctx.sessionManager = { getSessionId: () => 'session-test' } as NonNullable<typeof nativeHost.ctx.sessionManager>;
  nativeHost.input('rpc', 'plain native');
  assert.equal(nativeHost.before(), undefined);
  assert.equal(nativeHost.toolCall('write'), undefined);
});

test('[T03/Q06] null leaf host position dedupes repeated input until tree generation changes', async () => {
  const host = makeTestHost({ settings: { mode: 'auto' } });
  host.ctx.sessionManager = { getSessionId: () => 'session-test', getLeafId: () => null };
  host.start(true);
  host.input('rpc', 'same text');
  assert.match(String((await host.before()).systemPrompt), /Workflow Auto routing/u);
  host.input('rpc', 'same text');
  assert.equal(host.before(), undefined);
  host.input('rpc', 'different text');
  assert.equal(host.before(), undefined);
  host.handlers.get('session_tree')?.({ type: 'session_tree', newLeafId: null }, host.ctx);
  host.input('rpc', 'different text');
  assert.match(String((await host.before()).systemPrompt), /Workflow Auto routing/u);
});

test('[T03/Q08] G0 escalation preserves narrower preauthorized allowedPaths instead of granting root', async () => {
  const host = makeTestHost();
  gitInit(host.project);
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({
    mode: 'auto',
    preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md'], maxRisk: 'simple' }],
  }));
  let prompt = '';
  host.ctx.ui = { notify() {}, setStatus() {}, async select(title) { prompt = title; return 'approve'; } };
  host.start(true);
  await host.command('auto', '');
  host.input('rpc', 'complex architecture migration');
  await host.before();
  const selected = await host.tool({ action: 'select', workflowId: 'investigation', risk: 'simple', goal: 'complex architecture migration' });
  assert.equal(selected.isError ?? false, false, JSON.stringify(selected));
  assert.match(prompt, /allowedPaths=\["README\.md"\]/u);
  assert.match(prompt, /target=response/u);
  const payload = JSON.parse(selected.content[0].text);
  const stateFile = path.join(host.agentDir, 'workflows', 'v3', 'runs', payload.runId, 'state.json');
  const state = JSON.parse(readFileSync(stateFile, 'utf8')).state;
  assert.equal(state.risk, 'complex');
  assert.deepEqual(state.allowedPaths, ['README.md']);
});


test('[T03/Q08] failed explicit use keeps request guard fail-closed in Native', async () => {
  const host = makeTestHost({ noUI: true });
  host.start(true);
  await host.command('use', 'writing');
  host.input('rpc', 'draft article');
  const failed = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  assert.match(String(failed.systemPrompt), /Managed workflow requires G0 scope authorization/u);
  assert.equal(host.toolCall('write')?.block, true);
  assert.equal(host.toolCall('bash')?.block, true);
  assert.equal(host.toolCall('read'), undefined);
  const userBash = host.handlers.get('user_bash')?.({ command: 'echo x' }, host.ctx) as { result?: { cancelled?: boolean } };
  assert.equal(userBash.result?.cancelled, true);
  host.input('rpc', 'next native request');
  assert.equal(await host.before({ messageType: 'user', systemPrompt: 'BASE' }), undefined);
  assert.equal(host.toolCall('write'), undefined);
});

test('[T03/Q07] model-supplied goal/risk cannot downgrade trusted request risk floor', async () => {
  const host = makeTestHost({ settings: { mode: 'auto' } });
  gitInit(host.project);
  let prompt = '';
  host.ctx.ui = { notify() {}, setStatus() {}, async select(title) { prompt = title; return 'approve'; } };
  host.start(true);
  host.input('rpc', '跨模块迁移认证系统，公开 API 兼容并关注并发安全');
  await host.before();
  const selected = await host.tool({ action: 'select', workflowId: 'investigation', risk: 'simple', goal: '更新认证' });
  assert.equal(selected.isError ?? false, false, JSON.stringify(selected));
  const payload = JSON.parse(selected.content[0].text);
  assert.equal(payload.risk, 'complex');
  assert.match(prompt, /risk=complex/u);
});

test('[T03/Q06] stale pendingGoal is cleared across requests', async () => {
  const host = makeTestHost({ settings: { mode: 'auto' } });
  host.start(true);
  host.input('rpc', 'previous goal 迁移');
  await host.before();
  await host.tool({ action: 'select', workflowId: 'native' });
  host.input('rpc', '/skill:fixture later slash command');
  const routed = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  assert.match(String(routed.systemPrompt), /Workflow Auto routing/u);
});


test('[H3/N06] startup restores reconcile-blocked/inflight run and keeps Native guard active', async () => {
  const first = makeTestHost();
  gitInit(first.project);
  writeFileSync(path.join(first.agentDir, 'workflows', 'settings.json'), JSON.stringify({
    mode: 'native',
    preauthorizedScopes: [{ root: first.project, allowedPaths: ['README.md'], maxRisk: 'complex' }],
  }));
  first.start(true);
  await first.command('use', 'investigation');
  first.input('rpc', 'investigate facts');
  const injected = await first.before({ messageType: 'user', systemPrompt: 'BASE' });
  const runId = /run=([^\s]+)/u.exec(String(injected.systemPrompt))?.[1];
  assert.ok(runId);
  const stateFile = path.join(first.agentDir, 'workflows', 'v3', 'runs', runId, 'state.json');
  const stored = JSON.parse(readFileSync(stateFile, 'utf8')) as { state: Record<string, unknown> };
  stored.state.status = 'blocked';
  stored.state.blockReason = 'RECONCILE_REQUIRED:check:op-inflight';
  stored.state.inflight = { kind: 'check', operationId: 'op-inflight', stageId: 'analysis', startedAt: Date.now() };
  stored.state.updatedAt = Date.now() + 1000;
  writeFileSync(stateFile, JSON.stringify(stored, null, 2));

  const second = makeTestHost({ deps: { agentDir: first.agentDir } });
  second.start(true, first.project);
  assert.ok(second.activeTools().includes('workflow'));
  second.input('rpc', 'new native request');
  const active = await second.before({ messageType: 'user', systemPrompt: 'BASE' });
  assert.match(String(active.systemPrompt), /Workflow: investigation \(active\)/u);
  assert.equal(second.toolCall('write')?.block, true);
  const userBash = second.handlers.get('user_bash')?.({ command: 'echo x' }, second.ctx) as { result?: { cancelled?: boolean } };
  assert.equal(userBash.result?.cancelled, true);
});
