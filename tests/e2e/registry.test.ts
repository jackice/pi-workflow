import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { makeTestHost } from './host-helpers.ts';

const probe = `version: 3
id: project-probe
name: Project Probe
description: PROJECT_OVERRIDE_77
execution: managed
access: read-only
delivery: report
risk: { minimum: simple }
variants:
  simple:
    strategy: readonly
    requires: []
    stages:
      - { id: analysis, kind: agent, agent: main, task: PROJECT_TASK_77, output: { id: report, type: report } }
      - { id: done, kind: complete }
  standard:
    strategy: readonly
    requires: []
    stages:
      - { id: analysis, kind: agent, agent: main, task: PROJECT_TASK_STD, output: { id: report, type: report } }
      - { id: done, kind: complete }
  complex:
    strategy: readonly
    requires: []
    stages:
      - { id: analysis, kind: agent, agent: main, task: PROJECT_TASK_COMPLEX, output: { id: report, type: report } }
      - { id: done, kind: complete }
`;

test('[T02/T04] project workflow override requires trust + opt-in and reload re-reads settings', async () => {
  const host = makeTestHost();
  const projectWorkflows = path.join(host.project, '.pi', 'workflows');
  mkdirSync(projectWorkflows, { recursive: true });
  writeFileSync(path.join(projectWorkflows, 'project-probe.yaml'), probe.replace('PROJECT_TASK_77', 'PROJECT_OVERRIDE_77'));
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ projectRoots: [host.project] }));
  host.start(false);
  await host.command('doctor', '');
  let doctor = host.notifications.at(-1)!;
  assert.equal(doctor.includes('project-probe'), false);

  host.start(true);
  await host.command('doctor', '');
  doctor = host.notifications.at(-1)!;
  assert.ok(doctor.includes('project-probe'));

  host.start(false);
  await host.command('doctor', '');
  doctor = host.notifications.at(-1)!;
  assert.equal(doctor.includes('project-probe'), false);

  const project2 = path.join(path.dirname(host.project), 'project2');
  mkdirSync(path.join(project2, '.pi', 'workflows'), { recursive: true });
  writeFileSync(path.join(project2, '.pi', 'workflows', 'project-probe.yaml'), probe.replace('PROJECT_TASK_77', 'PROJECT2_OVERRIDE_88'));
  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ projectRoots: [host.project, project2] }));
  host.start(true, project2);
  await host.command('doctor', '');
  doctor = host.notifications.at(-1)!;
  assert.ok(doctor.includes('project-probe'));

  writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({ projectRoots: [] }));
  await host.command('reload', '');
  host.start(true);
  await host.command('doctor', '');
  doctor = host.notifications.at(-1)!;
  assert.equal(doctor.includes('project-probe'), false);
});
