import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestHost } from './host-helpers.ts';

test('[T04] Direct/idle guard blocks side effects, off restores native, custom message does not inject', async () => {
  const host = makeTestHost();
  host.start(true);
  host.input('rpc');
  const injected = host.before();
  assert.ok(String(injected.systemPrompt).includes('直接回答用户'));
  assert.ok(String(injected.systemPrompt).includes('Available workflows:'));
  assert.ok(String(injected.systemPrompt).includes('chat:direct:read-only:Chat:'));
  for (const toolName of ['write', 'edit', 'bash', 'task', 'debug', 'unknown_probe_tool']) {
    const result = host.toolCall(toolName);
    assert.equal(result.block, true);
    assert.match(result.reason, /not allowed in idle\/Direct state/);
  }
  assert.equal(host.toolCall('read'), undefined);
  assert.equal(host.toolCall('workflow'), undefined);
  const userBash = host.handlers.get('user_bash')?.({ command: 'echo x' }, host.ctx) as { result?: { cancelled?: boolean } };
  assert.equal(userBash.result?.cancelled, true);
  await host.command('off', '');
  host.input('rpc');
  assert.equal(host.before(), undefined);
  assert.equal(host.toolCall('write'), undefined);
  assert.equal(host.handlers.get('user_bash')?.({ command: 'echo x' }, host.ctx), undefined);
  await host.command('on', '');
  host.input('rpc');
  assert.ok(host.toolCall('write').block === true);
});

test('[T04] verified Surf research tools are allowed while browser actions and local file oracle access remain blocked', async () => {
  const host = makeTestHost();
  host.start(true);
  host.input('rpc');
  assert.ok(String(host.before().systemPrompt).includes('直接回答用户'));
  assert.equal(host.toolCall('surf_read'), undefined);
  assert.equal(host.toolCall('surf_oracle_status'), undefined);
  assert.equal(host.toolCall('surf_oracle_result'), undefined);
  assert.equal(host.toolCall('surf_oracle_ask'), undefined);
  assert.equal(host.handlers.get('tool_call')?.({ toolName: 'surf_oracle_ask', input: { prompt: 'research pi.dev/roam' } }, host.ctx), undefined);
  for (const call of [
    { toolName: 'surf_oracle_ask', input: { prompt: 'x', file: 'README.md' } },
    { toolName: 'surf_oracle_ask', input: { prompt: 'x', github: true } },
    { toolName: 'surf_tool', input: { tool: 'go', args: { url: 'https://example.com' } } },
    { toolName: 'surf_click' },
    { toolName: 'surf_type', input: { text: 'x' } },
    { toolName: 'surf_screenshot' },
  ]) {
    const result = host.handlers.get('tool_call')?.(call, host.ctx) as { block?: boolean; reason?: string } | undefined;
    assert.equal(result?.block, true, `expected ${call.toolName} to be blocked`);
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
  host.input('rpc', 'normal chat');
  const next = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  const nextPrompt = String(next.systemPrompt);
  assert.match(nextPrompt, /Workflow: chat \(auto\)/u);
  assert.doesNotMatch(nextPrompt, /Workflow: feature/u);
});

test('[T04] same-batch workflow select barrier blocks both sibling orders via message_end preflight', async () => {
  for (const calls of [
    [{ name: 'workflow', arguments: { action: 'select', workflowId: 'feature' } }, { name: 'write' }],
    [{ name: 'write' }, { name: 'workflow', arguments: { action: 'select', workflowId: 'feature' } }],
  ]) {
    const host = makeTestHost();
    host.start(true);
    host.input('rpc');
    host.messageEnd(calls);
    const blocked = host.toolCall('write');
    assert.equal(blocked.block, true);
    assert.match(blocked.reason, /same-batch workflow select barrier/);
  }
});
