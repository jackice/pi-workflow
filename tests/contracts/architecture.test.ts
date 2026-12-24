import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const productSourceFiles = [
  path.join(root, 'index.ts'),
  ...readdirSync(path.join(root, 'src', 'workflow')).filter((name) => name.endsWith('.ts')).map((name) => path.join(root, 'src', 'workflow', name)),
];

test('[T15] production source has no legacy Playbook/old registry/private subagents/Pi core imports', () => {
  for (const file of productSourceFiles) {
    const source = readFileSync(file, 'utf8');
    assert.equal(/from ['"][^'"]*playbooks/u.test(source), false, `${file} imports legacy playbooks`);
    assert.equal(/from ['"][^'"]*registry\/v2/u.test(source), false, `${file} imports old registry`);
    assert.equal(/from ['"][^'"]*integrations\/host/u.test(source), false, `${file} imports legacy integrations host`);
    assert.equal(/from ['"][^'"]*pi-subagents\/src/u.test(source), false, `${file} imports subagents private source`);
    assert.equal(/from ['"][^'"]*(?:@mariozechner|@earendil-works)\/pi-tui/u.test(source), false, `${file} imports pi-tui directly`);
    assert.equal(/from ['"][^'"]*node_modules/u.test(source), false, `${file} imports node_modules path`);
    assert.equal(/monkeyPatch|monkey_patch|globalThis\.activeTools\s*=/u.test(source), false, `${file} mutates core/global tools`);
  }
});

test('[T15] entry registers only workflow command/tool and has no legacy fixture/listener/autofix paths', () => {
  const host = readFileSync(path.join(root, 'src', 'workflow', 'host.ts'), 'utf8');
  assert.match(host, /registerTool\(\{\s*name: 'workflow'/u);
  assert.equal(/registerTool\(\{\s*name: '(?:todo|task|sdd_run)'/u.test(host), false);
  assert.equal(/bugFixFixture|autoBugFix|runSddFromConfig|pi-annotate:review|autoPlaybook/u.test(host), false);
  assert.equal(/pi-tui/u.test(host), false);
  const index = readFileSync(path.join(root, 'index.ts'), 'utf8');
  assert.match(index, /createV3WorkflowHost/u);
});

test('[T15] package manifest ships only bundle/workflows/README/src-workflow and no tests, probes, docs or old V2 YAML', () => {
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { files: string[]; exports: Record<string, string>; main: string };
  assert.deepEqual([...pkg.files].sort(), ['README.md', 'bundle', 'src/workflow', 'workflows'].sort());
  assert.equal(pkg.exports['.'], './bundle/index.js');
  const workflows = readdirSync(path.join(root, 'workflows')).filter((name) => name.endsWith('.yaml')).sort();
  assert.deepEqual(workflows, ['bug-fix.yaml', 'chat.yaml', 'feature.yaml', 'investigation.yaml', 'performance.yaml', 'refactoring.yaml', 'review.yaml', 'writing.yaml']);
  for (const name of workflows) {
    const text = readFileSync(path.join(root, 'workflows', name), 'utf8');
    assert.match(text, /version: 3/u);
    assert.equal(/mode:|stageSkill|playbook/iu.test(text), false, `${name} contains legacy fields`);
  }
});
