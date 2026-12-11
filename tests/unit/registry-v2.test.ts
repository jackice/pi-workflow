import assert from 'node:assert/strict';
import test from 'node:test';
import { CHAT_DIRECT, WorkflowRegistryV2, autoWorkflowId, bugFixFixture, TRANSLATE_DIRECT } from '../../src/registry/v2.ts';

test('[H2-06] registry v2 keeps direct and managed definitions in one catalog', () => {
  const registry = new WorkflowRegistryV2({ managed: [bugFixFixture()] });
  assert.deepEqual(registry.catalog().map((entry) => `${entry.kind}:${entry.id}`), ['managed:bug-fix', 'direct:chat', 'direct:translate']);
  assert.equal(registry.revision, 4);
  assert.match(registry.digest, /^[0-9a-f]{64}$/u);
  assert.equal(registry.select({ selection: { kind: 'explicit', workflowId: 'chat' } }).kind, 'direct');
  assert.equal(registry.select({ selection: { kind: 'pinned', workflowId: 'bug-fix' } }).kind, 'managed');
});

test('[H2-06] auto selection is deterministic and chat is the fallback', () => {
  assert.equal(autoWorkflowId('hello, explain this API'), 'chat');
  assert.equal(autoWorkflowId('修复登录失败的 bug'), 'bug-fix');
  assert.equal(autoWorkflowId('fix the broken parser'), 'bug-fix');
  assert.equal(autoWorkflowId('build a CLI argument parser'), 'feature');
  assert.equal(autoWorkflowId('实现一个导出 CSV 的功能'), 'feature');
  assert.equal(autoWorkflowId('新增用户登录功能'), 'feature');
  assert.equal(autoWorkflowId('translate this paragraph into Chinese'), 'translate');
  assert.equal(autoWorkflowId('翻译这段文字'), 'translate');
  const registry = new WorkflowRegistryV2({ managed: [bugFixFixture()] });
  const chat = registry.select({ selection: { kind: 'auto' }, goal: 'hello' });
  assert.equal(chat.kind, 'direct');
  assert.equal(chat.kind === 'direct' ? chat.definition.id : '', 'chat');
  const bug = registry.select({ selection: { kind: 'auto' }, goal: 'fix broken parser' });
  assert.equal(bug.kind, 'managed');
  assert.equal(bug.kind === 'managed' ? bug.definition.playbook.id : '', 'bug-fix-simple');
  const pinned = registry.select({ selection: { kind: 'pinned', workflowId: 'chat' }, goal: 'fix broken parser' });
  assert.equal(pinned.kind, 'direct');
});

test('[H2-06] registry rejects unknown/duplicate and direct overrides are whole replacements', () => {
  const registry = new WorkflowRegistryV2({ managed: [bugFixFixture()] });
  assert.throws(() => registry.add(CHAT_DIRECT), /already registered/);
  assert.throws(() => registry.select({ selection: { kind: 'pinned', workflowId: 'missing' } }), /unknown workflow/);
  registry.replace({ ...TRANSLATE_DIRECT, instructions: 'custom translation instructions' });
  const replaced = registry.get('translate');
  assert.equal(replaced?.kind === 'direct' ? replaced.instructions : '', 'custom translation instructions');
});

test('[V09] ordinary questions with fix/error do not auto-activate Bug Fix', () => {
  assert.equal(autoWorkflowId('how do I fix my sleep schedule?'), 'chat');
  assert.equal(autoWorkflowId('fix my sleep schedule'), 'chat');
  assert.equal(autoWorkflowId('what does this error mean?'), 'chat');
  assert.equal(autoWorkflowId('repair the building roof'), 'chat');
  assert.equal(autoWorkflowId('address the capital budget'), 'chat');
  assert.equal(autoWorkflowId('resolve the latest test failure'), 'bug-fix');
  assert.equal(autoWorkflowId('fix the broken parser'), 'bug-fix');
  assert.equal(autoWorkflowId('build a CLI argument parser'), 'feature');
  assert.equal(autoWorkflowId('实现一个导出 CSV 的功能'), 'feature');
  assert.equal(autoWorkflowId('新增用户登录功能'), 'feature');
  assert.equal(autoWorkflowId('修复解析错误'), 'bug-fix');
});

test('[H4-05] auto router selects the six non-chat managed families', () => {
  assert.equal(autoWorkflowId('implement a new feature for export'), 'feature');
  assert.equal(autoWorkflowId('refactor the parser module'), 'refactoring');
  assert.equal(autoWorkflowId('optimize performance and benchmark latency'), 'performance');
  assert.equal(autoWorkflowId('write a README document'), 'writing');
  assert.equal(autoWorkflowId('investigate the root cause'), 'investigation');
  assert.equal(autoWorkflowId('review this changeset'), 'review');
});
