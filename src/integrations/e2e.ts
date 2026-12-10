import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runInlineCoding } from '../execution/inline-coding.ts';
import { buildReviewPackage, verifyReviewPackage } from '../evidence/review-package.ts';
import { reviewSchemaDigest } from '../evidence/review-schema.ts';
import { runFreshReviewer, type ReviewDelegationResult } from '../execution/fresh-reviewer.ts';
import { RepairLoop } from '../execution/repair-loop.ts';
import { evaluateGate, type GateCheckEvidence, type GateContext } from '../core/gates.ts';
import type { CheckDefinition } from '../evidence/check.ts';
import type { EngineeringTask, WorkflowRun } from '../core/reducer.ts';
import { startRun } from '../core/reducer.ts';
import { captureGitBaseline } from '../evidence/scope.ts';
import { FEATURE_STANDARD } from '../playbooks/builtin.ts';

export interface H2E2EResult {
  readonly status: 'completed' | 'failed';
  readonly reasons: readonly string[];
  readonly red?: { exitCode: number | null; cleanup: string };
  readonly green?: { exitCode: number | null; cleanup: string };
  readonly review1?: string;
  readonly review2?: string;
  readonly gates?: Record<string, string>;
  readonly packageDigest?: string;
  readonly evidenceIds: readonly string[];
  readonly completionProof: { gates: { G3: 'pass' | 'fail' | 'blocked' | 'not_applicable'; G4: 'pass' | 'fail' | 'blocked' | 'not_applicable'; G5: 'pass' | 'fail' | 'blocked' | 'not_applicable' }; packageDigest: string; tasks: readonly EngineeringTask[] };
}

/** packed E2E：真实 Red/Green + immutable review package + fresh reviewer fail→repair→fresh pass + G3/G4/G5。 */
export async function runH2E2E(input: { root: string; evidenceDir: string; outputFile: string; run?: WorkflowRun }): Promise<H2E2EResult> {
  mkdirSync(input.evidenceDir, { recursive: true });
  const check: CheckDefinition = {
    id: 'unit', argv: ['node', 'test.mjs'], cwd: '.', timeoutMs: 20000,
    expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green',
    dispatchInputs: ['calc.js'],
    regression: { id: 'add-positive', expectedFailure: 'Expected values to be strictly equal', testInputs: ['test.mjs'] },
  };
  writeFileSync(path.join(input.root, 'calc.js'), `${readFileSync(path.join(input.root, 'calc.js'), 'utf8')}// review fixture\n`);
  const baseOid = execFileSync('git', ['-C', input.root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const beforePkg = await buildReviewPackage({
    root: input.root, evidenceRoot: input.evidenceDir, runId: 'e2e-run-before', taskId: 'e2e-task', round: 0,
    baseOid, briefRef: 'brief.md', briefDigest: 'b'.repeat(64), acceptance: ['calc.test.js passes'], checks: [], scopePaths: ['calc.js'],
  });
  const inline = await runInlineCoding({
    root: input.root,
    check,
    expectedCase: 'add-positive',
    allowedPaths: ['calc.js', 'calc.fixed.js'],
    executable: process.execPath,
    envDigest: 'e2e-env',
    applyFix: () => cpSync(path.join(input.root, 'calc.fixed.js'), path.join(input.root, 'calc.js')),
  });
  const reasons: string[] = [];
  if (inline.status !== 'completed') reasons.push(...inline.reasons);
  const pkg = await buildReviewPackage({
    root: input.root,
    evidenceRoot: input.evidenceDir,
    runId: 'e2e-run',
    taskId: 'e2e-task',
    round: 1,
    baseOid,
    briefRef: 'brief.md',
    briefDigest: 'b'.repeat(64),
    acceptance: ['calc.test.js passes'],
    checks: [],
    scopePaths: ['calc.js'],
  });
  const verify = (ref: string, digest: string) => verifyReviewPackage(ref, digest);
  const delegationFor = (reviewPackage: { dir: string }, reviewCall: number) => ({
    async delegate(): Promise<ReviewDelegationResult> {
      const source = readFileSync(path.join(reviewPackage.dir, 'files', 'calc.js'), 'utf8');
      const passed = source.includes('a + b');
      return {
        status: 'succeeded', fresh: true, cleanup: 'confirmed',
        attempt: { runId: `review-${reviewCall}`, attemptId: `attempt-${reviewCall}` },
        schemaDigest: reviewSchemaDigest(),
        structured: passed
          ? { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'package source adds', findings: [] }
          : { version: 1, verdict: 'fail', dimensions: { spec: 'pass', quality: 'fail' }, summary: 'package source still subtracts', findings: [{ severity: 'high', message: 'add still subtracts' }] },
      };
    },
  });
  const first = await runFreshReviewer({ packageRef: beforePkg.dir, packageDigest: beforePkg.digest, kind: 'code', delegation: delegationFor(beforePkg, 1), verifyPackage: verify });
  if (first.status !== 'accepted' || first.report?.verdict !== 'fail') reasons.push('REVIEW1_NOT_FAIL');
  const repair = new RepairLoop();
  repair.record({ passed: false, improved: true, evidenceRef: pkg.digest });
  const second = await runFreshReviewer({ packageRef: pkg.dir, packageDigest: pkg.digest, kind: 'code', delegation: delegationFor(pkg, 2), verifyPackage: verify });
  if (second.status !== 'accepted' || second.report?.verdict !== 'pass') reasons.push('REVIEW2_NOT_PASS');
  repair.record({ passed: true, improved: true });
  if (repair.next().action !== 'complete') reasons.push('REPAIR_NOT_COMPLETE');

  const run = input.run ?? startRun({ id: 'e2e-run', sessionId: 'e2e-session', goal: 'fix add', mode: 'coding', risk: 'standard', playbook: FEATURE_STANDARD }).run;
  const task: EngineeringTask = {
    id: 'task-1', title: 'fix add', briefRef: 'brief.md', briefDigest: 'b'.repeat(64), acceptance: ['calc.test.js passes'],
    dependencies: [], ownedPaths: ['calc.js'], checkIds: ['unit'], status: 'done', round: 1, evidenceIds: [],
  };
  const red: GateCheckEvidence = { id: 'red', checkId: 'unit', phase: 'red', exitCode: inline.red?.exitCode ?? null, signal: null, timedOut: false, cleanup: 'confirmed', assertionFailure: true };
  const green: GateCheckEvidence = { id: 'green', checkId: 'unit', phase: 'green', exitCode: inline.green?.exitCode ?? null, signal: null, timedOut: false, cleanup: 'confirmed' };
  const reviewEvidence = second.report === undefined ? undefined : {
    verdict: second.report.verdict,
    dimensions: second.report.dimensions,
    fresh: true,
    reused: false,
    attempt: second.attempt as { runId: string; attemptId: string },
    packageDigest: pkg.digest,
    currentPackageDigest: pkg.digest,
    schemaValid: true,
  };
  const context: GateContext = {
    run: { ...run, status: 'running', tasks: [task] },
    scope: { revision: 1, digest: captureGitBaseline(input.root).digest, baseClean: true },
    plan: { standardPlanDigest: pkg.digest },
    checks: [red, green],
    regression: { verification: { valid: true, reasons: [] }, binding: { logicalDigest: inline.binding?.logicalRegressionDigest ?? pkg.digest, executionDigest: inline.binding?.executionIdentityDigest ?? pkg.digest }, redEvidenceId: 'red', greenEvidenceId: 'green' },
    ...(reviewEvidence === undefined ? {} : { review: reviewEvidence }),
    snapshot: { ref: pkg.dir, digest: pkg.digest },
    report: { snapshotRef: pkg.dir, snapshotDigest: pkg.digest },
    handoff: { permitted: true, reasons: [] },
    tasks: [task],
    integration: green,
  };
  const g3 = evaluateGate('G3', context);
  const g4 = evaluateGate('G4', context);
  const g5 = evaluateGate('G5', context);
  for (const result of [g3, g4, g5]) if (result.status !== 'pass') reasons.push(`${result.gate}:${result.status}:${result.reasons.join(',')}`);
  const result: H2E2EResult = {
    status: reasons.length === 0 ? 'completed' : 'failed',
    reasons,
    ...(inline.red === undefined ? {} : { red: { exitCode: inline.red.exitCode, cleanup: inline.red.cleanup } }),
    ...(inline.green === undefined ? {} : { green: { exitCode: inline.green.exitCode, cleanup: inline.green.cleanup } }),
    review1: first.status,
    review2: second.status,
    gates: { G3: g3.status, G4: g4.status, G5: g5.status },
    packageDigest: pkg.digest,
    evidenceIds: ['e2e:red', 'e2e:green', 'e2e:review', 'e2e:g3', 'e2e:g4', 'e2e:g5'],
    completionProof: { gates: { G3: g3.status, G4: g4.status, G5: g5.status }, packageDigest: pkg.digest, tasks: [task] },
  };
  writeFileSync(input.outputFile, `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

