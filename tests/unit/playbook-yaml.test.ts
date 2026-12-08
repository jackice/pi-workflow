import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePlaybookYaml, YamlError } from '../../src/playbooks/yaml.ts';
import { validatePlaybook } from '../../src/playbooks/schema.ts';

test('[H4-01] trusted playbook YAML parses flow and block stages', () => {
  const flow = parsePlaybookYaml(`
version: 1
id: custom-feature
mode: coding
risk: standard
stages:
  - {id: discover, kind: skill, skill: brainstorming}
  - {id: implement, kind: task-loop, strategy: inline}
  - {id: done, kind: complete}
`);
  assert.equal(validatePlaybook(flow).stages.length, 3);
  const block = parsePlaybookYaml(`
version: 1
id: custom-bug
mode: coding
risk: simple
stages:
  - id: reproduce
    kind: skill
    skill: systematic-debugging
  - id: done
    kind: complete
`);
  assert.equal(validatePlaybook(block).risk, 'simple');
});

test('[H4-01] YAML unsupported constructs fail closed', () => {
  assert.throws(() => parsePlaybookYaml('a: 1\na: 2\n'), /duplicate/);
  assert.throws(() => parsePlaybookYaml('base: &x {id: a}\n'), /anchors/);
  assert.throws(() => parsePlaybookYaml('<<: *x\n'), (error: unknown) => error instanceof YamlError);
  assert.throws(() => parsePlaybookYaml('---\nid: x\n'), /multi-document/);
});
