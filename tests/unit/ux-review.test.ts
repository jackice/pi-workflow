import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { startRun } from '../../src/core/reducer.ts';
import { gamePlaybook } from '../fixtures/playbooks.ts';
import { createWorkflowUiModel } from '../../src/integrations/ui-model.ts';

const agentDir = process.env.PI_CODING_AGENT_DIR ?? path.join(homedir(), '.pi', 'agent');
const piUiEntry = path.join(agentDir, 'npm', 'node_modules', '@jackice', 'pi-ui', 'dist', 'index.js');
const skip = !existsSync(piUiEntry);

async function piUi() {
  return await import(pathToFileURL(piUiEntry).href) as {
    StatusLine: new (theme: unknown, props: Record<string, unknown>) => { render(width: number): readonly string[] };
    TodoView: new (theme: unknown, props: Record<string, unknown>) => { render(width: number): readonly string[] };
    plainTheme(): unknown;
    displayWidth(text: string): number;
  };
}

function run() {
  return startRun({ id: 'ux', sessionId: 'ux', goal: 'goal', mode: 'coding', risk: 'standard', playbook: gamePlaybook }).run;
}

test('[H5-04] workflow status renders safely at 40/64/80/120/240 columns', { skip }, async () => {
  const ui = await piUi();
  const model = createWorkflowUiModel({ run: run() });
  assert.equal(model.status.key, 'workflow');
  assert.match(model.status.text, /coding\/standard/);
  for (const width of [40, 64, 80, 120, 240]) {
    const line = new ui.StatusLine(ui.plainTheme(), { icon: '▶', title: model.status.text }).render(width)[0] as string;
    assert.equal(ui.displayWidth(line) <= width, true, `${width}: overflow`);
    assert.equal(line.includes('\n'), false);
    assert.equal(line.trim().length > 0, true);
  }
});

test('[H5-04] Todo HUD reuses pi-ui TodoView at multiple widths without duplicate cards', { skip }, async () => {
  const ui = await piUi();
  const model = createWorkflowUiModel({
    run: run(),
    todo: {
      phases: [{ id: 'p1', name: 'Phase', tasks: [
        { id: 't1', content: '完成实现', status: 'completed' },
        { id: 't2', content: '运行验证', status: 'in_progress' },
      ] }],
      currentTaskId: 't2',
    },
  });
  assert.deepEqual(model.cards, []);
  assert.equal(model.todo?.mode, 'serial');
  for (const width of [40, 80, 120]) {
    const lines = new ui.TodoView(ui.plainTheme(), { model: model.todo }).render(width);
    assert.ok(lines.length > 0);
    for (const line of lines) assert.equal(ui.displayWidth(line) <= width, true, `${width}: overflow`);
  }
});

test('[H5-04] UX information hierarchy is explicit: one status, optional Todo, no fake facts', { skip }, async () => {
  const model = createWorkflowUiModel({ run: run() });
  assert.deepEqual(Object.keys(model).sort(), ['cards', 'status']);
  assert.equal(model.status.key, 'workflow');
  assert.equal(model.cards.length, 0);
  const withBlocked = createWorkflowUiModel({ run: { ...run(), status: 'blocked', blockReason: 'G3:fail' } });
  assert.match(withBlocked.status.text, /blocked/);
  assert.match(withBlocked.status.text, /G3:fail/);
});
