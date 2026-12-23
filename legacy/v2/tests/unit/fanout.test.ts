import assert from 'node:assert/strict';
import test from 'node:test';
import { FanoutRun } from '../../src/execution/fanout.ts';

const source = 'a'.repeat(64);
const members = [
  { id: 'm1', question: 'q1', sourceDigest: source, required: true },
  { id: 'm2', question: 'q2', sourceDigest: source, required: true },
];
const result = (memberId: string, findings = [{ localId: 'f1', text: 'finding' }]) => ({ memberId, status: 'completed' as const, sourceDigest: source, findings });

test('[H4-02] fan-out generates stable IDs, dedupes local IDs and replays idempotently', () => {
  const run = FanoutRun.start({ members, budget: 10 });
  const first = run.collect(result('m1'));
  const replay = run.collect(result('m1'));
  assert.equal(replay.replay, true);
  assert.deepEqual(replay.findings.map((finding) => finding.id), first.findings.map((finding) => finding.id));
  assert.throws(() => run.collect(result('m1', [{ localId: 'f1', text: 'a' }, { localId: 'f1', text: 'b' }])), /DUPLICATE_LOCAL_ID|RESULT_CONFLICT/);
  assert.throws(() => run.collect(result('m1', [{ localId: 'f1', text: 'changed' }])), /RESULT_CONFLICT/);
  run.collect(result('m2', [{ localId: 'f1', text: 'other' }]));
  const synthesis = run.synthesize();
  assert.equal(synthesis.status, 'partial');
  assert.equal(synthesis.findings.length, 2);
  assert.notEqual(synthesis.findings[0]?.id, synthesis.findings[1]?.id);
});

test('[H4-02] drift, unknown members, budget and illegal schema fail closed', () => {
  const run = FanoutRun.start({ members, budget: 1 });
  assert.throws(() => run.collect({ ...result('m1'), sourceDigest: 'b'.repeat(64) }), /DRIFT/);
  assert.throws(() => run.collect(result('x')), /UNKNOWN_MEMBER/);
  assert.throws(() => run.collect(result('m1', [{ localId: 'a', text: '1' }, { localId: 'b', text: '2' }])), /BUDGET/);
  assert.throws(() => run.collect(result('m1', [{ localId: '', text: 'x' }])), /INVALID_FINDING/);
  assert.throws(() => FanoutRun.start({ members: [members[0]!, members[0]!], budget: 1 }), /DUPLICATE_MEMBER/);
});

test('[H4-02] verifier must be fresh and synthesis stays partial until verified', () => {
  const run = FanoutRun.start({ members, budget: 10 });
  const m1 = run.collect(result('m1'));
  const m2 = run.collect(result('m2'));
  const findingId = m1.findings[0]?.id as string;
  assert.throws(() => run.verify({ verifierId: 'm1', findingId, verdict: 'confirmed' }), /NOT_FRESH/);
  assert.throws(() => run.verify({ verifierId: 'v', findingId: 'missing', verdict: 'confirmed' }), /UNKNOWN_FINDING/);
  assert.throws(() => run.verify({ verifierId: 'v', findingId, verdict: 'confirmed' }), /EVIDENCE_MISSING/);
  const verification = { verifierId: 'v', findingId, verdict: 'confirmed' as const, evidenceDigest: 'c'.repeat(64) };
  assert.equal(run.verify(verification).replay, false);
  assert.equal(run.verify(verification).replay, true);
  assert.throws(() => run.verify({ ...verification, verdict: 'rejected' }), /VERIFICATION_CONFLICT/);
  const synthesis = run.synthesize();
  assert.equal(synthesis.status, 'partial');
  assert.ok(synthesis.reasons.includes('FANOUT_UNCERTAIN'));
  assert.equal(synthesis.findings.find((finding) => finding.id === findingId)?.verdict, 'confirmed');
  assert.equal(synthesis.findings.find((finding) => finding.memberId === 'm2')?.verdict, 'uncertain');
});

test('[H4-02] partial member results are reported and never complete', () => {
  const run = FanoutRun.start({ members, budget: 10 });
  run.collect(result('m1'));
  run.collect({ memberId: 'm2', status: 'failed', sourceDigest: source, findings: [] });
  const synthesis = run.synthesize();
  assert.equal(synthesis.status, 'partial');
  assert.deepEqual(synthesis.missingMembers, ['m2']);
  assert.match(synthesis.digest, /^[0-9a-f]{64}$/u);
  assert.equal(m2FindingsOk(run), true);
});

function m2FindingsOk(run: FanoutRun): boolean {
  return run.synthesize().findings.every((finding) => finding.memberId !== 'm2');
}
