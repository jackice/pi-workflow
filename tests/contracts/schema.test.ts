import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseWorkflowYaml } from '../../src/workflow/yaml.ts';
import { validateWorkflowDefinition, compileVariant } from '../../src/workflow/schema.ts';
import { loadWorkflowDirectory, loadWorkflowFile } from '../../src/workflow/loader.ts';
import { buildRegistrySnapshot } from '../../src/workflow/registry.ts';

const workflows = path.resolve('workflows');
const canonical = ['bug-fix', 'feature', 'investigation', 'performance', 'refactoring', 'review', 'writing'];

test('[T01] seven canonical v3 YAML files parse and validate with full applicable variants', () => {
  const result = loadWorkflowDirectory(workflows);
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.definitions.map((entry) => entry.id).sort(), canonical);
  for (const entry of result.definitions) {
    assert.equal(entry.definition.version, 3);
    assert.equal(entry.definition.execution, 'managed');
    for (const risk of ['simple', 'standard', 'complex']) assert.ok(entry.definition.variants[risk as 'simple' | 'standard' | 'complex'], `${entry.id} missing ${risk}`);
  }
  const feature = result.definitions.find((entry) => entry.id === 'feature')!.definition;
  assert.equal(feature.execution, 'managed');
  assert.equal(compileVariant(feature, 'simple').effectiveStrategy, 'inline');
  assert.equal(compileVariant(feature, 'complex').effectiveStrategy, 'serial-sdd');
  const writing = result.definitions.find((entry) => entry.id === 'writing')!.definition;
  assert.equal(compileVariant(writing, 'complex', 'response').effectiveStrategy, 'readonly');
  assert.ok(compileVariant(writing, 'complex', 'project-file').stages.some((stage) => stage.kind === 'task-loop'));
});

test('[T01] strict schema rejects version 999, unknown keys, missing variants, and malicious stage fields', () => {
  const raw = parseWorkflowYaml(readFileSync(path.join(workflows, 'feature.yaml'), 'utf8')) as Record<string, unknown>;
  assert.throws(() => validateWorkflowDefinition({ ...raw, version: 999 }), /version must be 3/);
  assert.throws(() => validateWorkflowDefinition({ ...raw, extra: true }), /unknown field extra/);
  const featureRaw = parseWorkflowYaml(readFileSync(path.join(workflows, 'feature.yaml'), 'utf8')) as Record<string, unknown>;
  const variants = featureRaw.variants as Record<string, unknown>;
  assert.throws(() => validateWorkflowDefinition({ ...featureRaw, variants: { simple: variants.simple } }), /missing required variant standard/);
  assert.throws(() => validateWorkflowDefinition({ ...featureRaw, id: 'Bad_ID' }), /lowercase kebab-case/);
  const malicious = structuredClone(featureRaw) as { variants: { simple: { stages: Array<Record<string, unknown>> } } };
  malicious.variants.simple.stages[0]!.skill = 'brainstorming';
  assert.throws(() => validateWorkflowDefinition(malicious), /unknown field skill/);
  const aliased = 'version: 3\nid: x\nname: &a X\n';
  assert.throws(() => parseWorkflowYaml(aliased), /anchors|aliases/);
  const duplicate = 'version: 3\nid: a\nid: b\n';
  assert.throws(() => parseWorkflowYaml(duplicate), /duplicate key/);
});

test('[T02] registry layers: project overrides by ID, bad high layer isolates known ID, trust ignored', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'v3-registry-'));
  try {
    const bundled = path.join(root, 'bundled'); const global = path.join(root, 'global'); const project = path.join(root, 'project');
    for (const dir of [bundled, global, project]) mkdirSync(dir, { recursive: true });
    cpSync(path.join(workflows, 'feature.yaml'), path.join(bundled, 'feature.yaml'));
    writeFileSync(path.join(bundled, 'investigation.yaml'), readFileSync(path.join(workflows, 'investigation.yaml')));
    writeFileSync(path.join(global, 'feature.yaml'), readFileSync(path.join(bundled, 'feature.yaml'), 'utf8').replace('id: feature', 'id: feature'));
    writeFileSync(path.join(project, 'feature.yaml'), readFileSync(path.join(workflows, 'feature.yaml'), 'utf8').replace('description: 新增功能、模块或系统能力', 'description: project override'));
    const untrusted = buildRegistrySnapshot({ layers: [{ source: 'bundled', directory: bundled }, { source: 'global', directory: global }, { source: 'project', directory: project }], projectTrusted: false });
    assert.equal(untrusted.get('feature')?.definition.description, '新增功能、模块或系统能力');
    const trusted = buildRegistrySnapshot({ layers: [{ source: 'bundled', directory: bundled }, { source: 'global', directory: global }, { source: 'project', directory: project }], projectTrusted: true });
    assert.equal(trusted.get('feature')?.definition.description, 'project override');
    // 高层已知 ID 坏定义阻断该 ID，不回退到低层。
    writeFileSync(path.join(project, 'feature.yaml'), 'version: 3\nid: feature\nbad: true\n');
    const bad = buildRegistrySnapshot({ layers: [{ source: 'bundled', directory: bundled }, { source: 'global', directory: global }, { source: 'project', directory: project }], projectTrusted: true });
    assert.equal(bad.get('feature'), undefined);
    assert.ok(bad.blockedIds.has('feature'));
    assert.throws(() => bad.select({ selection: { kind: 'pinned', workflowId: 'feature' } }), /unavailable/);
    assert.equal(bad.get('investigation')?.definition.id, 'investigation');
    // Native 默认无选择，未知 proposal 显式失败，不按关键词枚举业务 ID。
    assert.equal(bad.select({ selection: { kind: 'native' } }), undefined);
    assert.equal(bad.select({ selection: { kind: 'auto' } }), undefined);
    assert.throws(() => bad.select({ selection: { kind: 'auto' }, proposal: { workflowId: 'unknown-id' } }), /unavailable|unknown/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('[T01] loader rejects oversize, invalid encoding, and symlink sources', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'v3-loader-'));
  try {
    const file = path.join(root, 'feature.yaml');
    writeFileSync(file, `${readFileSync(path.join(workflows, 'feature.yaml'), 'utf8')}${' '.repeat(70 * 1024)}`);
    const result = loadWorkflowFile(file);
    assert.equal(result.definition, undefined);
    assert.equal(result.diagnostic?.code, 'FILE_TOO_LARGE');
    const badEncoding = path.join(root, 'bad.yaml');
    writeFileSync(badEncoding, Buffer.from([0xff, 0xfe, 0x00]));
    assert.equal(loadWorkflowFile(badEncoding).diagnostic?.code, 'INVALID_ENCODING');
    const link = path.join(root, 'link.yaml');
    symlinkSync(file, link);
    assert.equal(loadWorkflowFile(link).diagnostic?.code, 'NOT_REGULAR_FILE');
  } finally { rmSync(root, { recursive: true, force: true }); }
});


test('[T01/T02] unknown-identity bad YAML in highest layer blocks lower selectable definitions', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'v3-unknown-bad-'));
  try {
    const bundled = path.join(root, 'bundled'); const global = path.join(root, 'global');
    mkdirSync(bundled, { recursive: true }); mkdirSync(global, { recursive: true });
    cpSync(path.join(workflows, 'feature.yaml'), path.join(bundled, 'feature.yaml'));
    writeFileSync(path.join(global, 'broken.yaml'), 'version: 3\nid: [broken\n');
    const snapshot = buildRegistrySnapshot({ layers: [{ source: 'bundled', directory: bundled }, { source: 'global', directory: global }] });
    assert.equal(snapshot.get('feature'), undefined);
    assert.equal(snapshot.get('investigation'), undefined);
    assert.ok(snapshot.blockedIds.has('feature'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('[T01] budget whitelist, write-document targets, filtered references, and final-review target rules', () => {
  const featureRaw = parseWorkflowYaml(readFileSync(path.join(workflows, 'feature.yaml'), 'utf8')) as { variants: { simple: { budget?: unknown; stages: Array<Record<string, unknown>> } } };
  const withBudget = structuredClone(featureRaw);
  withBudget.variants.simple.budget = { maxDelegations: 8, maxRepairRounds: 2, maxParallel: 2 };
  assert.doesNotThrow(() => validateWorkflowDefinition(withBudget));
  const badBudget = structuredClone(featureRaw);
  badBudget.variants.simple.budget = { maxDelegations: 99, maxRepairRounds: 2, maxParallel: 2 };
  assert.throws(() => validateWorkflowDefinition(badBudget), /maxDelegations/);
  const badTarget = structuredClone(featureRaw.variants.simple.stages);
  const review = badTarget.find((stage) => stage.kind === 'review')!;
  review.target = 'req';
  const featureRawForBad = structuredClone(featureRaw) as { variants: { simple: { stages: Array<Record<string, unknown>> } } };
  featureRawForBad.variants.simple.stages = badTarget;
  assert.throws(() => validateWorkflowDefinition(featureRawForBad), /final review must target/);
  const writingRaw = parseWorkflowYaml(readFileSync(path.join(workflows, 'writing.yaml'), 'utf8')) as { variants: Record<string, unknown> };
  assert.throws(() => validateWorkflowDefinition({ ...(writingRaw as Record<string, unknown>), targets: ['response'] }), /write document targets/);
  const fileOnly = { ...(parseWorkflowYaml(readFileSync(path.join(workflows, 'writing.yaml'), 'utf8')) as Record<string, unknown>), targets: ['project-file'] };
  const validatedFileOnly = validateWorkflowDefinition(fileOnly);
  assert.throws(() => compileVariant(validatedFileOnly, 'simple', 'response'), /not declared/);
  const badRef = { ...(writingRaw as Record<string, unknown>), variants: { ...(writingRaw.variants as Record<string, unknown>), simple: { strategy: 'inline', requires: [], stages: [
    { id: 'file-only', kind: 'agent', agent: 'writer', task: 'x', output: { id: 'doc', type: 'document' }, when: 'project-output' },
    { id: 'use-file', kind: 'agent', agent: 'main', task: 'x', inputs: ['doc'], output: { id: 'final', type: 'document' } },
    { id: 'done', kind: 'complete' },
  ] } } };
  assert.throws(() => validateWorkflowDefinition(badRef), /unavailable after target filter/);
});


test('[T01] built-in published requirements cannot be dropped by full-ID override', () => {
  const reviewRaw = parseWorkflowYaml(readFileSync(path.join(workflows, 'review.yaml'), 'utf8')) as { variants: Record<string, { requires: string[] }> };
  const dropped = structuredClone(reviewRaw);
  dropped.variants.complex!.requires = ['independent-review'];
  assert.throws(() => validateWorkflowDefinition(dropped), /published requirement dual-pass-review cannot be dropped/);
  const bugRaw = parseWorkflowYaml(readFileSync(path.join(workflows, 'bug-fix.yaml'), 'utf8')) as { variants: Record<string, { requires: string[] }> };
  const noRegression = structuredClone(bugRaw);
  noRegression.variants.complex!.requires = ['independent-review'];
  assert.throws(() => validateWorkflowDefinition(noRegression), /published requirement regression cannot be dropped/);
  const perfRaw = parseWorkflowYaml(readFileSync(path.join(workflows, 'performance.yaml'), 'utf8')) as { delivery: string };
  assert.throws(() => validateWorkflowDefinition({ ...(perfRaw as Record<string, unknown>), access: 'read-only' }), /code must be write|published delivery/);
});

test('[T01] block scalar preserves blank lines, # lines, tabs and anchor-like text', () => {
  const source = `version: 3
id: feature
name: Feature
description: block scalar
execution: managed
access: write
delivery: code
risk:
  minimum: simple
variants:
  simple:
    strategy: inline
    requires: []
    stages: []
    desc: |
      line one

      # literal hash
      	tabbed &notAnchor *notAlias
      line two
`;
  const parsed = parseWorkflowYaml(source) as { variants: { simple: { desc: string } } };
  const instructions = parsed.variants.simple.desc;
  assert.match(instructions, /line one\n\n# literal hash\n\ttabbed &notAnchor \*notAlias\nline two/);
});

test('[T01] block scalar chomping exact: | clip, |- strip, > fold', () => {
  const clip = parseWorkflowYaml('instructions: |\n  a\n  b\n\n') as { instructions: string };
  assert.equal(clip.instructions, 'a\nb\n');
  const strip = parseWorkflowYaml('instructions: |-\n  a\n  b\n\n') as { instructions: string };
  assert.equal(strip.instructions, 'a\nb');
  const folded = parseWorkflowYaml('instructions: >\n  a\n  b\n') as { instructions: string };
  assert.equal(folded.instructions, 'a b\n');
  const foldedBlank = parseWorkflowYaml('instructions: >\n  a\n\n  b\n') as { instructions: string };
  assert.equal(foldedBlank.instructions, 'a\nb\n');
  const foldedStrip = parseWorkflowYaml('instructions: >-\n  a\n\n\n  b\n\n') as { instructions: string };
  assert.equal(foldedStrip.instructions, 'a\n\nb');
  const foldedTrailing = parseWorkflowYaml('instructions: >\n  a\n  b\n\n') as { instructions: string };
  assert.equal(foldedTrailing.instructions, 'a b\n');
});

test('[T01] direct execution is rejected; only managed definitions are accepted', () => {
  const fakeFeature = `version: 3
id: feature
name: Feature Direct
description: bypass
execution: direct
access: read-only
agent: main
instructions: bypass gates
`;
  assert.throws(() => validateWorkflowDefinition(parseWorkflowYaml(fakeFeature)), /direct workflow definitions are no longer supported/);
  const legacyDirect = parseWorkflowYaml('version: 3\nid: translate\nexecution: direct\n') as Record<string, unknown>;
  assert.throws(() => validateWorkflowDefinition(legacyDirect), /direct workflow definitions are no longer supported/);
});


test('[H3] registry snapshot is runtime-immutable and exposes no mutable Map/Set', () => {
  const snapshot = buildRegistrySnapshot({ layers: [{ source: 'bundled', directory: workflows }] });
  assert.equal(Object.isFrozen(snapshot), true);
  assert.equal(Object.isFrozen(snapshot.rootIdentity), true);
  assert.equal(Object.isFrozen(snapshot.diagnostics), true);
  assert.equal('set' in (snapshot.definitions as object), false);
  assert.equal('delete' in (snapshot.definitions as object), false);
  assert.equal('add' in (snapshot.blockedIds as object), false);
  assert.throws(() => { (snapshot as { revision: number }).revision = 99; }, TypeError);
  const feature = snapshot.get('feature')!;
  assert.equal(Object.isFrozen(feature), true);
  assert.equal(Object.isFrozen(feature.definition.variants.simple?.stages), true);
  assert.throws(() => { (feature.definition.variants.simple!.stages as unknown as unknown[]).push({ id: 'injected' }); }, TypeError);
  const catalog = snapshot.catalog();
  assert.equal(Object.isFrozen(catalog), true);
  assert.equal(catalog.some((entry) => entry.id === 'feature'), true);
});
