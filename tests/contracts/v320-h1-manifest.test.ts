import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

interface ManifestArtifact { file: string; bytes: number; sha256: string }
interface ManifestRequirement { status: string; phase?: string; evidence: string[] }
interface ManifestCommand { id: string; command: string; status: string; log: string | null; selfCheck?: boolean; note?: string }
interface Manifest {
  schema: string;
  artifacts: ManifestArtifact[];
  commands: ManifestCommand[];
  excludedSelfReferential?: Array<{ file: string; reason: string }>;
  requirements: Record<string, Record<string, ManifestRequirement>>;
  visual: { fixtureCount: number; snapCount: number; styleCount: number; tokens: string; review: string; status: string };
  races: { status: string; detail: string };
}

const manifest = JSON.parse(readFileSync(path.resolve('docs/v320/h1-evidence-manifest.json'), 'utf8')) as Manifest;

test('[v320-h1 H1-5] evidence manifest hashes all artifacts and required requirements are fully mapped', () => {
  assert.equal(manifest.schema, 'pi-workflow/v320-h1-evidence-manifest@1');
  assert.ok(manifest.artifacts.length >= 50);
  for (const artifact of manifest.artifacts) {
    const file = path.resolve(artifact.file);
    assert.equal(existsSync(file), true, `missing artifact ${artifact.file}`);
    const bytes = readFileSync(file);
    assert.equal(bytes.length, artifact.bytes, `size mismatch ${artifact.file}`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), artifact.sha256, `hash mismatch ${artifact.file}`);
  }
  for (let index = 1; index <= 6; index += 1) assert.ok(manifest.requirements.H1?.[`H1-${index}`]?.evidence.length, `H1-${index}`);
  const artifactFiles = new Set(manifest.artifacts.map((entry) => entry.file));
  const excluded = new Set((manifest.excludedSelfReferential ?? []).map((entry) => entry.file));
  assert.ok(excluded.has('docs/v320/h1-evidence/regression.log'), 'regression log must be explicitly excluded self-referential');
  assert.ok(excluded.has('docs/v320/h1-evidence/manifest.log'), 'manifest log must be explicitly excluded self-referential');
  for (const [group, entries] of Object.entries(manifest.requirements)) {
    for (const [id, entry] of Object.entries(entries)) {
      for (const evidence of entry.evidence) {
        assert.equal(existsSync(path.resolve(evidence)), true, `${group}/${id} missing evidence ${evidence}`);
        assert.equal(artifactFiles.has(evidence) || excluded.has(evidence), true, `${group}/${id} evidence not hashed/excluded: ${evidence}`);
      }
    }
  }
  const contract = readFileSync(path.resolve('docs/v320/contract.md'), 'utf8');
  for (let index = 1; index <= 28; index += 1) {
    const id = `A${String(index).padStart(2, '0')}`;
    const entry = manifest.requirements.A?.[id];
    assert.ok(entry && entry.evidence.length > 0 && entry.status.length > 0, id);
    const row = contract.match(new RegExp(`\\|\\s*${id}\\s*\\|[^\\n]*\\|\\s*([^|\\n]+?)\\s*\\|`, 'u'));
    assert.ok(row?.[1], `contract missing A phase row ${id}`);
    const phase = row[1]!.trim();
    assert.equal(entry.phase, phase, `${id} manifest phase must match contract`);
    assert.equal(entry.status, `FROZEN_FOR_${phase}`, `${id} manifest status`);
    for (const evidence of entry.evidence) assert.equal(existsSync(path.resolve(evidence)), true, `${id} evidence ${evidence}`);
  }
  for (let index = 1; index <= 15; index += 1) {
    const id = `UI${String(index).padStart(2, '0')}`;
    const entry = manifest.requirements.UI?.[id];
    assert.ok(entry && entry.evidence.length > 0 && entry.status.length > 0, id);
    for (const evidence of entry.evidence) assert.equal(existsSync(path.resolve(evidence)), true, `${id} evidence ${evidence}`);
  }
  assert.equal(existsSync(path.resolve('docs/v320/h1-rereview.md')), true);
  assert.equal(existsSync(path.resolve(manifest.visual.tokens)), true);
  assert.equal(manifest.visual.fixtureCount, 15);
  assert.equal(manifest.visual.snapCount, 26);
  assert.equal(manifest.visual.styleCount, 26);
  assert.match(manifest.races.status, /H0_REAL_EVIDENCE_AND_H1_CONTRACT_FROZEN/u);
  assert.match(manifest.visual.status, /FROZEN_SNAPSHOTS/u);
});

test('[v320-h1 H1-5] recorded command logs match manifest status and no pass log has failures', () => {
  const byId = new Map(manifest.commands.map((entry) => [entry.id, entry]));
  assert.equal(byId.size, manifest.commands.length);
  for (const command of manifest.commands) {
    if (command.status === 'PASS' && command.log === null) {
      assert.equal(command.selfCheck, true, `${command.id} null log must be explicit selfCheck`);
      assert.ok(typeof command.note === 'string' && command.note.length > 0, `${command.id} selfCheck note`);
      continue;
    }
    assert.ok(typeof command.log === 'string', `${command.id} missing log path`);
    const logPath = path.resolve(command.log as string);
    assert.equal(existsSync(logPath), true, `missing log ${command.log}`);
    const text = readFileSync(logPath, 'utf8');
    if (command.status === 'PASS') {
      if (command.id === 'h1-typecheck') {
        assert.equal(/error TS\d+/u.test(text), false, `${command.id} has TS errors`);
      } else {
        assert.match(text, /ℹ fail 0/u, `${command.id} must have fail 0`);
        assert.match(text, /ℹ pass [1-9]\d*/u, `${command.id} must have passing tests`);
      }
    } else if (command.status === 'RED_BASELINE') {
      assert.match(text, /ℹ pass 1/u);
      assert.match(text, /ℹ fail 8/u);
    } else {
      assert.fail(`unknown command status ${command.status}`);
    }
  }
  for (const id of ['h1-contract', 'h1-fixtures', 'h1-simple-baseline', 'h1-complex-baseline', 'h1-goal-baseline', 'h1-guard-baseline', 'h1-routing-baseline', 'h1-registry-baseline', 'h1-agent-binding', 'h1-performance-budget', 'h1-manifest', 'h1-regression', 'h1-typecheck']) {
    assert.equal(byId.get(id)?.status, 'PASS', id);
  }
});

test('[v320-h1 H1-5/A26] performance freeze preserves all baseline thresholds and freezes new v320 gates', () => {
  const baseline = JSON.parse(readFileSync(path.resolve('performance-budget.json'), 'utf8')) as Record<string, unknown>;
  const freeze = JSON.parse(readFileSync(path.resolve('docs/v320/performance-budget-v320.json'), 'utf8')) as {
    preserved: Record<string, unknown>;
    newThresholds: Record<string, number>;
  };
  for (const [key, value] of Object.entries(baseline)) {
    assert.deepEqual(freeze.preserved[key], value, `baseline threshold changed: ${key}`);
  }
  assert.deepEqual(freeze.newThresholds.nativeExtraModelCalls, 0);
  assert.deepEqual(freeze.newThresholds.nativePromptInjectionEvents, 0);
  assert.deepEqual(freeze.newThresholds.idleTimers, 0);
  assert.ok(typeof freeze.newThresholds.activeHudCoalesceP95Ms === 'number' && freeze.newThresholds.activeHudCoalesceP95Ms <= 100);
  assert.deepEqual(freeze.newThresholds.hudGraphRebuildsPerToken, 0);
  assert.deepEqual(freeze.newThresholds.event20HzGraphRebuildsPerToken, 0);
  assert.deepEqual(freeze.newThresholds.showCloseCycles100ExtraHandles, 0);
  assert.deepEqual(freeze.newThresholds.showCloseCycles100ExtraTimers, 0);
  assert.ok((freeze.newThresholds.activeRunLatencyP95Ms ?? Infinity) <= 50);
  assert.ok(typeof freeze.newThresholds.rssGrowthMaxBytes === 'number' && freeze.newThresholds.rssGrowthMaxBytes > 0);
});
