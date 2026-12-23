import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { ApprovalStore } from '../../src/evidence/approval.ts';
import { AnnotateReviewCoordinator, type AnnotateAction, type AnnotationV2 } from '../../src/integrations/annotate.ts';

type AnnotationServer = {
  url: string;
  waitForDecision(): Promise<{ action: string }>;
  stop(): void;
};
type StartAnnotationServer = (options: Record<string, unknown>) => Promise<AnnotationServer>;
const annotateRoot = process.env.PI_ANNOTATE_ROOT ?? path.resolve(process.cwd(), '..', 'pi-annotate');
const annotateServerFile = path.join(annotateRoot, 'server.ts');
let startAnnotationServer: StartAnnotationServer | undefined;
if (existsSync(annotateServerFile)) {
  const loaded = await import(pathToFileURL(annotateServerFile).href) as { startAnnotationServer?: StartAnnotationServer };
  startAnnotationServer = loaded.startAnnotationServer;
}
const skipReason = startAnnotationServer === undefined ? 'optional pi-annotate sibling not available' : false;

const specDigest = 'a'.repeat(64);

async function token(base: string): Promise<string> {
  const html = await (await fetch(`${base}/`)).text();
  const match = /"sessionToken":"([^"]+)"/u.exec(html);
  assert.ok(match, 'session token is embedded in the UI');
  return match[1] as string;
}

async function post(base: string, route: string, sessionToken: string, body: unknown) {
  return fetch(`${base}${route}`, {
    method: 'POST',
    headers: { origin: base, 'x-session-token': sessionToken, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function wire(coordinator: AnnotateReviewCoordinator, open: ReturnType<AnnotateReviewCoordinator['begin']>, markdown: string) {
  if (startAnnotationServer === undefined) throw new Error('pi-annotate sibling unavailable');
  return startAnnotationServer({
    markdown,
    htmlContent: '<html><body>review UI<script>window.__ANNOTATE_DATA__ = __ANNOTATE_DATA__;</script></body></html>',
    mode: 'annotate',
    sourceInfo: 'plan review',
    workflowReview: { requestId: open.requestId, generation: open.generation, stage: open.stage, revision: open.revision },
    confirmDecision: async (decision: { action: AnnotateAction; feedback?: string; annotations?: readonly AnnotationV2[] }) => {
      const ready = coordinator.ready({ protocolVersion: 2, requestId: open.requestId, generation: open.generation, displayedDigest: open.expectedDigest });
      if (ready.status !== 'accepted') return { accepted: false, ...(ready.reason === undefined ? {} : { message: ready.reason }) };
      const ack = coordinator.decide({
        protocolVersion: 2, requestId: open.requestId, generation: open.generation, revision: open.revision,
        stage: open.stage, displayedDigest: open.expectedDigest, action: decision.action,
        ...(decision.feedback === undefined ? {} : { feedback: decision.feedback }),
        ...(decision.annotations === undefined ? {} : { annotations: decision.annotations as unknown as readonly AnnotationV2[] }),
      });
      return ack.status === 'accepted' ? { accepted: true } : { accepted: false, ...(ack.reason === undefined ? {} : { message: ack.reason }) };
    },
  });
}

test('[A12] real annotate HTTP UI approves once and rejects duplicate/reload decisions', { skip: skipReason }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'a12-e2e-'));
  const markdown = '# Full plan\nAll review bytes.';
  try {
    const store = new ApprovalStore(dir);
    const coordinator = new AnnotateReviewCoordinator({ store });
    const open = coordinator.begin({
      hasUI: true, runId: 'run-a12', sessionId: 'session-a12', generation: '1', revision: 1,
      stage: 'plan', path: 'PLAN.md', body: markdown, dependencyDigests: { spec: specDigest },
    });
    assert.equal(open.expectedDigest, (await import('node:crypto')).createHash('sha256').update(markdown).digest('hex'));
    const server = await wire(coordinator, open, markdown);
    try {
      const plan = await (await fetch(`${server.url}/api/plan`)).json() as { plan: string };
      assert.equal(plan.plan, markdown, 'UI reads the full document bytes');
      const sessionToken = await token(server.url);
      const approved = await post(server.url, '/api/approve', sessionToken, {});
      assert.equal(approved.status, 200);
      assert.deepEqual(await server.waitForDecision(), { action: 'approve' });
      assert.equal(store.get(open.requestId)?.status, 'approved');
      const duplicate = await post(server.url, '/api/approve', sessionToken, {});
      assert.equal(duplicate.status, 409, 'duplicate decision is rejected without a new effect');
      await fetch(`${server.url}/api/plan`);
      const reload = await post(server.url, '/api/approve', sessionToken, {});
      assert.equal(reload.status, 409, 'reload cannot re-approve');
      assert.equal(store.get(open.requestId)?.status, 'approved');
    } finally {
      server.stop();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[A12] real annotate HTTP UI feedback preserves annotations and blocks approval', { skip: skipReason }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'a12-e2e-feedback-'));
  const markdown = '# Spec\nNeeds changes.';
  try {
    const store = new ApprovalStore(dir);
    const coordinator = new AnnotateReviewCoordinator({ store });
    const open = coordinator.begin({
      hasUI: true, runId: 'run-a12-f', sessionId: 'session-a12', generation: '2', revision: 4,
      stage: 'spec', path: 'SPEC.md', body: markdown, dependencyDigests: {},
    });
    const server = await wire(coordinator, open, markdown);
    try {
      await fetch(`${server.url}/api/plan`);
      const sessionToken = await token(server.url);
      const annotations = [{ id: 'a1', type: 'issue', text: 'Clarify scope', originalText: 'Needs changes.', createdAt: 1, range: { startOffset: 7, endOffset: 21, textPreview: 'Needs changes.' } }];
      const response = await post(server.url, '/api/feedback', sessionToken, { feedback: 'Please clarify', annotations });
      assert.equal(response.status, 200);
      assert.equal((await server.waitForDecision()).action, 'feedback');
      const record = store.get(open.requestId);
      assert.equal(record?.status, 'rejected');
      assert.equal(record?.feedback, 'Please clarify');
      assert.deepEqual(record?.annotations, annotations);
      const lateApprove = await post(server.url, '/api/approve', sessionToken, {});
      assert.equal(lateApprove.status, 409);
    } finally {
      server.stop();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
