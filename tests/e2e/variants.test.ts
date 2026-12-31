import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WorkflowEngine, type AgentPort, type ManagedRun, type ReviewerPort } from '../../src/workflow/engine.ts';
import { parseWorkflowYaml } from '../../src/workflow/yaml.ts';
import { validateWorkflowDefinition, type ManagedDefinition } from '../../src/workflow/schema.ts';

function definitionOf(id: string): ManagedDefinition {
  const def = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows', `${id}.yaml`), 'utf8')));
  assert.equal(def.execution, 'managed');
  return def as ManagedDefinition;
}
function coverageFor(input: { target: string; changedPaths: readonly string[] }): string[] {
  return [...new Set([...input.changedPaths, input.target.split('@')[0] ?? input.target])];
}
function fixture(): { root: string; project: string; agentDir: string } {
  const root = mkdtempSync(path.join(tmpdir(), 't09-variants-'));
  const project = path.join(root, 'project');
  const agentDir = path.join(root, 'agent');
  mkdirSync(project, { recursive: true });
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't09@example.test'); git('config', 'user.name', 'T09');
  writeFileSync(path.join(project, 'README.md'), 't09\n');
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  return { root, project, agentDir };
}
async function drive(engine: WorkflowEngine, run: ManagedRun, contentFor: (stage: any, run: ManagedRun) => unknown): Promise<ManagedRun> {
  let result = await engine.advance(run);
  for (let i = 0; i < 120 && result.action !== 'completed' && result.action !== 'blocked'; i += 1) {
    const stage = result.run.stages.find((entry) => entry.id === result.run.cursor.stageId)!;
    if (result.action === 'awaiting-delivery') {
      const artifact = [...result.run.artifacts].reverse().find((entry) => entry.id === 'final-copy' && entry.type === 'document')
        ?? [...result.run.artifacts].reverse().find((entry) => entry.type === 'document')
        ?? [...result.run.artifacts].reverse().find((entry) => entry.type === 'report')
        ?? [...result.run.artifacts].reverse().find((entry) => entry.type !== 'review' && entry.type !== 'findings');
      const content = artifact?.content !== null && typeof artifact?.content === 'object' && !Array.isArray(artifact?.content)
        ? (artifact.content as Record<string, unknown>).body
        : undefined;
      const sealed = engine.recordResponseDelivery(result.run.id, { text: typeof content === 'string' ? content : 'response body', messageRef: 'test-delivery', delivered: true });
      if (sealed === undefined) throw new Error('response delivery seal failed');
      result = { run: sealed, action: sealed.status === 'completed' ? 'completed' : 'blocked', ...(sealed.blockReason === undefined ? {} : { reason: sealed.blockReason }) };
      continue;
    }
    if (result.action === 'awaiting-approval') {
      result = await engine.approve(result.run, stage.id, result.run.approvalChallenge?.challengeId);
      continue;
    }
    if (result.action === 'awaiting-submit' && stage.kind === 'agent' && stage.agent === 'main') {
      result = await engine.submit(result.run, { content: contentFor(stage, result.run) });
      continue;
    }
    if (result.action === 'awaiting-submit' && stage.kind === 'agent') {
      result = await engine.advance(result.run);
      continue;
    }
    throw new Error(`unexpected ${result.action} ${stage.id}/${result.run.cursor.step}`);
  }
  return result.run;
}

test('[T09] Writing complex response FAIL returns to revise and requires fresh document pass; document not_applicable is accepted', async () => {
  const f = fixture();
  try {
    let revisionSubmits = 0;
    let reviewCalls = 0;
    const reviewer: ReviewerPort = {
      async review(input) {
        reviewCalls += 1;
        const failing = reviewCalls === 1;
        return {
          raw: {
            version: 1,
            verdict: failing ? 'fail' : 'pass',
            dimensions: failing ? { spec: 'fail', quality: 'fail' } : { spec: 'pass', quality: input.target === 'draft' ? 'not_applicable' : 'pass' },
            summary: failing ? 'revise document' : 'document ok',
            findings: failing ? [{ id: 'f1', severity: 'high', message: 'revise', evidenceRefs: ['draft'] }] : [],
            coverage: coverageFor(input),
            reviewedPackageDigest: input.packageDigest,
          },
          attempt: { runId: 't09', attemptId: `r-${reviewCalls}` }, fresh: true,
        };
      },
    };
    const agentPort: AgentPort = { async run(input) { return { content: input.output.type === 'spec' ? { summary: 'spec', design: 'design', acceptance: ['a'], risks: [] } : { body: 'draft body', coverage: ['draft'], evidenceRefs: [] } }; } };
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer, agentPort });
    const run = engine.create({ sessionId: 's', goal: 'write', loaded: { id: 'writing', definition: definitionOf('writing') }, risk: 'complex', root: f.project, allowedPaths: ['README.md'], target: 'response' });
    const completed = await drive(engine, run, (stage) => {
      if (stage.output.type === 'document' && stage.agent === 'main') {
        revisionSubmits += 1;
        return { body: revisionSubmits === 1 ? 'first final' : 'revised final', coverage: ['draft'], evidenceRefs: ['README.md'] };
      }
      return { body: 'other', coverage: [], evidenceRefs: [] };
    });
    assert.equal(completed.status, 'completed', completed.blockReason);
    assert.equal(reviewCalls >= 2, true);
    assert.ok(completed.reviews.some((entry) => entry.report.verdict === 'pass' && entry.report.dimensions.quality === 'not_applicable'));
    assert.ok(completed.artifacts.some((artifact) => artifact.id === 'research'));
    assert.ok(completed.artifacts.some((artifact) => artifact.id === 'outline'));

    const docStages = `      - { id: draft, kind: agent, agent: main, task: draft, output: { id: draft, type: document } }\n      - { id: edit-review, kind: review, agent: reviewer, target: draft, output: { id: edit-review, type: review } }\n      - { id: done, kind: complete }\n`;
    const docYaml = `version: 3\nid: doc-review-output\nname: Doc Review Output\ndescription: document review output\nexecution: managed\naccess: read-only\ndelivery: document\ntargets: [response]\nrisk: { minimum: simple }\nvariants:\n  simple:\n    strategy: readonly\n    requires: []\n    stages:\n${docStages}  standard:\n    strategy: readonly\n    requires: []\n    stages:\n${docStages}  complex:\n    strategy: readonly\n    requires: []\n    stages:\n${docStages}`;
    const docDef = validateWorkflowDefinition(parseWorkflowYaml(docYaml)) as ManagedDefinition;
    let docReviews = 0;
    const docEngine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: { async review(input) { docReviews += 1; return { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'not_applicable' }, summary: 'doc ok', findings: [], coverage: coverageFor(input), reviewedPackageDigest: input.packageDigest }, attempt: { runId: 'doc', attemptId: `d-${docReviews}` }, fresh: true }; } } });
    const docRun = docEngine.create({ sessionId: 's', goal: 'doc', loaded: { id: 'doc-review-output', definition: docDef }, risk: 'simple', root: f.project, allowedPaths: ['README.md'], target: 'response' });
    const docCompleted = await drive(docEngine, docRun, () => ({ body: 'doc', coverage: ['src'], evidenceRefs: ['README.md'] }));
    assert.equal(docCompleted.status, 'completed', docCompleted.blockReason);
    assert.ok(docCompleted.artifacts.some((artifact) => artifact.type === 'review'));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T09/H6/Q15] Writing insufficient evidence returns to research, invalidates downstream and re-verifies', async () => {
  const f = fixture();
  try {
    let reviewCalls = 0;
    let researchSubmits = 0;
    const reviewer: ReviewerPort = {
      async review(input) {
        reviewCalls += 1;
        const failing = reviewCalls === 1;
        return {
          raw: {
            version: 1,
            verdict: failing ? 'fail' : 'pass',
            dimensions: failing ? { spec: 'fail', quality: 'fail' } : { spec: 'pass', quality: input.target === 'draft' ? 'not_applicable' : 'pass' },
            summary: failing ? 'evidence insufficient' : 'document ok',
            findings: failing ? [{ id: 'f1', severity: 'high', message: 'EVIDENCE_INSUFFICIENT: add source', evidenceRefs: ['research'] }] : [],
            coverage: coverageFor(input),
            reviewedPackageDigest: input.packageDigest,
          },
          attempt: { runId: 'q15', attemptId: `r-${reviewCalls}` }, fresh: true,
        };
      },
    };
    const agentPort: AgentPort = { async run(input) { return { content: input.output.type === 'spec' ? { summary: 'spec', design: 'design', acceptance: ['a'], risks: [] } : { body: 'draft body', coverage: ['research'], evidenceRefs: ['README.md'] } }; } };
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer, agentPort });
    const run = engine.create({ sessionId: 's', goal: 'write with evidence', loaded: { id: 'writing', definition: definitionOf('writing') }, risk: 'complex', root: f.project, allowedPaths: ['README.md'], target: 'response' });
    const completed = await drive(engine, run, (stage) => {
      if (stage.id === 'research') researchSubmits += 1;
      if (stage.output.type === 'report') return { body: `report ${researchSubmits}`, coverage: ['README.md'], evidenceRefs: ['README.md'] };
      if (stage.output.type === 'document') return { body: 'final', coverage: ['research'], evidenceRefs: ['README.md'] };
      return { body: 'other', coverage: [], evidenceRefs: [] };
    });
    assert.equal(completed.status, 'completed', completed.blockReason);
    assert.equal(reviewCalls >= 2, true);
    assert.equal(researchSubmits, 2);
    assert.ok(completed.artifacts.some((artifact) => artifact.id === 'research'));
    assert.ok(completed.reviews.some((entry) => entry.report.verdict === 'pass'));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T09] host gates workspace by compiled strategy, clamps below-minimum risk, and supports custom simple serial', async () => {
  const h = await import('./host-helpers.ts');
  const setup = () => {
    let openCalls = 0;
    const host = h.makeTestHost({
      settings: { preauthorizedScopes: [] },
      deps: {
        workspacePort: {
          async open(_root, baseOid) {
            openCalls += 1;
            return { path: host.project, baseOid, workspaceRef: { workspaceId: 'ws-1', generation: 1 } };
          },
        },
      },
    });
    const project = host.project; const agentDir = host.agentDir;
    const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
    git('init', '-q'); git('config', 'user.email', 't09@example.test'); git('config', 'user.name', 'T09');
    writeFileSync(path.join(project, 'README.md'), 't09\n');
    git('add', '.'); git('commit', '-q', '-m', 'fixture');
    const check = { id: 'unit', argv: ['node', 'test/unit.mjs'], cwd: '.', timeoutMs: 10000, expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green', dispatchInputs: ['test/unit.mjs'], report: { format: 'tap', path: '.test-output/unit.tap', expectedCase: 'unit adds' }, regression: { id: 'unit', expectedFailure: 'unit adds broken', testInputs: ['test/unit.mjs'] } };
    writeFileSync(path.join(agentDir, 'workflows', 'checks.json'), JSON.stringify({ unit: check }, null, 2));
    writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: project, allowedPaths: ['README.md', 'test/**'], maxRisk: 'complex' }] }, null, 2));
    host.start(true);
    return { host, project, agentDir, openCalls: () => openCalls };
  };

  const ro = setup();
  try {
    await ro.host.command('use', 'investigation');
    await ro.host.command('risk', 'complex');
    ro.host.input('rpc', 'investigate');
    const injected = await ro.host.before();
    assert.equal(ro.openCalls(), 0);
    assert.match(String(injected.systemPrompt), /stage=collect/u);
  } finally { rmSync(path.dirname(ro.agentDir), { recursive: true, force: true }); }

  const simpleStages = `      - { id: discover, kind: agent, agent: main, task: discover, output: { id: req, type: requirements } }\n      - { id: planning, kind: agent, agent: planner, task: plan, inputs: [req], output: { id: short-plan, type: plan } }\n      - { id: implement, kind: task-loop, agent: implementer, reviewer: reviewer, strategy: serial-sdd }\n      - { id: verify, kind: verify, scope: integration }\n      - { id: final-review, kind: review, agent: reviewer, target: changeset }\n      - { id: done, kind: complete }\n`;
  const complexStages = `      - { id: discover, kind: agent, agent: main, task: discover, output: { id: req, type: requirements } }\n      - { id: spec, kind: agent, agent: architect, task: spec, output: { id: spec, type: spec }, inputs: [req] }\n      - { id: spec-review, kind: review, agent: reviewer, target: spec }\n      - { id: approve-spec, kind: approval, target: spec }\n      - { id: plan, kind: agent, agent: planner, task: plan, output: { id: plan, type: plan }, inputs: [spec] }\n      - { id: plan-review, kind: review, agent: reviewer, target: plan }\n      - { id: approve-plan, kind: approval, target: plan }\n      - { id: implement, kind: task-loop, agent: implementer, reviewer: reviewer, strategy: serial-sdd }\n      - { id: verify, kind: verify, scope: integration }\n      - { id: final-review, kind: review, agent: reviewer, target: changeset }\n      - { id: done, kind: complete }\n`;
  const customSerial = `version: 3\nid: custom-serial\nname: Custom Serial\ndescription: custom simple serial\nexecution: managed\naccess: write\ndelivery: code\nrisk: { minimum: simple }\nvariants:\n  simple:\n    strategy: serial-sdd\n    requires: [independent-review]\n    stages:\n${simpleStages}  standard:\n    strategy: serial-sdd\n    requires: [independent-review]\n    stages:\n${simpleStages}  complex:\n    strategy: serial-sdd\n    requires: [independent-review]\n    stages:\n${complexStages}`;

  const serial = setup();
  try {
    writeFileSync(path.join(serial.agentDir, 'workflows', 'custom-serial.yaml'), customSerial);
    await serial.host.command('reload', '');
    await serial.host.command('use', 'custom-serial');
    await serial.host.command('risk', 'simple');
    serial.host.input('rpc', 'custom serial');
    const injected = await serial.host.before();
    assert.equal(serial.openCalls(), 1, JSON.stringify({ notifications: serial.host.notifications, prompt: injected?.systemPrompt }));
    assert.match(String(injected?.systemPrompt), /Workflow: custom-serial/u);
    assert.match(String(injected?.systemPrompt), /stage=discover/u);
  } finally { rmSync(path.dirname(serial.agentDir), { recursive: true, force: true }); }

  const minComplex = setup();
  try {
    const customComplex = `version: 3\nid: custom-min-complex\nname: Custom Min Complex\ndescription: min complex\nexecution: managed\naccess: write\ndelivery: code\nrisk: { minimum: complex }\nvariants:\n  complex:\n    strategy: serial-sdd\n    requires: [independent-review]\n    stages:\n${complexStages}`;
    writeFileSync(path.join(minComplex.agentDir, 'workflows', 'custom-min-complex.yaml'), customComplex);
    await minComplex.host.command('reload', '');
    await minComplex.host.command('use', 'custom-min-complex');
    await minComplex.host.command('risk', 'simple');
    minComplex.host.input('rpc', 'min complex');
    const injected = await minComplex.host.before();
    assert.equal(minComplex.openCalls(), 1, JSON.stringify({ notifications: minComplex.host.notifications, prompt: injected?.systemPrompt }));
    assert.match(String(injected?.systemPrompt), /Workflow: custom-min-complex/u);
    assert.doesNotMatch(String(injected?.systemPrompt), /degraded/u);
  } finally { rmSync(path.dirname(minComplex.agentDir), { recursive: true, force: true }); }
});

test('[T09] host persists opening intent and records cleanup_pending when run creation fails after workspace open', async () => {
  const h = await import('./host-helpers.ts');
  const openStates: string[] = [];
  const host = h.makeTestHost({
    settings: { preauthorizedScopes: [] },
    deps: {
      workspacePort: {
        async open(_root, baseOid) {
          const dir = path.join(host.agentDir, 'workflows', 'v3', 'workspace-intents');
          const files = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.json')) : [];
          if (files.length > 0) openStates.push(JSON.parse(readFileSync(path.join(dir, files[0]!), 'utf8')).state);
          return { path: host.project, baseOid, workspaceRef: { workspaceId: 'ws-fail', generation: 1 } };
        },
      },
    },
  });
  try {
    const project = host.project; const agentDir = host.agentDir;
    const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
    git('init', '-q'); git('config', 'user.email', 't09@example.test'); git('config', 'user.name', 'T09');
    writeFileSync(path.join(project, 'README.md'), 't09\n');
    git('add', '.'); git('commit', '-q', '-m', 'fixture');
    writeFileSync(path.join(agentDir, 'workflows', 'settings.json'), JSON.stringify({ preauthorizedScopes: [{ root: project, allowedPaths: ['README.md', 'test/**'], maxRisk: 'simple' }] }, null, 2));
    const simpleStages = `      - { id: discover, kind: agent, agent: main, task: discover, output: { id: req, type: requirements } }\n      - { id: planning, kind: agent, agent: planner, task: plan, inputs: [req], output: { id: short-plan, type: plan } }\n      - { id: implement, kind: task-loop, agent: implementer, reviewer: reviewer, strategy: serial-sdd }\n      - { id: verify, kind: verify, scope: integration }\n      - { id: final-review, kind: review, agent: reviewer, target: changeset }\n      - { id: done, kind: complete }\n`;
    const complexStages = `      - { id: discover, kind: agent, agent: main, task: discover, output: { id: req, type: requirements } }\n      - { id: spec, kind: agent, agent: architect, task: spec, output: { id: spec, type: spec }, inputs: [req] }\n      - { id: spec-review, kind: review, agent: reviewer, target: spec }\n      - { id: approve-spec, kind: approval, target: spec }\n      - { id: plan, kind: agent, agent: planner, task: plan, output: { id: plan, type: plan }, inputs: [spec] }\n      - { id: plan-review, kind: review, agent: reviewer, target: plan }\n      - { id: approve-plan, kind: approval, target: plan }\n      - { id: implement, kind: task-loop, agent: implementer, reviewer: reviewer, strategy: serial-sdd }\n      - { id: verify, kind: verify, scope: integration }\n      - { id: final-review, kind: review, agent: reviewer, target: changeset }\n      - { id: done, kind: complete }\n`;
    const custom = `version: 3\nid: custom-no-checks\nname: Custom No Checks\ndescription: custom no checks\nexecution: managed\naccess: write\ndelivery: code\nrisk: { minimum: simple }\nvariants:\n  simple:\n    strategy: serial-sdd\n    requires: [independent-review]\n    stages:\n${simpleStages}  standard:\n    strategy: serial-sdd\n    requires: [independent-review]\n    stages:\n${simpleStages}  complex:\n    strategy: serial-sdd\n    requires: [independent-review]\n    stages:\n${complexStages}`;
    writeFileSync(path.join(agentDir, 'workflows', 'custom-no-checks.yaml'), custom);
    await host.command('reload', '');
    host.start(true);
    await host.command('use', 'custom-no-checks');
    host.input('rpc', 'create fails');
    const injected = await host.before();
    assert.match(String(injected?.systemPrompt), /managed workspace unavailable/u);
    assert.deepEqual(openStates, ['opening']);
    const dir = path.join(agentDir, 'workflows', 'v3', 'workspace-intents');
    const files = readdirSync(dir).filter((name) => name.endsWith('.json'));
    assert.equal(files.length, 1);
    const intent = JSON.parse(readFileSync(path.join(dir, files[0]!), 'utf8'));
    assert.equal(intent.state, 'cleanup_pending');
    assert.match(String(intent.reason), /CHECK_MANIFEST_REQUIRED/u);
    assert.equal(existsSync(path.join(agentDir, 'workflows', 'v3', 'runs')), false);
  } finally { rmSync(path.dirname(host.agentDir), { recursive: true, force: true }); }
});
