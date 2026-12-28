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
  const planSelect = await host.tool({ action: 'select', workflowId: 'investigation', goal: 'x' });
  assert.equal(planSelect.isError, true);
  assert.match(planSelect.content[0].text, /plan mode is read-only/u);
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
  assert.equal(host.toolCall('surf_oracle_ask')?.block, true);
  assert.equal(host.toolCall('surf_oracle_ask', { prompt: 'research pi.dev/roam' }), undefined);
  assert.equal(host.toolCall('research_read', { url: 'https://pi.dev/roam' }), undefined);
  for (const call of [
    ['surf_oracle_ask', { prompt: 'x', file: 'README.md' }],
    ['surf_oracle_ask', { prompt: 'x', github: true }],
    ['surf_oracle_ask', { prompt: 'x', bundlePath: '/etc/passwd' }],
    ['surf_oracle_ask', { prompt: 'x', unexpected: true }],
    ['research_read', { url: 'http://127.0.0.1:1' }],
    ['research_read', { url: 'http://169.254.169.254/' }],
    ['research_read', { url: 'file:///etc/passwd' }],
    ['surf_tool', { tool: 'go', args: { url: 'https://example.com' } }],
    ['surf_click', undefined],
    ['surf_type', { text: 'x' }],
    ['surf_screenshot', undefined],
  ] as const) {
    const result = host.toolCall(call[0], call[1]);
    assert.equal(result?.block, true, `expected ${call[0]} to be blocked`);
    if (call[0] === 'surf_oracle_ask' && (call[1] as Record<string, unknown>)?.bundlePath !== undefined) assert.match(String(result.reason), /does not allow field bundlePath/u);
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

test('[T04/N03] same-batch workflow select barrier blocks task/bash/debug/write in both sibling orders', async () => {
  for (const toolName of ['write', 'edit', 'bash', 'task', 'debug', 'unknown_side_effect']) {
    for (const calls of [
      [{ name: 'workflow', arguments: { action: 'select', workflowId: 'feature' } }, { name: toolName }],
      [{ name: toolName }, { name: 'workflow', arguments: { action: 'select', workflowId: 'feature' } }],
    ]) {
      const host = makeTestHost();
      host.start(true);
      await host.command('auto', '');
      host.input('rpc');
      await host.before({ messageType: 'user', systemPrompt: 'BASE' });
      host.messageEnd(calls);
      const blocked = host.toolCall(toolName);
      assert.equal(blocked.block, true, `expected ${toolName} to be blocked`);
      assert.match(blocked.reason, /same-batch workflow select barrier/u);
    }
  }
});


test('[H3/N01/N09] workflow tool is defaultInactive in Native and toggles without overwriting other extensions', async () => {
  const host = makeTestHost({ settings: { mode: 'native' } });
  assert.equal(host.toolDefaultInactive(), true);
  assert.equal(host.toolDefaultActive(), false);
  host.start(true);
  assert.equal(host.activeTools().includes('workflow'), false);
  await host.command('auto', '');
  assert.equal(host.activeTools().includes('workflow'), true);
  // Another extension changes active tools while Auto is active.
  await host.pi.setActiveTools?.([...host.activeTools(), 'other_extension_tool']);
  await host.command('off', '');
  assert.equal(host.activeTools().includes('workflow'), false);
  assert.equal(host.activeTools().includes('other_extension_tool'), true);
  await host.command('on', '');
  assert.equal(host.activeTools().includes('workflow'), true);
  assert.equal(host.activeTools().includes('other_extension_tool'), true);
});

test('[H3/Q06/Q10] Auto can explicitly fall back to Native for one request; same-batch write remains blocked', async () => {
  const host = makeTestHost({ settings: { mode: 'auto' } });
  host.start(true);
  host.input('rpc', 'ordinary question');
  await host.before();
  assert.equal(host.toolCall('write').block, true);
  host.messageEnd([{ name: 'workflow', arguments: { action: 'select', workflowId: 'native' } }, { name: 'write' }]);
  assert.equal(host.toolCall('write').block, true);
  host.messageEnd([]);
  const selected = await host.tool({ action: 'select', workflowId: 'native' });
  assert.equal(selected.isError ?? false, false);
  assert.match(selected.content[0].text, /"action":"native"/u);
  assert.equal(host.toolCall('write'), undefined);
  const laterManaged = await host.tool({ action: 'select', workflowId: 'investigation', goal: 'later select' });
  assert.equal(laterManaged.isError, true);
  assert.match(laterManaged.content[0].text, /native fallback is terminal/u);
  host.input('rpc', 'next task needs routing');
  assert.match(String((await host.before()).systemPrompt), /Workflow Auto routing/u);
  assert.equal(host.toolCall('write').block, true);
});

test('[H3/Q06] Auto native fallback allows polite read-only requests', async () => {
  for (const goal of ['ordinary question', 'Please explain this error', '请帮我解释这个错误', 'What is the difference between HTTP and HTTPS?', 'Compare foo, bar and baz', '请解释 A，B 的区别', '请说明并列结构']) {
    const host = makeTestHost({ settings: { mode: 'auto' } });
    host.start(true);
    host.input('rpc', goal);
    assert.match(String((await host.before({ messageType: 'user', systemPrompt: 'BASE' })).systemPrompt), /Workflow Auto routing/u);
    const selected = await host.tool({ action: 'select', workflowId: 'native' });
    assert.equal(selected.isError ?? false, false, `${goal}: ${String(selected.content?.[0]?.text ?? '')}`);
  }
});

test('[H3/P0-01] Auto native fallback is blocked for complex or write-intent goals', async () => {
  const host = makeTestHost({ settings: { mode: 'auto' } });
  host.start(true);
  host.input('rpc', '跨模块迁移认证系统，公开 API 兼容并关注并发安全');
  const routed = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  assert.match(String(routed.systemPrompt), /Workflow Auto routing/u);
  const native = await host.tool({ action: 'select', workflowId: 'native' });
  assert.equal(native.isError, true);
  assert.match(String(native.content[0].text), /native fallback blocked|managed workflow/iu);
  assert.equal(host.toolCall('write').block, true);
  assert.equal(host.toolCall('bash').block, true);
});

test('[H3/P0-01] Auto native fallback is blocked for simple write intent', async () => {
  const host = makeTestHost({ settings: { mode: 'auto' } });
  host.start(true);
  host.input('rpc', 'fix login bug in calc.js');
  await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  const native = await host.tool({ action: 'select', workflowId: 'native' });
  assert.equal(native.isError, true);
  assert.equal(host.toolCall('write').block, true);
});

test('[H3/N10] Pinned mismatch is blocked before write with no run or silent switch', async () => {
  const host = makeTestHost();
  host.start(true);
  await host.command('pin', 'feature');
  host.input('rpc', '写一篇文章介绍旅行');
  const mismatch = await host.before();
  assert.match(String(mismatch.systemPrompt), /Workflow pinned mismatch/u);
  assert.match(String(mismatch.systemPrompt), /workflow pin/u);
  assert.equal(host.toolCall('write').block, true);
  await host.command('pin', 'investigation');
  host.input('rpc', 'implement new feature');
  const readOnlyMismatch = await host.before();
  assert.match(String(readOnlyMismatch.systemPrompt), /pinned read-only workflow does not match code change intent/u);
});
