import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  return [...new Set([...input.changedPaths, input.target.split('@')[0] ?? input.target, 'review-input'])];
}
function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 't10-readonly-'));
  const project = path.join(root, 'project');
  const agentDir = path.join(root, 'agent');
  mkdirSync(project, { recursive: true });
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't10@example.test'); git('config', 'user.name', 'T10');
  writeFileSync(path.join(project, 'README.md'), 't10\n');
  git('add', '.'); git('commit', '-q', '-m', 'fixture');
  return { root, project, agentDir };
}
function passReviewer(options: { reuseAttempt?: boolean } = {}): ReviewerPort {
  let calls = 0;
  return {
    async review(input) {
      calls += 1;
      return { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: coverageFor(input), reviewedPackageDigest: input.packageDigest }, attempt: { runId: 't10', attemptId: options.reuseAttempt ? 'same' : `a-${calls}` }, fresh: true };
    },
  };
}
async function drive(engine: WorkflowEngine, run: ManagedRun, contentFor: (stage: any, run: ManagedRun) => unknown): Promise<ManagedRun> {
  let result = await engine.advance(run);
  for (let i = 0; i < 60 && result.action !== 'completed' && result.action !== 'blocked'; i += 1) {
    const stage = result.run.stages.find((entry) => entry.id === result.run.cursor.stageId)!;
    if (result.action === 'awaiting-delivery') {
      const artifact = [...result.run.artifacts].reverse().find((entry) => entry.type === 'report' || entry.type === 'document');
      const content = artifact?.content !== null && typeof artifact?.content === 'object' && !Array.isArray(artifact?.content)
        ? (artifact.content as Record<string, unknown>).body
        : undefined;
      const sealed = engine.recordResponseDelivery(result.run.id, { text: typeof content === 'string' ? content : 'report body', messageRef: 'test-delivery', delivered: true });
      if (sealed === undefined) throw new Error('response delivery seal failed');
      result = { run: sealed, action: sealed.status === 'completed' ? 'completed' : 'blocked', ...(sealed.blockReason === undefined ? {} : { reason: sealed.blockReason }) };
      continue;
    }
    if (result.action === 'awaiting-submit' && stage.kind === 'agent' && stage.agent === 'main') {
      result = await engine.submit(result.run, { content: contentFor(stage, result.run) });
      continue;
    }
    throw new Error(`unexpected ${result.action} ${stage.id}/${result.run.cursor.step}`);
  }
  return result.run;
}

test('[T10] fanout unresolved is partial non-complete; refuted findings are not retained; structured coverage is required', async () => {
  const f = fixture();
  try {
    const runWith = async (statuses: Record<string, 'confirmed' | 'refuted' | 'unresolved'>, report: { body: string; coverage: string[]; evidenceRefs: string[] }) => {
      const agentPort: AgentPort = {
        async run(input) {
          if (input.task.startsWith('verify findings')) {
            const ids = input.task.replace('verify findings ', '').split(',').map((item) => item.trim()).filter(Boolean);
            return { content: { results: ids.map((globalId) => ({ globalId, status: statuses[globalId] ?? 'confirmed' })) } };
          }
          return { content: { findings: [{ id: 'f1', severity: 'low', message: 'finding' }] } };
        },
      };
      const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort });
      const run = engine.create({ sessionId: 's', goal: 'inv', loaded: { id: 'investigation', definition: definitionOf('investigation') }, risk: 'complex', root: f.project, allowedPaths: ['README.md'] });
      return drive(engine, run, () => report);
    };
    const unresolved = await runWith({ 'm0:f1': 'unresolved' }, { body: 'partial', coverage: ['m0:f1', 'm1:f1'], evidenceRefs: ['README.md'] });
    assert.equal(unresolved.status, 'blocked');
    assert.match(unresolved.blockReason ?? '', /FANOUT_UNRESOLVED/u);

    const refutedButBodyOnly = await runWith({ 'm0:f1': 'refuted' }, { body: 'report mentions m1:f1 but coverage omits it', coverage: ['README.md'], evidenceRefs: ['README.md'] });
    assert.equal(refutedButBodyOnly.status, 'blocked');
    assert.match(refutedButBodyOnly.blockReason ?? '', /FINDING_RETENTION_MISSING:m1:f1/u);

    const refutedCovered = await runWith({ 'm0:f1': 'refuted' }, { body: 'report', coverage: ['README.md', 'm1:f1'], evidenceRefs: ['README.md'] });
    assert.equal(refutedCovered.status, 'completed', refutedCovered.blockReason);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T10] review complex dual-pass conflicts require reconciliation coverage and reused attempts block', async () => {
  const f = fixture();
  try {
    let calls = 0;
    const conflictReviewer: ReviewerPort = {
      async review(input) {
        calls += 1;
        const first = input.stageId === 'first';
        return {
          raw: {
            version: 1,
            verdict: first ? 'pass' : 'fail',
            dimensions: { spec: first ? 'pass' : 'fail', quality: first ? 'pass' : 'fail' },
            summary: first ? 'ok' : 'conflict',
            findings: first ? [{ id: 'f1', severity: 'low', message: 'first low', evidenceRefs: [] }] : [{ id: 'f2', severity: 'high', message: 'second high', evidenceRefs: [] }],
            coverage: coverageFor(input),
            reviewedPackageDigest: input.packageDigest,
          },
          attempt: { runId: 't10', attemptId: `c-${calls}` }, fresh: true,
        };
      },
    };
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: conflictReviewer });
    const run = engine.create({ sessionId: 's', goal: 'dual', loaded: { id: 'review', definition: definitionOf('review') }, risk: 'complex', root: f.project, allowedPaths: ['README.md'] });
    const missing = await drive(engine, run, () => ({ body: 'reconcile', coverage: ['first', 'second'], evidenceRefs: [] }));
    assert.equal(missing.status, 'blocked');
    assert.match(missing.blockReason ?? '', /REVIEW_FINDING_RETENTION_MISSING/u);

    const fullEngine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: conflictReviewer });
    const fullRun = fullEngine.create({ sessionId: 's', goal: 'dual', loaded: { id: 'review', definition: definitionOf('review') }, risk: 'complex', root: f.project, allowedPaths: ['README.md'] });
    const complete = await drive(fullEngine, fullRun, () => ({ body: 'reconcile', coverage: ['first', 'second', 'f1', 'f2'], evidenceRefs: [] }));
    assert.equal(complete.status, 'completed', complete.blockReason);
    assert.equal(complete.reviews.length, 2);

    const reuseEngine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer({ reuseAttempt: true }) });
    const reuseRun = reuseEngine.create({ sessionId: 's', goal: 'reuse', loaded: { id: 'review', definition: definitionOf('review') }, risk: 'complex', root: f.project, allowedPaths: ['README.md'] });
    const blocked = await drive(reuseEngine, reuseRun, () => ({ body: 'reconcile', coverage: ['first', 'second'], evidenceRefs: [] }));
    assert.equal(blocked.status, 'blocked');
    assert.match(blocked.blockReason ?? '', /REVIEW_ATTEMPT_REUSED/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T10/H5/P2-1] review-input final review binds latest snapshot and blocks after later drift', async () => {
  const f = fixture();
  try {
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer() });
    const run = engine.create({ sessionId: 's', goal: 'drift', loaded: { id: 'review', definition: definitionOf('review') }, risk: 'simple', root: f.project, allowedPaths: ['README.md'] });
    const blocked = await drive(engine, run, () => {
      writeFileSync(path.join(f.project, 'README.md'), 'drifted after review\n');
      return { body: 'report body', coverage: ['README.md', 'independent', 'review-input'], evidenceRefs: ['README.md'] };
    });
    assert.equal(blocked.status, 'blocked');
    assert.match(blocked.blockReason ?? '', /FINAL_REVIEW_SNAPSHOT_DRIFT/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[T10] review FAIL report delivers truthful verdict and missing coverage is rejected', async () => {
  const f = fixture();
  try {
    const failReviewer: ReviewerPort = {
      async review(input) {
        return { raw: { version: 1, verdict: 'fail', dimensions: { spec: 'fail', quality: 'fail' }, summary: 'fail', findings: [{ id: 'f1', severity: 'high', message: 'bad', evidenceRefs: [] }], coverage: coverageFor(input), reviewedPackageDigest: input.packageDigest }, attempt: { runId: 't10', attemptId: `f-${Date.now()}-${Math.random()}` }, fresh: true };
      },
    };
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: failReviewer });
    const run = engine.create({ sessionId: 's', goal: 'fail', loaded: { id: 'review', definition: definitionOf('review') }, risk: 'simple', root: f.project, allowedPaths: ['README.md'] });
    const completed = await drive(engine, run, () => ({ body: 'truthful fail', coverage: ['independent', 'f1'], evidenceRefs: [] }));
    assert.equal(completed.status, 'completed', completed.blockReason);
    assert.ok(completed.reviews.some((entry) => entry.report.verdict === 'fail'));

    const noCoverageReviewer: ReviewerPort = {
      async review(input) {
        return { raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: [], reviewedPackageDigest: input.packageDigest }, attempt: { runId: 't10', attemptId: `n-${Date.now()}-${Math.random()}` }, fresh: true };
      },
    };
    const blockedEngine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: noCoverageReviewer });
    const blockedRun = blockedEngine.create({ sessionId: 's', goal: 'coverage', loaded: { id: 'review', definition: definitionOf('review') }, risk: 'simple', root: f.project, allowedPaths: ['README.md'] });
    const blocked = await drive(blockedEngine, blockedRun, () => ({ body: 'x', coverage: ['independent'], evidenceRefs: [] }));
    assert.equal(blocked.status, 'blocked');
    assert.match(blocked.blockReason ?? '', /REVIEW_COVERAGE_MISSING/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
