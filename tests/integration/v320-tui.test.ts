import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { makeTestHost } from '../e2e/host-helpers.ts';
import { WorkflowUiController } from '../../src/workflow/ui/controller.ts';

interface CapturedUi {
  widgets: Array<{ key: string; content: unknown; options?: unknown }>;
  statuses: Array<{ key: string; text: string | undefined }>;
  overlays: Array<{ rendered: string[]; doneResult: unknown }>;
}

function captureUi(host: ReturnType<typeof makeTestHost>): CapturedUi {
  const captured: CapturedUi = { widgets: [], statuses: [], overlays: [] };
  host.ctx.mode = 'tui';
  host.ctx.ui = {
    notify(message: string) { host.notifications.push(message); },
    setStatus(key: string, text: string | undefined) { captured.statuses.push({ key, text }); },
    setWidget(key: string, content: unknown, options?: unknown) { captured.widgets.push({ key, content, options }); },
    async custom<T>(factory: (tui: unknown, theme: unknown, keybindings: unknown, done: (result: T) => void) => any): Promise<T> {
      let doneResult: unknown;
      const component = factory({ requestRender() {} }, { fg: (_token: string, text: string) => text, bold: (text: string) => text }, {}, (result: T) => { doneResult = result; });
      const rendered = component.render(120, 30) as string[];
      captured.overlays.push({ rendered, doneResult });
      // Escape twice closes the overlay; Enter never approves.
      component.handleInput('\x1b');
      component.handleInput('\x1b');
      doneResult = doneResult ?? 'closed';
      captured.overlays[captured.overlays.length - 1]!.doneResult = doneResult;
      component.dispose?.();
      return doneResult as T;
    },
  };
  return captured;
}

function widgetLines(captured: CapturedUi, width: number): string[] {
  const last = captured.widgets.at(-1);
  if (last === undefined || last.content === undefined) return [];
  if (Array.isArray(last.content)) return last.content as string[];
  if (typeof last.content === 'function') {
    const component = (last.content as (tui: unknown, theme: unknown) => { render(width: number): string[] })({ requestRender() {} }, { fg: (_token: string, text: string) => text, bold: (text: string) => text });
    return component.render(width);
  }
  return [];
}

test('[H7-TUI] Native zero rows, pending one line, active widget lifecycle and terminal clear', async () => {
  const host = makeTestHost({ settings: { preauthorizedScopes: [{ root: '/REPLACED', allowedPaths: ['README.md'], maxRisk: 'complex' }], mode: 'native' } });
  // makeTestHost writes settings before root known; rewrite with actual project root.
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ mode: 'native', preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md'], maxRisk: 'complex' }] }, null, 2));
  writeFileSync(path.join(host.project, 'README.md'), '# demo\n');
  const captured = captureUi(host);
  host.start(true);

  assert.deepEqual(widgetLines(captured, 120), []);
  assert.equal(captured.statuses.at(-1)?.text, undefined);

  await host.command('use', 'investigation');
  const pending = widgetLines(captured, 80);
  assert.equal(pending.length, 1);
  assert.match(pending[0] ?? '', /Investigation · Next request/u);

  host.input('rpc', 'investigate the README claims');
  await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  const active = widgetLines(captured, 120);
  assert.ok(active.length >= 2 && active.length <= 3, JSON.stringify(active));
  assert.match(active[0] ?? '', /Investigation/u);
  assert.equal(captured.statuses.some((entry) => entry.key === 'workflow' && entry.text !== undefined), false, 'no duplicate statusLine with widget');

  await host.command('show', '');
  assert.equal(captured.overlays.length, 1);
  const shown = captured.overlays[0]!.rendered.join('\n');
  assert.match(shown, /Workflow \/ Investigation|History \/ Investigation/u);
  assert.equal(captured.overlays[0]!.doneResult, 'closed');

  await host.command('history', '');
  assert.equal(captured.overlays.length, 2);
  assert.match(captured.overlays[1]!.rendered.join('\n'), /History \/ Investigation|In progress/u);

  await host.command('cancel', 'requested by user');
  assert.equal(widgetLines(captured, 120).length, 0);
  assert.equal(host.notifications.filter((message) => message.startsWith('Cancelled ·')).length, 1);
  assert.equal(host.notifications.filter((message) => message.includes('cancelled run=')).length, 0, 'single user-facing terminal notification');
  assert.equal(host.notifications.some((message) => /usage: \/workflow|Error:/u.test(message)), false, 'cancel success must not fall through to usage error');

  // terminal run 后再次 use 仍显示 pending Use 行
  await host.command('use', 'investigation');
  const repending = widgetLines(captured, 80);
  assert.equal(repending.length, 1);
  assert.match(repending[0] ?? '', /Investigation · Next request/u);
  host.input('rpc', 'investigate once more');
  await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  const activeAgain = widgetLines(captured, 120);
  assert.ok(activeAgain.length >= 2 && activeAgain.length <= 3);
  await host.command('cancel', 'done');

  // Headless / RPC show and history print pure projection text and never block.
  host.ctx.mode = 'rpc';
  host.ctx.ui = { notify(message: string) { host.notifications.push(message); }, setStatus() {} };
  await host.command('show', '');
  assert.match(host.notifications.at(-1) ?? '', /Workflow Investigation · rev 1 · Cancelled/u);
  await host.command('history', '');
  assert.match(host.notifications.at(-1) ?? '', /History \/ Investigation/u);
  await host.command('show', 'run-does-not-exist');
  assert.match(host.notifications.at(-1) ?? '', /No active workflow\./u);
});

test('[H7-TUI] show overlay keys stay read-only and Enter never approves', async () => {
  const host = makeTestHost();
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ mode: 'native', preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md'], maxRisk: 'complex' }] }, null, 2));
  writeFileSync(path.join(host.project, 'README.md'), '# demo\n');
  const captured = captureUi(host);
  host.start(true);
  await host.command('use', 'investigation');
  host.input('rpc', 'investigate the README claims');
  await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  // Replace custom factory to drive key navigation explicitly.
  let approvals = 0;
  host.ctx.ui = {
    notify(message: string) { host.notifications.push(message); },
    setStatus() {},
    setWidget() {},
    async custom<T>(factory: (tui: unknown, theme: unknown, keybindings: unknown, done: (result: T) => void) => any): Promise<T> {
      let result: unknown;
      const component = factory({ requestRender() {} }, { fg: (_t: string, text: string) => text, bold: (text: string) => text }, {}, (value: T) => { result = value; });
      const flow = (component as any).controller;
      component.render(120, 30);
      component.handleInput('j');
      component.handleInput('\r');
      component.handleInput('?');
      component.handleInput('\x1b');
      component.handleInput('\x1b');
      approvals += 1;
      component.dispose?.();
      return (result ?? 'closed') as T;
    },
  };
  await host.command('show', '');
  assert.equal(approvals, 1);
  assert.equal(host.notifications.some((message) => /approve|approved/u.test(message)), false);
  void captured;
});

test('[H7-TUI] controller attach/detach is leak-free across 100 open-close and session switches', () => {
  const controller = new WorkflowUiController(undefined, { coalesceMs: 10 });
  let subscribeCount = 0;
  let unsubscribeCount = 0;
  const events = { on(_event: string, _handler: (data: unknown) => unknown) { subscribeCount += 1; return () => { unsubscribeCount += 1; }; } };
  for (let index = 0; index < 100; index += 1) {
    controller.open('flow');
    controller.attach(events);
    controller.close();
    controller.detach();
  }
  assert.equal(subscribeCount, 100);
  assert.equal(unsubscribeCount, 100);
  assert.equal(controller.state.open, false);
});


test('[H7-TUI/P1] pinned workflow returns to Pinned pending HUD after terminal while terminal+pending use stays visible', async () => {
  const host = makeTestHost();
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ mode: 'native', preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md'], maxRisk: 'complex' }] }, null, 2));
  writeFileSync(path.join(host.project, 'README.md'), '# demo\n');
  const captured = captureUi(host);
  host.start(true);
  await host.command('pin', 'investigation');
  const pinnedPending = widgetLines(captured, 80);
  assert.equal(pinnedPending.length, 1);
  assert.match(pinnedPending[0] ?? '', /Investigation · Pinned/u);
  host.input('rpc', 'investigate pinned run');
  await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  assert.ok(widgetLines(captured, 120).some((line) => line.includes('Investigation')));
  await host.command('cancel', 'done');
  const afterCancel = widgetLines(captured, 80);
  assert.equal(afterCancel.length, 1);
  assert.match(afterCancel[0] ?? '', /Investigation · Pinned/u);
  // terminal emitProjection + pendingUse: use 下一次请求仍显示 pending 行
  await host.command('unpin', '');
  await host.command('use', 'investigation');
  const afterUse = widgetLines(captured, 80);
  assert.match(afterUse[0] ?? '', /Investigation · Next request/u);
  host.input('rpc', 'investigate pending after terminal');
  await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  assert.ok(widgetLines(captured, 120).some((line) => line.includes('Investigation')));
});
