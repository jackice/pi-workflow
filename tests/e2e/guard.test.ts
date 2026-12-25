import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestHost } from './host-helpers.ts';

test('[T04/N01] Native is default transparent; Plan and Auto pending guards are independent', async () => {
  const host = makeTestHost();
  host.start(true);
  host.input('rpc');
  assert.equal(host.before(), undefined);
  for (const toolName of ['write', 'edit', 'bash', 'task', 'debug', 'unknown_probe_tool', 'surf_read']) {
    assert.equal(host.toolCall(toolName), undefined);
  }
  assert.equal(host.handlers.get('user_bash')?.({ command: 'echo x' }, host.ctx), undefined);
  assert.equal(host.notifications.length, 0);

  await host.command('plan', 'on');
  host.input('rpc');
  const plan = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  assert.match(String(plan.systemPrompt), /Workflow Plan \(read-only\)/u);
  for (const toolName of ['write', 'edit', 'bash', 'task', 'debug', 'unknown_probe_tool']) {
    const result = host.toolCall(toolName);
    assert.equal(result.block, true);
    assert.match(result.reason, /current workflow state/u);
  }
  const userBash = host.handlers.get('user_bash')?.({ command: 'echo x' }, host.ctx) as { result?: { cancelled?: boolean } };
  assert.equal(userBash.result?.cancelled, true);
  await host.command('plan', 'off');

  await host.command('auto', '');
  host.input('rpc');
  const auto = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  assert.match(String(auto.systemPrompt), /Workflow Auto routing/u);
  assert.match(String(auto.systemPrompt), /Available workflows:/u);
  assert.match(String(auto.systemPrompt), /investigation:read-only:Investigation:/u);
  assert.equal(String(auto.systemPrompt).includes('chat'), false);
  assert.equal(host.toolCall('write').block, true);
  assert.equal(host.toolCall('read'), undefined);
  assert.equal(host.toolCall('workflow'), undefined);

  await host.command('off', '');
  host.input('rpc');
  assert.equal(host.before(), undefined);
  assert.equal(host.toolCall('write'), undefined);
  assert.equal(host.handlers.get('user_bash')?.({ command: 'echo x' }, host.ctx), undefined);
});

test('[T04/N02] guarded research tools allow external Surf reads but reject local file/github and browser actions', async () => {
  const host = makeTestHost();
  host.start(true);
  await host.command('plan', 'on');
  host.input('rpc');
  assert.match(String((await host.before()).systemPrompt), /Workflow Plan/u);
  assert.equal(host.toolCall('surf_read'), undefined);
  assert.equal(host.toolCall('surf_oracle_status'), undefined);
  assert.equal(host.toolCall('surf_oracle_result'), undefined);
  assert.equal(host.toolCall('surf_oracle_ask'), undefined);
  assert.equal(host.toolCall('surf_oracle_ask', { prompt: 'research pi.dev/roam' }), undefined);
  for (const call of [
    ['surf_oracle_ask', { prompt: 'x', file: 'README.md' }],
    ['surf_oracle_ask', { prompt: 'x', github: true }],
    ['surf_tool', { tool: 'go', args: { url: 'https://example.com' } }],
    ['surf_click', undefined],
    ['surf_type', { text: 'x' }],
    ['surf_screenshot', undefined],
  ] as const) {
    const result = host.toolCall(call[0], call[1]);
    assert.equal(result?.block, true, `expected ${call[0]} to be blocked`);
  }
});

test('[T04] Plan command goal path is explicitly unavailable without starting a run', async () => {
  const host = makeTestHost();
  host.start(true);
  await host.command('plan', '分析仓库');
  assert.ok(host.notifications.some((message) => message.includes('PLAN_UNAVAILABLE')));
  await host.command('plan', 'on');
  assert.ok(host.notifications.some((message) => message.includes('plan: on')));
});

test('[T04] Plan prompt consumes single-use workflow use instead of leaking to next request', async () => {
  const host = makeTestHost();
  host.start(true);
  await host.command('plan', 'on');
  await host.command('use', 'feature');
  host.input('rpc', 'inspect only');
  const plan = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  assert.match(String(plan.systemPrompt), /Workflow Plan \(read-only\)/u);
  await host.command('plan', 'off');
  host.input('rpc', 'normal native request');
  assert.equal(host.before({ messageType: 'user', systemPrompt: 'BASE' }), undefined);
});

test('[T04] same-batch workflow select barrier blocks both sibling orders in Auto', async () => {
  for (const calls of [
    [{ name: 'workflow', arguments: { action: 'select', workflowId: 'feature' } }, { name: 'write' }],
    [{ name: 'write' }, { name: 'workflow', arguments: { action: 'select', workflowId: 'feature' } }],
  ]) {
    const host = makeTestHost();
    host.start(true);
    await host.command('auto', '');
    host.input('rpc');
    await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    host.messageEnd(calls);
    const blocked = host.toolCall('write');
    assert.equal(blocked.block, true);
    assert.match(blocked.reason, /same-batch workflow select barrier/u);
  }
});
