import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { makeTestHost } from '../e2e/host-helpers.ts';
import { WorkflowEngine } from '../../src/workflow/engine.ts';
import { compileVariant, validateWorkflowDefinition } from '../../src/workflow/schema.ts';
import { parseWorkflowYaml } from '../../src/workflow/yaml.ts';
import { captureGitBaseline } from '../../src/workflow/scope.ts';

function gitFixture(project: string): void {
  mkdirSync(project, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 'v320@example.test');
  git('config', 'user.name', 'V320');
  writeFileSync(path.join(project, 'README.md'), 'v320 baseline\n');
  git('add', '.');
  git('commit', '-q', '-m', 'base');
}

test('[v320-red N01/A01] Native 100 requests never create workflow runs or prompt injection', () => {
  const host = makeTestHost({ noUI: true });
  try {
    host.start(true, host.project);
    for (let index = 0; index < 100; index += 1) {
      host.input('rpc', `hello-${index}`);
      const event = host.before({ messageType: 'user', systemPrompt: 'BASE' });
      assert.equal(String(event?.systemPrompt ?? '').includes('Workflow'), false);
    }
    assert.equal(existsSync(path.join(host.agentDir, 'workflows', 'v3', 'runs')), false);
  } finally {
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }
});

test('[v320-red N02/A02] Managed research phase keeps native Bash and unknown extension capability', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'v320-red-capability-'));
  const project = path.join(root, 'project');
  gitFixture(project);
  const host = makeTestHost({
    noUI: true,
    settings: { preauthorizedScopes: [{ root: project, allowedPaths: ['README.md'], maxRisk: 'complex' }] },
  });
  try {
    host.start(true, project);
    await host.command('use', 'writing');
    host.input('rpc', '请研究并撰写文章，将 HTML 保存到 README.md');
    await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    const decision = host.toolCall('bash', { command: 'printf V320_OK' });
    assert.equal(decision, undefined, 'research must not blanket-block native Bash');
    const unknownDecision = host.toolCall('probe_unknown_tool', { value: 'v320' });
    assert.equal(unknownDecision, undefined, 'research must not block unknown extension tools');
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }
});

test('[v320-red N07/A06/A13] natural language file target selects project-file without explicit target', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'v320-red-target-'));
  const project = path.join(root, 'project');
  gitFixture(project);
  const host = makeTestHost({
    noUI: true,
    settings: { preauthorizedScopes: [{ root: project, allowedPaths: ['README.md'], maxRisk: 'complex' }] },
  });
  try {
    host.start(true, project);
    await host.command('use', 'writing');
    host.input('rpc', '请研究并撰写公众号文章，将 HTML 文件保存到 README.md');
    await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    const runsDir = path.join(host.agentDir, 'workflows', 'v3', 'runs');
    assert.equal(existsSync(runsDir), true, 'expected a run for use writing');
    const stateFiles = (await import('node:fs')).readdirSync(runsDir).map((id) => path.join(runsDir, id, 'state.json'));
    const state = JSON.parse(readFileSync(stateFiles[0]!, 'utf8')).state;
    assert.equal(state.target, 'project-file', `expected project-file target, got ${state.target}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }
});

test('[v320-red N06/A14] document project-file create works without Git or CHECK_MANIFEST_REQUIRED', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'v320-red-nongit-'));
  const project = path.join(root, 'project');
  const agentDir = path.join(root, 'agent');
  mkdirSync(project, { recursive: true });
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  const definition = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows/writing.yaml'), 'utf8')));
  try {
    const engine = new WorkflowEngine({ agentDir });
    const run = engine.create({
      sessionId: 'v320-nongit',
      goal: 'write article',
      loaded: { id: 'writing', definition: definition as never },
      risk: 'simple',
      target: 'project-file',
      root: project,
      allowedPaths: ['README.md'],
    });
    assert.equal(run.target, 'project-file');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('[v320-red N06/A18] non-Git baseline is representable instead of throwing', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'v320-red-scope-'));
  try {
    writeFileSync(path.join(root, 'article.html'), '<html></html>');
    const baseline = captureGitBaseline(root);
    assert.ok(baseline && typeof baseline.digest === 'string');
    assert.ok(baseline.changedPaths.includes('article.html'), 'non-Git files baseline must include scoped file');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('[v320-red N07/A16] run freezes epoch and revision identity and new epoch rejects stale evidence', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'v320-red-epoch-'));
  const project = path.join(root, 'project');
  const agentDir = path.join(root, 'agent');
  gitFixture(project);
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  const definition = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows/writing.yaml'), 'utf8')));
  try {
    const engine = new WorkflowEngine({ agentDir });
    const run = engine.create({
      sessionId: 'v320-epoch',
      goal: 'write response',
      loaded: { id: 'writing', definition: definition as never },
      risk: 'simple',
      target: 'response',
      root: project,
      allowedPaths: ['README.md'],
    });
    assert.equal((run as unknown as Record<string, unknown>).epoch, 1);
    assert.equal((run as unknown as Record<string, unknown>).revision, 1);
    run.approvals.push({ stageId: 'old', target: 'old', digest: 'a'.repeat(64), approvedAt: 1 });
    const revised = await engine.reviseGoal(run, { goal: 'write revised response' });
    assert.equal((revised.run as unknown as Record<string, unknown>).epoch, 2, 'goal revision must create new epoch');
    assert.equal((revised.run as unknown as Record<string, unknown>).revision, 2, 'goal revision must increment revision');
    assert.equal(revised.run.approvals.length, 0, 'old epoch approval cannot survive new epoch');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('[v320-red N04/A07/A14] writing has six effective risk×target branches with independent review and delivery verification', () => {
  const definition = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows/writing.yaml'), 'utf8')));
  const expected = {
    'simple/response': ['research', 'outline', 'draft', 'editorial-review', 'polish', 'verify', 'final-review', 'complete'],
    'simple/project-file': ['research', 'outline', 'draft', 'editorial-review', 'polish', 'deliver-file', 'verify', 'final-review', 'complete'],
    'standard/response': ['research', 'outline', 'outline-approval', 'draft', 'editorial-review', 'polish', 'verify', 'final-review', 'complete'],
    'standard/project-file': ['research', 'outline', 'outline-approval', 'draft', 'editorial-review', 'polish', 'deliver-file', 'verify', 'final-review', 'complete'],
    'complex/response': ['research', 'outline', 'outline-approval', 'draft', 'editorial-review', 'spec', 'spec-review', 'spec-approval', 'polish', 'verify', 'final-review', 'complete'],
    'complex/project-file': ['research', 'outline', 'outline-approval', 'draft', 'editorial-review', 'spec', 'spec-review', 'spec-approval', 'plan', 'plan-review', 'plan-approval', 'polish', 'deliver-file', 'verify', 'final-review', 'complete'],
  } as const;
  for (const risk of ['simple', 'standard', 'complex'] as const) {
    for (const target of ['response', 'project-file'] as const) {
      const compiled = compileVariant(definition, risk, target);
      const ids = compiled.stages.map((stage) => stage.id);
      assert.deepEqual(ids, expected[`${risk}/${target}`], `${risk}/${target} exact stage ids`);
      assert.ok(compiled.stages.some((stage) => stage.kind === 'review'), `${risk}/${target} requires independent review`);
      if (target === 'project-file') assert.ok(compiled.stages.some((stage) => stage.kind === 'task-loop'), `${risk}/${target} delivery task-loop`);
    }
  }
});

test('[v320-red N04/A07] optional ui.icon accepts semantic keys and rejects unknown fields', () => {
  const yaml = `version: 3
id: icon-probe
name: Icon Probe
description: ui.icon contract probe
ui: { icon: pen }
execution: managed
access: read-only
delivery: report
risk: { minimum: complex }
variants:
  complex:
    strategy: readonly
    requires: []
    stages:
      - { id: draft, kind: agent, agent: main, task: draft, output: { id: report, type: report } }
      - { id: done, kind: complete }
`;
  const definition = validateWorkflowDefinition(parseWorkflowYaml(yaml));
  const ui = (definition as unknown as { ui?: { icon?: string } }).ui;
  assert.equal(ui?.icon, 'pen');
  assert.throws(() => validateWorkflowDefinition(parseWorkflowYaml(yaml.replace('icon: pen', 'icon: unknown'))), /icon/u);
});

test('[v320-red N04/A07] review.inputs accepts prior artifacts and rejects forward references', () => {
  const base = `version: 3
id: review-inputs
name: Review Inputs
description: review.inputs contract probe
execution: managed
access: read-only
delivery: report
risk: { minimum: complex }
variants:
  complex:
    strategy: readonly
    requires: []
    stages:
      - { id: draft, kind: agent, agent: main, task: draft, output: { id: report, type: report } }
      - { id: review, kind: review, agent: reviewer, target: report, inputs: [report] }
      - { id: done, kind: complete }
`;
  assert.doesNotThrow(() => validateWorkflowDefinition(parseWorkflowYaml(base)));
  const forward = base.replace('inputs: [report]', 'inputs: [future]').replace(
    '      - { id: done, kind: complete }',
    '      - { id: more, kind: agent, agent: main, task: more, output: { id: future, type: report } }\n      - { id: done, kind: complete }',
  );
  assert.throws(() => validateWorkflowDefinition(parseWorkflowYaml(forward)), /inputs/u);
});
