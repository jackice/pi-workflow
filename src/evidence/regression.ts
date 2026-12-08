import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { canonicalJson } from '../core/digest.ts';
import type { CheckDefinition } from './check.ts';

export interface TestInputEntry {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
}

export interface TestInputManifest {
  readonly version: 1;
  readonly entries: readonly TestInputEntry[];
  readonly digest: string;
}

export interface RegressionBinding {
  readonly version: 1;
  readonly regressionId: string;
  readonly checkId: string;
  readonly expectedCase: string;
  readonly expectedFailure: string;
  readonly testInputs: TestInputManifest;
  readonly logicalRegressionDigest: string;
  readonly executionIdentityDigest: string;
  readonly scopeDigest?: string;
}

export type BindingIssue = 'TEST_INPUT_MISSING' | 'TEST_INPUT_SYMLINK' | 'TEST_INPUT_DRIFT' | 'LOGICAL_IDENTITY_DRIFT' | 'EXECUTION_IDENTITY_DRIFT';

export class RegressionBindingError extends Error {
  readonly code: BindingIssue;

  constructor(code: BindingIssue, message: string) {
    super(message);
    this.name = 'RegressionBindingError';
    this.code = code;
  }
}

function sha(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

export function freezeTestInputs(root: string, inputs: readonly string[]): TestInputManifest {
  const entries: TestInputEntry[] = [];
  for (const relative of [...inputs].sort()) {
    const absolute = path.resolve(root, relative);
    let info;
    try {
      info = lstatSync(absolute);
    } catch {
      throw new RegressionBindingError('TEST_INPUT_MISSING', `test input is missing: ${relative}`);
    }
    if (info.isSymbolicLink()) throw new RegressionBindingError('TEST_INPUT_SYMLINK', `test input must not be a symlink: ${relative}`);
    if (!info.isFile()) throw new RegressionBindingError('TEST_INPUT_MISSING', `test input must be a regular file: ${relative}`);
    const bytes = readFileSync(absolute);
    entries.push({ path: relative, sha256: sha(bytes), bytes: info.size });
  }
  const manifest: TestInputManifest = { version: 1, entries, digest: sha(canonicalJson(entries)) };
  return manifest;
}

export function logicalRegressionDigest(input: {
  regressionId: string;
  expectedCase: string;
  expectedFailure: string;
  argv: readonly string[];
  cwd: string;
  testInputsDigest: string;
}): string {
  return sha(canonicalJson({
    regressionId: input.regressionId,
    expectedCase: input.expectedCase,
    expectedFailure: input.expectedFailure,
    argv: [...input.argv],
    cwd: input.cwd,
    testInputsDigest: input.testInputsDigest,
  }));
}

export function executionIdentityDigest(input: {
  root: string;
  argv: readonly string[];
  cwd: string;
  executable: string;
  envDigest: string;
}): string {
  return sha(canonicalJson({ root: input.root, argv: [...input.argv], cwd: input.cwd, executable: input.executable, envDigest: input.envDigest }));
}

export function createRegressionBinding(input: {
  root: string;
  check: CheckDefinition;
  expectedCase: string;
  executable: string;
  envDigest: string;
  scopeDigest?: string;
}): RegressionBinding {
  const regression = input.check.regression;
  if (regression === undefined) throw new RegressionBindingError('LOGICAL_IDENTITY_DRIFT', 'check has no regression metadata');
  const testInputs = freezeTestInputs(input.root, regression.testInputs);
  return {
    version: 1,
    regressionId: regression.id,
    checkId: input.check.id,
    expectedCase: input.expectedCase,
    expectedFailure: regression.expectedFailure,
    testInputs,
    logicalRegressionDigest: logicalRegressionDigest({
      regressionId: regression.id,
      expectedCase: input.expectedCase,
      expectedFailure: regression.expectedFailure,
      argv: input.check.argv,
      cwd: input.check.cwd,
      testInputsDigest: testInputs.digest,
    }),
    executionIdentityDigest: executionIdentityDigest({
      root: path.resolve(input.root),
      argv: input.check.argv,
      cwd: input.check.cwd,
      executable: input.executable,
      envDigest: input.envDigest,
    }),
    ...(input.scopeDigest === undefined ? {} : { scopeDigest: input.scopeDigest }),
  };
}

export function verifyRegressionBinding(input: {
  binding: RegressionBinding;
  root: string;
  check: CheckDefinition;
  executable: string;
  envDigest: string;
}): { valid: boolean; reasons: readonly string[] } {
  const reasons: string[] = [];
  try {
    const current = freezeTestInputs(input.root, input.check.regression?.testInputs ?? []);
    if (current.digest !== input.binding.testInputs.digest) reasons.push('TEST_INPUT_DRIFT');
    const logical = logicalRegressionDigest({
      regressionId: input.binding.regressionId,
      expectedCase: input.binding.expectedCase,
      expectedFailure: input.binding.expectedFailure,
      argv: input.check.argv,
      cwd: input.check.cwd,
      testInputsDigest: current.digest,
    });
    if (logical !== input.binding.logicalRegressionDigest) reasons.push('LOGICAL_IDENTITY_DRIFT');
  } catch (error) {
    if (error instanceof RegressionBindingError) reasons.push(error.code);
    else reasons.push('TEST_INPUT_MISSING');
  }
  const execution = executionIdentityDigest({
    root: path.resolve(input.root),
    argv: input.check.argv,
    cwd: input.check.cwd,
    executable: input.executable,
    envDigest: input.envDigest,
  });
  if (execution !== input.binding.executionIdentityDigest) reasons.push('EXECUTION_IDENTITY_DRIFT');
  return { valid: reasons.length === 0, reasons };
}
