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

test('[T03/T18] extension input clears stale request; steer/followUp do not create/inject new requests', async () => {
  const host = makeTestHost({ workflows: { 'translate.yaml': translate } });
  host.start(true);
  host.input('rpc');
  await host.command('use', 'translate');
  host.input('extension', 'from extension');
  assert.equal(host.before(), undefined);
  host.input('rpc');
  assert.ok(String(host.before().systemPrompt).includes('TRANSLATE_CUSTOM_8421'));
  host.input('rpc');
  host.input('rpc', 'steer input', 'steer');
  assert.equal(host.before(), undefined);
  host.input('rpc');
  const follow = host.input as typeof host.input;
  void follow;
  host.input('rpc', 'follow input', 'followUp');
  assert.equal(host.before(), undefined);
  host.input('rpc');
  assert.ok(String(host.before().systemPrompt).includes('直接回答用户'));
});

test('[T03] duplicate/queued same request is deduped; system-like extension/steer cannot authorize', async () => {
  const host = makeTestHost({ workflows: { 'translate.yaml': translate } });
  host.start(true);
  host.input('rpc', 'hello', undefined, true);
  const first = host.before();
  assert.ok(String(first.systemPrompt).includes('直接回答用户'));
  // same leaf/text duplicate arrives while already consumed -> ignored, no new injection/consumption.
  host.input('rpc', 'hello', undefined, true);
  assert.equal(host.before(), undefined);
  // queued/extension source clears current request and cannot consume pending use.
  await host.command('use', 'translate');
  host.input('extension', 'queued');
  assert.equal(host.before(), undefined);
  host.input('rpc', 'next', undefined, true);
  assert.ok(String(host.before().systemPrompt).includes('TRANSLATE_CUSTOM_8421'));
});

test('[T03/V18] duplicate input does not clear active valid request (before first start and old duplicate while newer active)', async () => {
  const host = makeTestHost();
  host.start(true);
  host.input('rpc', 'one', undefined, true, 'leaf-0');
  host.input('rpc', 'one', undefined, true, 'leaf-0');
  const first = host.before();
  assert.ok(String(first.systemPrompt).includes('直接回答用户'));
  host.input('rpc', 'two');
  host.input('rpc', 'one', undefined, true, 'leaf-0');
  const second = host.before();
  assert.ok(String(second.systemPrompt).includes('直接回答用户'));
});
