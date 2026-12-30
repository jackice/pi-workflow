import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { WorkflowEngine, type AgentPort, type AgentResult, type ManagedRun, type ReviewerPort } from '../../src/workflow/engine.ts';
import { parseWorkflowYaml } from '../../src/workflow/yaml.ts';
import { validateWorkflowDefinition, type ManagedDefinition } from '../../src/workflow/schema.ts';
import { runCheck } from '../../src/workflow/check-runner.ts';
import { waitRuntimeTerminal } from '../../src/workflow/host.ts';

function fixture(): { root: string; project: string; agentDir: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'v320-h5-'));
  const project = path.join(root, 'project');
  const agentDir = path.join(root, 'agent');
  mkdirSync(path.join(project, 'docs'), { recursive: true });
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  writeFileSync(path.join(project, 'README.md'), 'h5 fixture\n');
  return { root, project, agentDir };
}

function definitionOf(yaml: string): ManagedDefinition {
  const def = validateWorkflowDefinition(parseWorkflowYaml(yaml));
  assert.equal(def.execution, 'managed');
  return def as ManagedDefinition;
}

const AGENT_REPORT_YAML = `version: 3
id: h5-agent-report
name: H5 Agent Report
description: h5 agent receipt binding
execution: managed
access: read-only
delivery: report
risk: { minimum: complex }
variants:
  complex:
    strategy: readonly
    requires: []
    stages:
      - { id: draft, kind: agent, agent: researcher, task: produce report, output: { id: report, type: report } }
      - { id: complete, kind: complete }
`;

const FANOUT_REPORT_YAML = `version: 3
id: h5-fanout-report
name: H5 Fanout Report
description: h5 fanout concurrency and receipts
execution: managed
access: read-only
delivery: report
risk: { minimum: complex }
variants:
  complex:
    strategy: readonly
    requires: []
    budget: { maxDelegations: 8, maxRepairRounds: 1, maxParallel: 2 }
    stages:
      - { id: fan, kind: fanout, agents: [member-a, member-b, member-c], tasks: [t1, t2, t3], verifier: verifier-a, output: { id: findings, type: findings } }
      - { id: report, kind: agent, agent: main, task: write report, inputs: [findings], output: { id: report, type: report } }
      - { id: complete, kind: complete }
`;

const REVIEW_REPORT_YAML = `version: 3
id: h5-review-report
name: H5 Review Report
description: h5 review receipt binding
execution: managed
access: read-only
delivery: report
risk: { minimum: complex }
variants:
  complex:
    strategy: readonly
    requires: []
    stages:
      - { id: draft, kind: agent, agent: main, task: draft report, output: { id: draft, type: document } }
      - { id: review, kind: review, agent: reviewer, target: draft }
      - { id: complete, kind: complete }
`;

function passingReview(packageDigest: string, options: { role?: string; epoch?: number; reviewerDigest?: string; attemptId?: string } = {}) {
  return {
    raw: {
      version: 1,
      verdict: 'pass',
      dimensions: { spec: 'pass', quality: 'pass' },
      summary: 'ok',
      findings: [],
      coverage: ['draft'],
      reviewedPackageDigest: packageDigest,
    },
    attempt: { runId: 'review-run', attemptId: options.attemptId ?? `attempt-${randomUUID()}` },
    fresh: true,
    ...(options.role === undefined ? {} : { role: options.role }),
    ...(options.epoch === undefined ? {} : { epoch: options.epoch }),
    ...(options.reviewerDigest === undefined ? {} : { reviewerDigest: options.reviewerDigest }),
  };
}

test('[H5-1] agent receipt binds role/epoch/digest/attempt and rejects forged results', async () => {
  const def = definitionOf(AGENT_REPORT_YAML);
  const f = fixture();
  try {
    let mode: 'ok' | 'role' | 'epoch' | 'digest' | 'state' | 'missing' | 'timeout' = 'ok';
    const port: AgentPort = {
      async run(input) {
        if (mode === 'missing') throw new Error('NOT_FOUND: agent role not available: researcher');
        if (mode === 'timeout') throw new Error('TIMEOUT: agent task timeout');
        const base: AgentResult = {
          content: { body: 'report body', coverage: [], evidenceRefs: [] },
          attempt: { runId: 'task-run-1', attemptId: 'attempt-1' },
          role: 'researcher',
          epoch: 1,
          agentDigest: 'a'.repeat(64),
          state: 'succeeded',
        };
        if (mode === 'role') return { ...base, role: 'other-role' };
        if (mode === 'epoch') return { ...base, epoch: 2 };
        if (mode === 'digest') return { ...base, agentDigest: 'bad' };
        if (mode === 'state') return { ...base, state: 'failed' };
        return { ...base, role: input.agent };
      },
    };
    for (const [nextMode, expected] of [
      ['role', /AGENT_FATAL:AGENT_RECEIPT_ROLE_MISMATCH/u],
      ['epoch', /AGENT_FATAL:AGENT_RECEIPT_EPOCH_MISMATCH/u],
      ['digest', /AGENT_FATAL:AGENT_RECEIPT_DIGEST_INVALID/u],
      ['state', /AGENT_FATAL:AGENT_STATE_NOT_SUCCEEDED:failed/u],
      ['missing', /AGENT_FATAL:NOT_FOUND/u],
      ['timeout', /AGENT_FATAL:TIMEOUT/u],
    ] as const) {
      mode = nextMode;
      const engine = new WorkflowEngine({ agentDir: f.agentDir, agentPort: port });
      const run = engine.create({ sessionId: 's1', goal: 'agent report', loaded: { id: 'h5-agent-report', definition: def }, risk: 'complex', root: f.project, allowedPaths: [] });
      const result = await engine.advance(run);
      assert.equal(result.action, 'blocked', nextMode);
      assert.match(result.run.blockReason ?? '', expected);
    }
    mode = 'ok';
    const engine = new WorkflowEngine({ agentDir: f.agentDir, agentPort: port });
    const run = engine.create({ sessionId: 's1', goal: 'agent report', loaded: { id: 'h5-agent-report', definition: def }, risk: 'complex', root: f.project, allowedPaths: [] });
    const result = await engine.advance(run);
    assert.equal(result.action, 'awaiting-delivery', result.run.blockReason);
    const sealed = engine.recordResponseDelivery(result.run.id, { text: 'report body', messageRef: 'test-delivery', delivered: true });
    assert.equal(sealed?.status, 'completed');
    assert.equal(sealed?.taskReceipts?.length, 1);
    assert.equal(sealed?.taskReceipts?.[0]?.role, 'researcher');
    assert.deepEqual(sealed?.taskReceipts?.[0]?.attempt, { runId: 'task-run-1', attemptId: 'attempt-1' });
    assert.equal(sealed?.taskReceipts?.[0]?.epoch, 1);
    assert.equal(sealed?.taskReceipts?.[0]?.agentDigest, 'a'.repeat(64));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H5-1] fanout respects maxParallel and records trusted member/verifier receipts', async () => {
  const def = definitionOf(FANOUT_REPORT_YAML);
  const f = fixture();
  try {
    let active = 0;
    let maxActive = 0;
    let calls = 0;
    const port: AgentPort = {
      async run(input) {
        calls += 1;
        const call = calls;
        if (input.agent === 'verifier-a') {
          const ids = input.task.replace(/^verify findings\s*/u, '').split(',').map((entry) => entry.trim()).filter((entry) => entry.length > 0);
          return {
            content: { results: ids.map((globalId) => ({ globalId, status: 'confirmed' })) },
            attempt: { runId: `verifier-run`, attemptId: `verifier-${call}` },
            role: 'verifier-a', epoch: 1, agentDigest: 'b'.repeat(64), state: 'succeeded',
          };
        }
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 20));
        active -= 1;
        return {
          content: { findings: [{ id: 'f1', severity: 'low', message: 'finding', evidenceRefs: ['README.md'] }] },
          attempt: { runId: `member-run-${input.agent}`, attemptId: `attempt-${call}` },
          role: input.agent, epoch: 1, agentDigest: 'b'.repeat(64), state: 'succeeded',
        };
      },
    };
    const engine = new WorkflowEngine({ agentDir: f.agentDir, agentPort: port });
    const run = engine.create({ sessionId: 's1', goal: 'fanout', loaded: { id: 'h5-fanout-report', definition: def }, risk: 'complex', root: f.project, allowedPaths: [] });
    const fanout = await engine.advance(run);
    assert.equal(fanout.action, 'awaiting-submit', fanout.run.blockReason);
    assert.equal(maxActive, 2, 'fanout must run up to maxParallel without exceeding it');
    assert.equal(fanout.run.delegations, 4);
    assert.equal(fanout.run.taskReceipts?.length, 4);
    assert.deepEqual(fanout.run.taskReceipts?.map((entry) => entry.role).sort(), ['member-a', 'member-b', 'member-c', 'verifier-a']);
    const completed = await engine.submit(fanout.run, { content: { body: 'report body', coverage: ['findings', 'm0:f1', 'm1:f1', 'm2:f1'], evidenceRefs: [] } });
    assert.equal(completed.action, 'awaiting-delivery', completed.run.blockReason);
    const sealed = engine.recordResponseDelivery(completed.run.id, { text: 'report body', messageRef: 'test-delivery', delivered: true });
    assert.equal(sealed?.status, 'completed');
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H5-2] review receipt binds reviewer role/epoch/digest and forged receipts block', async () => {
  const def = definitionOf(REVIEW_REPORT_YAML);
  const f = fixture();
  try {
    for (const [bad, expected] of [
      [{ role: 'main' }, /REVIEW_RECEIPT_ROLE_MISMATCH/u],
      [{ epoch: 2 }, /REVIEW_RECEIPT_EPOCH_MISMATCH/u],
      [{ reviewerDigest: 'bad' }, /REVIEW_RECEIPT_DIGEST_INVALID/u],
    ] as const) {
      const reviewer: ReviewerPort = {
        async review(input) {
          const options: { role?: string; epoch?: number; reviewerDigest?: string } = { role: 'reviewer', epoch: 1, reviewerDigest: 'c'.repeat(64) };
          Object.assign(options, bad);
          return passingReview(input.packageDigest, options) as any;
        },
      };
      const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer });
      const run = engine.create({ sessionId: 's1', goal: 'review report', loaded: { id: 'h5-review-report', definition: def }, risk: 'complex', root: f.project, allowedPaths: [] });
      const draft = await engine.advance(run);
      assert.equal(draft.action, 'awaiting-submit');
      const result = await engine.submit(draft.run, { content: { body: 'report body', coverage: [], evidenceRefs: [] } });
      assert.equal(result.action, 'blocked');
      assert.match(result.run.blockReason ?? '', expected);
    }
    const reviewer: ReviewerPort = {
      async review(input) {
        return passingReview(input.packageDigest, { role: 'reviewer', epoch: 1, reviewerDigest: 'c'.repeat(64), attemptId: 'review-attempt-1' });
      },
    };
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer });
    const run = engine.create({ sessionId: 's1', goal: 'review report', loaded: { id: 'h5-review-report', definition: def }, risk: 'complex', root: f.project, allowedPaths: [] });
    const draft = await engine.advance(run);
    const result = await engine.submit(draft.run, { content: { body: 'report body', coverage: [], evidenceRefs: [] } });
    assert.equal(result.action, 'awaiting-delivery', result.run.blockReason);
    const sealed = engine.recordResponseDelivery(result.run.id, { text: 'report body', messageRef: 'test-delivery', delivered: true });
    assert.equal(sealed?.status, 'completed');
    assert.equal(sealed?.reviews.length, 1);
    assert.equal(sealed?.reviews[0]?.reviewerRole, 'reviewer');
    assert.equal(sealed?.reviews[0]?.reviewerDigest, 'c'.repeat(64));
    assert.equal(sealed?.reviews[0]?.epoch, 1);
    assert.equal(sealed?.reviews[0]?.attempt.attemptId, 'review-attempt-1');
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H5-1] fanout delegation budget exhaustion blocks without excess delegation', async () => {
  const def = definitionOf(FANOUT_REPORT_YAML.replace('maxDelegations: 8', 'maxDelegations: 2').replace('maxRepairRounds: 1', 'maxRepairRounds: 0'));
  const f = fixture();
  try {
    let calls = 0;
    const port: AgentPort = {
      async run(input) {
        calls += 1;
        return {
          content: { findings: [{ id: 'f1', severity: 'low', message: 'm', evidenceRefs: ['x'] }] },
          attempt: { runId: 'r', attemptId: `a-${calls}` }, role: input.agent, epoch: 1, agentDigest: 'b'.repeat(64), state: 'succeeded',
        };
      },
    };
    const engine = new WorkflowEngine({ agentDir: f.agentDir, agentPort: port });
    const run = engine.create({ sessionId: 's1', goal: 'budget', loaded: { id: 'h5-fanout-report', definition: def }, risk: 'complex', root: f.project, allowedPaths: [] });
    const result = await engine.advance(run);
    assert.equal(result.action, 'blocked');
    assert.match(result.run.blockReason ?? '', /DELEGATION_BUDGET_EXHAUSTED/u);
    assert.equal(calls, 0);
    assert.equal(result.run.delegations, 0);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H5-1] strict runtime port rejects missing receipt fields', async () => {
  const def = definitionOf(AGENT_REPORT_YAML);
  const f = fixture();
  try {
    const port: AgentPort = {
      requiresReceiptFields: true,
      async run() {
        return { content: { body: 'report body', coverage: [], evidenceRefs: [] } };
      },
    };
    const engine = new WorkflowEngine({ agentDir: f.agentDir, agentPort: port });
    const run = engine.create({ sessionId: 's1', goal: 'agent report', loaded: { id: 'h5-agent-report', definition: def }, risk: 'complex', root: f.project, allowedPaths: [] });
    const result = await engine.advance(run);
    assert.equal(result.action, 'blocked');
    assert.match(result.run.blockReason ?? '', /AGENT_FATAL:AGENT_RECEIPT_FIELDS_MISSING/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H5-2] review budget exhaustion blocks instead of looping producer agent', async () => {
  const def = definitionOf(`version: 3
id: h5-review-budget
name: H5 Review Budget
description: review budget exhaustion
execution: managed
access: read-only
delivery: report
risk: { minimum: complex }
variants:
  complex:
    strategy: readonly
    requires: []
    budget: { maxDelegations: 1, maxRepairRounds: 2, maxParallel: 1 }
    stages:
      - { id: draft, kind: agent, agent: writer, task: write report, output: { id: draft, type: document } }
      - { id: review, kind: review, agent: reviewer, target: draft }
      - { id: complete, kind: complete }
`);
  const f = fixture();
  try {
    let agentCalls = 0;
    let reviewCalls = 0;
    const agentPort: AgentPort = {
      async run() {
        agentCalls += 1;
        return {
          content: { body: 'draft body', coverage: [], evidenceRefs: [] },
          attempt: { runId: 'w-1', attemptId: `a-${agentCalls}` }, role: 'writer', epoch: 1, agentDigest: 'b'.repeat(64), state: 'succeeded',
        };
      },
    };
    const reviewer: ReviewerPort = {
      async review() {
        reviewCalls += 1;
        return {
          raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage: ['draft'], reviewedPackageDigest: 'a'.repeat(64) },
          attempt: { runId: 'r-1', attemptId: `ra-${reviewCalls}` }, fresh: true, role: 'reviewer', epoch: 1, reviewerDigest: 'c'.repeat(64),
        };
      },
    };
    const engine = new WorkflowEngine({ agentDir: f.agentDir, agentPort, reviewer });
    const run = engine.create({ sessionId: 's1', goal: 'review budget', loaded: { id: 'h5-review-budget', definition: def }, risk: 'complex', root: f.project, allowedPaths: [] });
    const result = await engine.advance(run);
    assert.equal(result.action, 'blocked');
    assert.match(result.run.blockReason ?? '', /DELEGATION_BUDGET_EXHAUSTED/u);
    assert.equal(agentCalls, 1);
    assert.equal(reviewCalls, 0);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[H5-1] runtime wait tracks queued/running to terminal and fails closed on timeout/unknown state', async () => {
  const sequence = [{ state: 'queued' }, { state: 'running' }, { state: 'succeeded', runId: 'r1', attemptId: 'a1' }];
  let calls = 0;
  const client = { async wait() { const value = sequence[Math.min(calls, sequence.length - 1)]; calls += 1; return value; } };
  const final = await waitRuntimeTerminal(client as any, { runId: 'r1', attemptId: 'a1' }, 1000);
  assert.equal(final.state, 'succeeded');
  assert.equal(calls, 3);
  const failedClient = { async wait() { return { state: 'failed', runId: 'r1', attemptId: 'a1', error: 'boom' }; } };
  const failed = await waitRuntimeTerminal(failedClient as any, { runId: 'r1', attemptId: 'a1' }, 1000);
  assert.equal(failed.state, 'failed');
  const hanging = { async wait() { return { state: 'running' }; } };
  await assert.rejects(() => waitRuntimeTerminal(hanging as any, { runId: 'r1', attemptId: 'a1' }, 25), /TIMEOUT/u);
  const unknown = { async wait() { return { state: 'mystery' }; } };
  await assert.rejects(() => waitRuntimeTerminal(unknown as any, { runId: 'r1', attemptId: 'a1' }, 1000), /unexpected task state/u);
  const wrongIdentity = { async wait() { return { state: 'failed', runId: 'other', attemptId: 'a1' }; } };
  await assert.rejects(() => waitRuntimeTerminal(wrongIdentity as any, { runId: 'r1', attemptId: 'a1' }, 1000), /ATTEMPT_MISMATCH/u);
});

test('[H5-3] check-runner records command digest and redacts secret output', async () => {
  const f = fixture();
  try {
    writeFileSync(path.join(f.project, 'leak.mjs'), 'console.log(`token=${process.env.API_TOKEN}`);\nconsole.log(`db=${process.env.DATABASE_URL}`);\n');
    const evidence = await runCheck({
      root: f.project,
      env: { API_TOKEN: 'super-secret-token', DATABASE_URL: 'postgres://db-secret' },
      definition: {
        id: 'leak',
        argv: ['node', 'leak.mjs'],
        cwd: '.',
        timeoutMs: 5000,
        expectedExitCodes: [0],
        purpose: 'local-test',
        phase: 'integration',
        dispatchInputs: ['leak.mjs'],
      },
    });
    assert.equal(evidence.exitCode, 0);
    assert.equal(evidence.cleanup, 'confirmed');
    assert.match(evidence.stdout, /token=\[REDACTED\]/u);
    assert.match(evidence.stdout, /db=\[REDACTED\]/u);
    assert.equal(evidence.stdout.includes('super-secret-token'), false);
    assert.equal(evidence.stdout.includes('postgres://db-secret'), false);
    assert.equal(evidence.redactionApplied, true);
    writeFileSync(path.join(f.project, 'report-secret.mjs'), "import { writeFileSync } from 'node:fs';\nwriteFileSync('report.tap', 'TAP version 13\\nnot ok 1 - x\\n# token=' + process.env.API_TOKEN + '\\n1..1\\n');\nconsole.log(process.env.API_TOKEN);\nprocess.exit(1);\n");
    const reportEvidence = await runCheck({
      root: f.project,
      env: { API_TOKEN: 'super-secret-token' },
      definition: {
        id: 'report-secret',
        argv: ['node', 'report-secret.mjs'],
        cwd: '.',
        timeoutMs: 5000,
        expectedExitCodes: [1],
        purpose: 'local-test',
        phase: 'integration',
        dispatchInputs: ['report-secret.mjs'],
        report: { format: 'tap', path: 'report.tap' },
      },
    });
    assert.match(reportEvidence.report?.cases[0]?.message ?? '', /\[REDACTED\]/u);
    assert.equal((reportEvidence.report?.cases[0]?.message ?? '').includes('super-secret-token'), false);
    assert.equal(reportEvidence.stdout.includes('super-secret-token'), false);
    assert.equal(reportEvidence.redactionApplied, true);
    assert.match(evidence.commandDigest, /^[0-9a-f]{64}$/u);
    assert.equal(evidence.stdoutHash, createHash('sha256').update(evidence.stdout).digest('hex'));
    assert.ok(evidence.startedAt <= evidence.endedAt);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
