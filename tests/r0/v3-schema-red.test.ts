import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePlaybookYaml } from '../../src/playbooks/yaml.ts';

const FEATURE_SIMPLE_V3 = `version: 3
id: feature
name: Feature
execution: managed
access: write
delivery: code
risk: { minimum: simple }
variants:
  simple:
    strategy: inline
    requires: [independent-review]
    stages:
      - { id: discover, kind: agent, agent: main, task: 澄清目标, output: { id: req, type: requirements } }
      - { id: implement, kind: task-loop, agent: main, reviewer: reviewer, strategy: inline }
      - { id: verify, kind: verify, scope: integration }
      - { id: final-review, kind: review, agent: reviewer, target: changeset }
      - { id: done, kind: complete }
`;

test('[R0 RED] v3 canonical feature YAML parses into one version-3 definition', () => {
  const definition = parsePlaybookYaml(FEATURE_SIMPLE_V3) as unknown as Record<string, unknown>;
  assert.equal(definition.version, 3);
  assert.equal(definition.id, 'feature');
  assert.equal(definition.execution, 'managed');
  assert.ok(definition.variants && typeof definition.variants === 'object');
});
