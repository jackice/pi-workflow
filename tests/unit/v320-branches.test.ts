import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadWorkflowDirectory, loadWorkflowFile } from '../../src/workflow/loader.ts';
import { parseWorkflowYaml } from '../../src/workflow/yaml.ts';
import { compileVariant, digestWorkflowDefinition, missingWorkflowRoles, rolesUsedByDefinition, validateWorkflowDefinition, WORKFLOW_ICONS } from '../../src/workflow/schema.ts';
import { buildRegistrySnapshot } from '../../src/workflow/registry.ts';
import { WorkflowEngine, type ReviewerPort } from '../../src/workflow/engine.ts';
import { renderDefaultWorkflows } from '../../scripts/generate-default-yaml.mjs';
import { makeTestHost } from '../e2e/host-helpers.ts';

const workflows = path.resolve('workflows');
const expectedIcons: Record<string, string> = {
  feature: 'code', 'bug-fix': 'bug', refactoring: 'branch', performance: 'gauge',
  investigation: 'search', review: 'shield', writing: 'pen',
};

test('[v320-H2 A07/H2-4] all 7 built-in YAML match generator source and validate every variant', () => {
  const rendered = renderDefaultWorkflows();
  assert.deepEqual([...rendered.keys()].sort(), Object.keys(expectedIcons).sort());
  for (const [id, yaml] of rendered) assert.equal(readFileSync(path.join(workflows, `${id}.yaml`), 'utf8'), yaml, `${id}.yaml out of sync with generator`);
  const loaded = loadWorkflowDirectory(workflows);
  assert.deepEqual(loaded.diagnostics, []);
  assert.equal(loaded.definitions.length, 7);
  for (const entry of loaded.definitions) {
    const definition = entry.definition;
    assert.equal(definition.ui?.icon, expectedIcons[entry.id], `${entry.id} icon`);
    for (const risk of ['simple', 'standard', 'complex'] as const) {
      assert.ok(definition.variants[risk], `${entry.id}/${risk} missing`);
      const compiled = compileVariant(definition, risk, definition.delivery === 'document' ? 'project-file' : undefined);
      assert.ok(compiled.stages.length > 0);
      assert.equal(compiled.definition, definition);
      assert.equal(digestWorkflowDefinition(definition), entry.definitionDigest);
    }
  }
});

test('[v320-H2 A07/ADR-0002] writing exposes six effective risk×target paths with exact stage IDs and inputs', () => {
  const writing = loadWorkflowFile(path.join(workflows, 'writing.yaml')).definition!.definition;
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
      const compiled = compileVariant(writing, risk, target);
      assert.deepEqual(compiled.stages.map((stage) => stage.id), expected[`${risk}/${target}`], `${risk}/${target}`);
      assert.equal(compiled.effectiveStrategy, target === 'response' ? 'readonly' : 'inline', `${risk}/${target} strategy`);
      const editorial = compiled.stages.find((stage) => stage.id === 'editorial-review');
      assert.ok(editorial && editorial.kind === 'review' && editorial.agent === 'reviewer');
      assert.deepEqual(editorial.inputs, ['research', 'outline']);
      assert.ok(compiled.stages.some((stage) => stage.kind === 'review'));
      assert.ok(compiled.stages.some((stage) => stage.id === 'verify'));
      assert.equal(compiled.stages.at(-1)?.id, 'complete');
    }
  }
});

test('[v320-H2 H2-1/H2-2] schema accepts all icons/default, prior review.inputs, and rejects invalid definitions', () => {
  const base = `version: 3
id: schema-probe
name: Schema Probe
description: schema probe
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
      - { id: complete, kind: complete }
`;
  for (const icon of WORKFLOW_ICONS) {
    const def = validateWorkflowDefinition(parseWorkflowYaml(base.replace('description: schema probe', `ui: { icon: ${icon} }\ndescription: schema probe`)));
    assert.equal(def.ui?.icon, icon);
  }
  const noUi = validateWorkflowDefinition(parseWorkflowYaml(base));
  assert.equal(noUi.ui, undefined);
  const defaultUi = validateWorkflowDefinition(parseWorkflowYaml(base.replace('description: schema probe', 'ui: {}\ndescription: schema probe')));
  assert.equal(defaultUi.ui?.icon, 'workflow');
  assert.throws(() => validateWorkflowDefinition(parseWorkflowYaml(base.replace('description: schema probe', 'ui: { icon: nope }\ndescription: schema probe'))), /icon/u);
  assert.throws(() => validateWorkflowDefinition(parseWorkflowYaml(base.replace('description: schema probe', 'ui: { icon: pen, color: red }\ndescription: schema probe'))), /unknown field color/u);
  assert.throws(() => validateWorkflowDefinition(parseWorkflowYaml(base.replace('description: schema probe', 'ui: pen\ndescription: schema probe'))), /object required/u);
  // duplicate stage id / missing complete / invalid strategy / risk downgrade / budget / unknown kind
  assert.throws(() => validateWorkflowDefinition(parseWorkflowYaml(base.replace('id: review, kind: review', 'id: draft, kind: review'))), /duplicate stage id/u);
  assert.throws(() => validateWorkflowDefinition(parseWorkflowYaml(base.replace('      - { id: complete, kind: complete }\n', ''))), /complete/u);
  assert.throws(() => validateWorkflowDefinition(parseWorkflowYaml(base.replaceAll('strategy: readonly', 'strategy: nope'))), /strategy/u);
  assert.throws(() => validateWorkflowDefinition(parseWorkflowYaml(base.replace('strategy: readonly', 'strategy: readonly').replace('risk: { minimum: complex }', 'risk: { minimum: simple }'))), /missing required variant/u);
  assert.throws(() => validateWorkflowDefinition(parseWorkflowYaml(base.replace('requires: []', 'requires: []\n    budget: { maxDelegations: 99, maxRepairRounds: 0, maxParallel: 1 }'))), /maxDelegations/u);
  assert.throws(() => validateWorkflowDefinition(parseWorkflowYaml(base.replace('kind: review', 'kind: magic'))), /unknown stage kind/u);
  // review.inputs forward/dangling/conditional removed
  assert.throws(() => validateWorkflowDefinition(parseWorkflowYaml(base.replace('inputs: [report]', 'inputs: [future]'))), /inputs.*unknown or forward/u);
  const filtered = `version: 3
id: filtered-input
name: Filtered Input
description: filtered input
execution: managed
access: write
delivery: document
targets: [response, project-file]
risk: { minimum: simple }
variants:
  simple:
    strategy: inline
    requires: []
    stages:
      - { id: file-only, kind: agent, agent: main, task: x, output: { id: file-doc, type: document }, when: project-output }
      - { id: draft, kind: agent, agent: main, task: draft, output: { id: draft, type: document } }
      - { id: review, kind: review, agent: reviewer, target: draft, inputs: [file-doc] }
      - { id: complete, kind: complete }
  standard:
    strategy: inline
    requires: []
    stages:
      - { id: draft, kind: agent, agent: main, task: draft, output: { id: draft, type: document } }
      - { id: complete, kind: complete }
  complex:
    strategy: readonly
    requires: []
    stages:
      - { id: draft, kind: agent, agent: main, task: draft, output: { id: draft, type: document } }
      - { id: review, kind: review, agent: reviewer, target: draft }
      - { id: complete, kind: complete }
`;
  assert.throws(() => validateWorkflowDefinition(parseWorkflowYaml(filtered)), /unavailable after target filter/u);
});

test('[v320-H2 H2-2/H2-5] old valid v3 definitions remain readable; custom document/report workflows use roles without TS changes', () => {
  const legacy = loadWorkflowFile(path.join(path.resolve('tests/fixtures/v320'), 'custom-report.yaml'));
  assert.equal(legacy.diagnostic, undefined);
  assert.equal(legacy.definition?.definition.ui?.icon, 'search');
  assert.deepEqual(legacy.definition?.definition.variants.simple?.stages.map((stage) => stage.id), ['analysis', 'independent-review', 'complete']);
  const documentDef = loadWorkflowFile(path.join(path.resolve('tests/fixtures/v320'), 'custom-document.yaml'));
  assert.equal(documentDef.diagnostic, undefined);
  assert.equal(documentDef.definition?.definition.ui?.icon, 'pen');
  assert.equal(compileVariant(documentDef.definition!.definition, 'complex', 'response').effectiveStrategy, 'readonly');
  assert.deepEqual(rolesUsedByDefinition(documentDef.definition!.definition), ['custom-reviewer', 'custom-writer']);
  assert.deepEqual(missingWorkflowRoles(documentDef.definition!.definition, ['custom-writer']), ['custom-reviewer']);
  assert.deepEqual(missingWorkflowRoles(documentDef.definition!.definition, ['custom-writer', 'custom-reviewer']), []);
  // 无 ui 的旧有效 v3 schema 仍可读
  const legacySource = `version: 3
id: legacy-report
name: Legacy Report
description: legacy no ui
execution: managed
access: read-only
delivery: report
risk: { minimum: complex }
variants:
  complex:
    strategy: readonly
    requires: []
    stages:
      - { id: analysis, kind: agent, agent: main, task: analyze, output: { id: report, type: report } }
      - { id: done, kind: complete }
`;
  const parsed = validateWorkflowDefinition(parseWorkflowYaml(legacySource));
  assert.equal(parsed.ui, undefined);
  assert.equal(compileVariant(parsed, 'complex').stages.length, 2);
});

test('[v320-H2 H2-2] writing published requirements cannot drop independent review; review.inputs reaches reviewer and binds packageDigest', async () => {
  const writingRaw = parseWorkflowYaml(readFileSync(path.join(workflows, 'writing.yaml'), 'utf8')) as { variants: Record<string, { requires: string[] }> };
  const dropped = structuredClone(writingRaw);
  dropped.variants.simple!.requires = [];
  assert.throws(() => validateWorkflowDefinition(dropped), /published requirement independent-review cannot be dropped/u);
  const probeYaml = `version: 3
id: review-inputs-probe
name: Review Inputs Probe
description: review inputs runtime probe
execution: managed
access: read-only
delivery: report
risk: { minimum: complex }
variants:
  complex:
    strategy: readonly
    requires: []
    stages:
      - { id: analysis, kind: agent, agent: main, task: analyze, output: { id: report, type: report } }
      - { id: review, kind: review, agent: reviewer, target: report, inputs: [report] }
      - { id: complete, kind: complete }
`;
  const definition = validateWorkflowDefinition(parseWorkflowYaml(probeYaml));
  const root = mkdtempSync(path.join(tmpdir(), 'v320-h2-review-inputs-'));
  const project = path.join(root, 'project');
  const agentDir = path.join(root, 'agent');
  mkdirSync(project, { recursive: true });
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'h2@example.test'); git('config', 'user.name', 'H2');
  writeFileSync(path.join(project, 'README.md'), 'h2\n');
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  try {
    const seen: Array<{ inputs?: readonly { id: string; digest: string; content: unknown }[]; packageDigest: string }> = [];
    const reviewer: ReviewerPort = {
      async review(input) {
        seen.push({ ...(input.inputs === undefined ? {} : { inputs: input.inputs }), packageDigest: input.packageDigest });
        return { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: ['report'], reviewedPackageDigest: input.packageDigest }, attempt: { runId: 'rv', attemptId: `a-${seen.length}` }, fresh: true };
      },
    };
    const engine = new WorkflowEngine({ agentDir, reviewer });
    const runOne = engine.create({ sessionId: 's', goal: 'review inputs', loaded: { id: 'review-inputs-probe', definition }, risk: 'complex', root: project, allowedPaths: ['README.md'] });
    let result = await engine.advance(runOne);
    result = await engine.submit(result.run, { content: { body: 'body A', coverage: ['README.md'], evidenceRefs: ['README.md'] } });
    assert.equal(result.action, 'awaiting-delivery', result.run.blockReason);
    const sealedOne = engine.recordResponseDelivery(result.run.id, { text: 'body A', messageRef: 'test-delivery', delivered: true });
    assert.equal(sealedOne?.status, 'completed');
    const runTwo = engine.create({ sessionId: 's', goal: 'review inputs 2', loaded: { id: 'review-inputs-probe', definition }, risk: 'complex', root: project, allowedPaths: ['README.md'] });
    let second = await engine.advance(runTwo);
    second = await engine.submit(second.run, { content: { body: 'body B', coverage: ['README.md'], evidenceRefs: ['README.md'] } });
    assert.equal(second.action, 'awaiting-delivery', second.run.blockReason);
    const sealedTwo = engine.recordResponseDelivery(second.run.id, { text: 'body B', messageRef: 'test-delivery', delivered: true });
    assert.equal(sealedTwo?.status, 'completed');
    assert.equal(seen.length, 2);
    assert.equal(seen[0]!.inputs?.[0]?.id, 'report');
    assert.equal(typeof seen[0]!.inputs?.[0]?.digest, 'string');
    assert.notEqual(seen[0]!.packageDigest, seen[1]!.packageDigest, 'input content must bind review packageDigest');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('[v320-H2 A08/H2-3] registry catalog exposes icon, definition digest is stable, and hot edit does not mutate snapshot', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'v320-h2-registry-'));
  const global = path.join(root, 'global');
  mkdirSync(global, { recursive: true });
  const source = readFileSync(path.join(path.resolve('tests/fixtures/v320'), 'custom-report.yaml'), 'utf8');
  writeFileSync(path.join(global, 'custom-report.yaml'), source);
  try {
    const snapshot = buildRegistrySnapshot({ layers: [{ source: 'global', directory: global }], revision: 1 });
    assert.equal(snapshot.diagnostics.length, 0);
    const loaded = snapshot.get('custom-report')!;
    assert.equal(loaded.definition.ui?.icon, 'search');
    assert.equal(loaded.definitionDigest, digestWorkflowDefinition(loaded.definition));
    assert.equal(snapshot.catalog().find((entry) => entry.id === 'custom-report')?.icon, 'search');
    assert.equal(snapshot.catalog().find((entry) => entry.id === 'custom-report')?.id, 'custom-report');
    const beforeDigest = snapshot.digest;
    writeFileSync(path.join(global, 'custom-report.yaml'), source.replace('description: Custom report workflow using custom researcher and reviewer roles', 'description: changed'));
    assert.equal(snapshot.get('custom-report')?.definition.description, 'Custom report workflow using custom researcher and reviewer roles');
    assert.equal(snapshot.digest, beforeDigest);
    const reloaded = buildRegistrySnapshot({ layers: [{ source: 'global', directory: global }], revision: 2 });
    assert.equal(reloaded.get('custom-report')?.definition.description, 'changed');
    assert.notEqual(reloaded.digest, beforeDigest);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('[v320-H2 A04/H2-5] Host activation reports missing declared role and starts nothing; present role activates custom workflow', async () => {
  const reportYaml = readFileSync(path.resolve('tests/fixtures/v320/custom-report.yaml'), 'utf8');
  const project = mkdtempSync(path.join(tmpdir(), 'v320-h2-roles-'));
  const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 'h2@example.test');
  git('config', 'user.name', 'H2');
  writeFileSync(path.join(project, 'README.md'), 'h2\n');
  git('add', '.');
  git('commit', '-q', '-m', 'fixture');
  try {
    const missingHost = makeTestHost({
      workflows: { 'custom-report.yaml': reportYaml },
      settings: { preauthorizedScopes: [{ root: project, allowedPaths: ['README.md'], maxRisk: 'complex' }] },
      deps: { roleRegistry: ['custom-researcher'] },
    });
    try {
      missingHost.start(true, project);
      await missingHost.command('use', 'custom-report');
      missingHost.input('rpc', 'investigate');
      const result = await missingHost.before({ messageType: 'user', systemPrompt: 'BASE' });
      assert.match(String(result.systemPrompt), /ROLE_UNAVAILABLE:custom-reviewer/u);
      assert.equal(missingHost.notifications.some((message) => message.includes('ROLE_UNAVAILABLE')) || String(result.systemPrompt).includes('ROLE_UNAVAILABLE'), true);
      assert.equal(readFileSync(path.join(project, 'README.md'), 'utf8'), 'h2\n');
    } finally {
      rmSync(path.dirname(missingHost.agentDir), { recursive: true, force: true });
    }
    const noRegistryHost = makeTestHost({
      workflows: { 'custom-report.yaml': reportYaml },
      settings: { preauthorizedScopes: [{ root: project, allowedPaths: ['README.md'], maxRisk: 'complex' }] },
      deps: { roleRegistry: undefined },
    });
    try {
      noRegistryHost.start(true, project);
      await noRegistryHost.command('use', 'custom-report');
      noRegistryHost.input('rpc', 'investigate without registry');
      const result = await noRegistryHost.before({ messageType: 'user', systemPrompt: 'BASE' });
      assert.match(String(result.systemPrompt), /ROLE_REGISTRY_UNAVAILABLE/u);
      assert.equal(noRegistryHost.notifications.some((message) => /ROLE_REGISTRY_UNAVAILABLE/u.test(message)), false);
    } finally {
      rmSync(path.dirname(noRegistryHost.agentDir), { recursive: true, force: true });
    }
    const okHost = makeTestHost({
      workflows: { 'custom-report.yaml': reportYaml },
      settings: { preauthorizedScopes: [{ root: project, allowedPaths: ['README.md'], maxRisk: 'complex' }] },
      deps: { roleRegistry: ['custom-researcher', 'custom-reviewer'] },
    });
    try {
      okHost.start(true, project);
      await okHost.command('use', 'custom-report');
      okHost.input('rpc', 'investigate');
      const result = await okHost.before({ messageType: 'user', systemPrompt: 'BASE' });
      assert.match(String(result.systemPrompt), /Workflow: custom-report/u);
      assert.equal(okHost.notifications.some((message) => /ROLE_UNAVAILABLE/u.test(message)), false);
    } finally {
      rmSync(path.dirname(okHost.agentDir), { recursive: true, force: true });
    }
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});
