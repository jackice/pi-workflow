import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestHost } from './host-helpers.ts';

const translate = `version: 3\nid: translate\nname: Translate\ndescription: custom translate\nexecution: direct\naccess: read-only\nagent: main\ninstructions: |\n  TRANSLATE_CUSTOM_8421\n  翻译文本。\n`;

test('[T03] custom direct use/pin/defaultDirectId and Auto select proposal are one-request scoped', async () => {
  const host = makeTestHost({ workflows: { 'translate.yaml': translate } });
  host.start(true);
  host.input('rpc');
  assert.ok(String(host.before().systemPrompt).includes('直接回答用户'));
  await host.command('use', 'translate');
  host.input('rpc');
  assert.ok(String(host.before().systemPrompt).includes('TRANSLATE_CUSTOM_8421'));
  host.input('rpc');
  assert.equal(String(host.before().systemPrompt).includes('TRANSLATE_CUSTOM_8421'), false);
  await host.command('pin', 'translate');
  host.input('rpc');
  assert.ok(String(host.before().systemPrompt).includes('TRANSLATE_CUSTOM_8421'));
  await host.command('unpin', '');
  host.input('rpc');
  assert.ok(String(host.before().systemPrompt).includes('直接回答用户'));
  // Auto tool select applies to next real request once, then returns Chat.
  host.input('rpc');
  const selectResult = await host.tool({ action: 'select', workflowId: 'translate', goal: 'translate hello' });
  assert.equal(selectResult.isError ?? false, false);
  host.input('rpc');
  assert.ok(String(host.before().systemPrompt).includes('TRANSLATE_CUSTOM_8421'));
  host.input('rpc');
  assert.ok(String(host.before().systemPrompt).includes('直接回答用户'));
  // custom message never consumes pending selection/instructions.
  await host.command('use', 'translate');
  host.input('rpc');
  assert.equal(host.before({ messageType: 'custom', systemPrompt: 'BASE' }), undefined);
  host.input('rpc');
  assert.ok(String(host.before().systemPrompt).includes('TRANSLATE_CUSTOM_8421'));
});

test('[T03] defaultDirectId settings selects custom direct by default', async () => {
  const host = makeTestHost({ settings: { defaultDirectId: 'translate' }, workflows: { 'translate.yaml': translate } });
  host.start(true);
  host.input('rpc');
  assert.ok(String(host.before().systemPrompt).includes('TRANSLATE_CUSTOM_8421'));
});
