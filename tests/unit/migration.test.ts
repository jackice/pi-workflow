import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { archiveCandidates, inventoryAgentDir, restoreArchive } from '../../src/migration/inventory.ts';

function setup() {
  const root = mkdtempSync(path.join(tmpdir(), 'migration-'));
  const agentDir = path.join(root, 'agent');
  mkdirSync(path.join(agentDir, 'npm', 'node_modules', '@jackice', 'pi-subagents'), { recursive: true });
  writeFileSync(path.join(agentDir, 'npm', 'node_modules', '@jackice', 'pi-subagents', 'package.json'), JSON.stringify({ name: '@jackice/pi-subagents', version: '0.1.2' }));
  writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ packages: ['npm:@jackice/pi-subagents', 'npm:@jackice/pi-ui'] }));
  mkdirSync(path.join(agentDir, 'packages', 'pi-subagents-0.0.0-p0.1'), { recursive: true });
  writeFileSync(path.join(agentDir, 'packages', 'pi-subagents-0.0.0-p0.1', 'index.js'), 'legacy');
  mkdirSync(path.join(agentDir, 'extensions'), { recursive: true });
  writeFileSync(path.join(agentDir, 'extensions', 'review.ts'), 'legacy review');
  writeFileSync(path.join(agentDir, 'extensions', 'todos.ts'), 'legacy todo');
  mkdirSync(path.join(agentDir, 'agents'), { recursive: true });
  writeFileSync(path.join(agentDir, 'agents', 'spec-reviewer.md'), '# reviewer');
  mkdirSync(path.join(agentDir, 'skills', 'brainstorming'), { recursive: true });
  mkdirSync(path.join(agentDir, 'subagents', 'runtime', 'capacity'), { recursive: true });
  writeFileSync(path.join(agentDir, 'subagents', 'runtime', 'capacity', 'slot-0.json'), '{}');
  return { root, agentDir, backup: path.join(root, 'backup'), cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('[H6-01] inventory is read-only and classifies legacy packages/extensions/agents', () => {
  const env = setup();
  try {
    const before = readFileSync(path.join(env.agentDir, 'extensions', 'review.ts'), 'utf8');
    const inventory = inventoryAgentDir(env.agentDir, 123);
    assert.equal(inventory.generatedAt, 123);
    assert.deepEqual(inventory.candidates.map((candidate: { id: string }) => candidate.id).sort(), ['agent:spec-reviewer.md', 'extension:review.ts', 'extension:todos.ts', 'local-package:pi-subagents-0.0.0-p0.1']);
    assert.equal(inventory.settings.installed[0]?.version, '0.1.2');
    assert.ok(inventory.blockers.includes('RUNTIME_STATE_PRESENT'));
    assert.equal(readFileSync(path.join(env.agentDir, 'extensions', 'review.ts'), 'utf8'), before);
  } finally {
    env.cleanup();
  }
});

test('[H6-01] explicit archive backs up selected ids and restore returns them', () => {
  const env = setup();
  try {
    const inventory = inventoryAgentDir(env.agentDir);
    const result = archiveCandidates({ inventory, ids: ['local-package:pi-subagents-0.0.0-p0.1', 'extension:review.ts'], backupDir: env.backup });
    assert.equal(result.archived.length, 2);
    assert.equal(existsSync(path.join(env.agentDir, 'packages', 'pi-subagents-0.0.0-p0.1')), false);
    assert.equal(existsSync(path.join(env.agentDir, 'extensions', 'review.ts')), false);
    assert.equal(existsSync(path.join(env.agentDir, 'extensions', 'todos.ts')), true, 'unselected candidates stay');
    assert.equal(existsSync(path.join(env.backup, 'archive.json')), true);
    restoreArchive({ backupDir: env.backup, id: 'extension:review.ts' });
    assert.equal(existsSync(path.join(env.agentDir, 'extensions', 'review.ts')), true);
  } finally {
    env.cleanup();
  }
});

test('[H6-02] legacy .pi/sdd state is classified read-only', () => {
  const env = setup();
  try {
    const project = path.join(env.root, 'project');
    mkdirSync(path.join(project, '.pi', 'sdd'), { recursive: true });
    writeFileSync(path.join(project, '.pi', 'sdd', 'identity.json'), '{"legacy":true}');
    const inventory = inventoryAgentDir(env.agentDir, Date.now(), project);
    assert.ok(inventory.candidates.some((candidate) => candidate.id === 'legacy-state:.pi/sdd' && candidate.kind === 'legacy-state'));
  } finally {
    env.cleanup();
  }
});

test('[H6-02] directory archive restores without --agent-dir', () => {
  const env = setup();
  try {
    const inventory = inventoryAgentDir(env.agentDir);
    archiveCandidates({ inventory, ids: ['local-package:pi-subagents-0.0.0-p0.1'], backupDir: env.backup });
    assert.equal(existsSync(path.join(env.agentDir, 'packages', 'pi-subagents-0.0.0-p0.1')), false);
    const restored = spawnSync(process.execPath, ['--experimental-strip-types', path.resolve('src/migration-cli.ts'), '--restore', env.backup, '--archive', 'local-package:pi-subagents-0.0.0-p0.1'], { encoding: 'utf8' });
    assert.equal(restored.status, 0, restored.stderr);
    assert.equal(existsSync(path.join(env.agentDir, 'packages', 'pi-subagents-0.0.0-p0.1', 'index.js')), true);
  } finally {
    env.cleanup();
  }
});

test('[H6-01] archive refuses unsafe backup locations, empty/unknown ids', () => {
  const env = setup();
  try {
    const inventory = inventoryAgentDir(env.agentDir);
    assert.throws(() => archiveCandidates({ inventory, ids: [], backupDir: env.backup }), /ARCHIVE_IDS_REQUIRED/);
    assert.throws(() => archiveCandidates({ inventory, ids: ['unknown'], backupDir: env.backup }), /UNKNOWN_CANDIDATE/);
    assert.throws(() => archiveCandidates({ inventory, ids: ['extension:review.ts'], backupDir: path.join(env.agentDir, 'backup') }), /BACKUP_DIR_INSIDE_AGENT_DIR/);
  } finally {
    env.cleanup();
  }
});

test('[H6-01] migration CLI dry-run does not mutate the agent dir', () => {
  const env = setup();
  try {
    const before = readFileSync(path.join(env.agentDir, 'settings.json'), 'utf8');
    const result = spawnSync(process.execPath, ['--experimental-strip-types', path.resolve('src/migration-cli.ts'), '--agent-dir', env.agentDir], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const parsed = JSON.parse(result.stdout) as { mode: string; inventory: { candidates: unknown[] } };
    assert.equal(parsed.mode, 'dry-run');
    assert.ok(parsed.inventory.candidates.length > 0);
    assert.equal(readFileSync(path.join(env.agentDir, 'settings.json'), 'utf8'), before);
    assert.equal(existsSync(path.join(env.agentDir, 'extensions', 'review.ts')), true);
  } finally {
    env.cleanup();
  }
});


test('[H6-03] repeated archive batches preserve index and restore verifies content digest', () => {
  const env = setup();
  try {
    const inventory = inventoryAgentDir(env.agentDir);
    archiveCandidates({ inventory, ids: ['extension:review.ts'], backupDir: env.backup });
    archiveCandidates({ inventory: inventoryAgentDir(env.agentDir), ids: ['extension:todos.ts'], backupDir: env.backup });
    const archive = JSON.parse(readFileSync(path.join(env.backup, 'archive.json'), 'utf8')) as { archived: Array<{ id: string }> };
    assert.deepEqual(archive.archived.map((entry) => entry.id).sort(), ['extension:review.ts', 'extension:todos.ts']);
    const reviews = archive.archived.find((entry) => entry.id === 'extension:review.ts') as unknown as { to: string };
    writeFileSync(path.join(reviews.to), 'corrupted');
    assert.throws(() => restoreArchive({ backupDir: env.backup, id: 'extension:review.ts' }), /ARCHIVE_CORRUPT/);
    restoreArchive({ backupDir: env.backup, id: 'extension:todos.ts' });
    assert.equal(existsSync(path.join(env.agentDir, 'extensions', 'todos.ts')), true);
  } finally {
    env.cleanup();
  }
});
