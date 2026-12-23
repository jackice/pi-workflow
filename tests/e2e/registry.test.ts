import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { makeTestHost } from './host-helpers.ts';

const override = (id: string, instruction: string) => `version: 3\nid: ${id}\nname: ${id}\ndescription: override\nexecution: direct\naccess: read-only\nagent: main\ninstructions: |\n  ${instruction}\n`;

test('[T02/T04] project workflow override requires trust + opt-in and reload re-reads settings', async () => {
  const host = makeTestHost();
  const projectWorkflows = path.join(host.project, '.pi', 'workflows');
  mkdirSync(projectWorkflows, { recursive: true });
  writeFileSync(path.join(projectWorkflows, 'chat.yaml'), override('chat', 'PROJECT_CHAT_OVERRIDE_77'));
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ projectRoots: [host.project] }));
  host.start(false);
  host.input('rpc');
  const untrusted = host.before();
  assert.equal(String(untrusted.systemPrompt).includes('PROJECT_CHAT_OVERRIDE_77'), false);
  host.start(true);
  host.input('rpc');
  const trusted = host.before();
  assert.equal(String(trusted.systemPrompt).includes('PROJECT_CHAT_OVERRIDE_77'), true);
  // 移除 opt-in 后 reload 必须不再继承项目覆盖。
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ projectRoots: [] }));
  await host.command('reload', '');
  host.input('rpc');
  const revoked = host.before();
  assert.equal(String(revoked.systemPrompt).includes('PROJECT_CHAT_OVERRIDE_77'), false);
  await host.command('doctor', '');
  const doctor = host.notifications.find((message) => message.includes('diagnostics') && message.includes('revision'));
  assert.ok(doctor);
});
