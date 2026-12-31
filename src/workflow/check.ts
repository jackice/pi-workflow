import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
export type CheckPurpose = 'local-test' | 'build' | 'lint' | 'benchmark' | 'smoke';
export type CheckPhase = 'red-green' | 'green' | 'integration';

export interface CheckReportContract {
  readonly format: 'junit' | 'tap' | 'json';
  readonly path: string;
  readonly expectedCase?: string;
}

export interface RegressionContract {
  readonly id: string;
  readonly expectedFailure: string;
  readonly testInputs: readonly string[];
}

export interface BenchmarkContract {
  readonly metric: string;
  readonly unit: string;
  readonly direction: 'lower' | 'higher';
  readonly threshold: number;
  readonly baseline?: number;
}

export interface CheckDefinition {
  readonly id: string;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly timeoutMs: number;
  readonly expectedExitCodes: readonly number[];
  readonly redExpectedExitCodes?: readonly number[];
  readonly purpose: CheckPurpose;
  readonly phase: CheckPhase;
  readonly dispatchInputs: readonly string[];
  readonly report?: CheckReportContract;
  readonly regression?: RegressionContract;
  readonly benchmark?: BenchmarkContract;
}

const PURPOSES: readonly string[] = ['local-test', 'build', 'lint', 'benchmark', 'smoke'];
const PHASES: readonly string[] = ['red-green', 'green', 'integration'];
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

function fail(message: string): never {
  throw new Error(`INVALID_CHECK: ${message}`);
}

function relativePath(value: string, what: string): void {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\0') || value.includes('..') || value.startsWith('/')) fail(`${what} must be a relative path`);
}

export function readCheckDefinitions(agentDir: string): Readonly<Record<string, CheckDefinition>> {
  const file = path.join(agentDir, 'workflows', 'checks.json');
  if (!existsSync(file)) return {};
  const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('workflows/checks.json must be an object');
  const result: Record<string, CheckDefinition> = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    const definition = validateCheckDefinition(value as CheckDefinition);
    if (definition.id !== id) throw new Error(`check id mismatch: ${id}`);
    result[id] = definition;
  }
  return result;
}

export function validateCheckDefinition(input: CheckDefinition): CheckDefinition {
  if (input === null || typeof input !== 'object') fail('definition must be an object');
  if (!SAFE_ID.test(input.id)) fail('id is invalid');
  if (!Array.isArray(input.argv) || input.argv.length === 0) fail('argv must be non-empty');
  for (const arg of input.argv) if (typeof arg !== 'string' || arg.includes('\0')) fail('argv must contain NUL-free strings');
  const [command, ...args] = input.argv;
  if (command === undefined) fail('argv must be non-empty');
  if (['sh', 'bash', 'zsh'].includes(command) && args[0] === '-c') fail('shell -c is not allowed');
  if (command === 'eval') fail('evaluated commands are not allowed');
  relativePath(input.cwd, 'cwd');
  if (!Number.isInteger(input.timeoutMs) || input.timeoutMs < 1 || input.timeoutMs > 900000) fail('timeoutMs must be 1..900000');
  if (!Array.isArray(input.expectedExitCodes) || input.expectedExitCodes.length === 0) fail('expectedExitCodes must be non-empty');
  for (const code of input.expectedExitCodes) if (!Number.isInteger(code)) fail('expectedExitCodes must be integers');
  if (!PURPOSES.includes(input.purpose)) fail('purpose is invalid');
  if (!PHASES.includes(input.phase)) fail('phase is invalid');
  if (!Array.isArray(input.dispatchInputs)) fail('dispatchInputs must be an array');
  for (const entry of input.dispatchInputs) relativePath(entry, 'dispatchInputs');
  if (input.phase === 'red-green') {
    if (input.redExpectedExitCodes === undefined || input.redExpectedExitCodes.length === 0) fail('red-green checks require redExpectedExitCodes');
    if (input.redExpectedExitCodes.some((code) => code === 0)) fail('redExpectedExitCodes must not contain 0');
    if (input.regression === undefined) fail('red-green checks require regression metadata');
    const regression = input.regression;
    if (!SAFE_ID.test(regression.id)) fail('regression id is invalid');
    if (typeof regression.expectedFailure !== 'string' || regression.expectedFailure.length === 0) fail('regression expectedFailure is required');
    if (regression.testInputs.length === 0) fail('regression testInputs is required');
    for (const entry of regression.testInputs) relativePath(entry, 'regression testInputs');
  }
  if (input.report !== undefined) {
    if (!['junit', 'tap', 'json'].includes(input.report.format)) fail('report format is invalid');
    relativePath(input.report.path, 'report path');
  }
  if (input.purpose === 'benchmark') {
    if (input.benchmark === undefined) fail('benchmark checks require benchmark metric contract');
    const benchmark = input.benchmark;
    if (typeof benchmark.metric !== 'string' || benchmark.metric.trim().length === 0) fail('benchmark.metric is required');
    if (typeof benchmark.unit !== 'string' || benchmark.unit.trim().length === 0) fail('benchmark.unit is required');
    if (benchmark.direction !== 'lower' && benchmark.direction !== 'higher') fail('benchmark.direction must be lower or higher');
    if (typeof benchmark.threshold !== 'number' || !Number.isFinite(benchmark.threshold)) fail('benchmark.threshold must be finite');
    if (benchmark.baseline !== undefined && (typeof benchmark.baseline !== 'number' || !Number.isFinite(benchmark.baseline))) fail('benchmark.baseline must be finite');
    if (input.report?.format !== 'json') fail('benchmark checks require a json report');
  } else if (input.benchmark !== undefined) {
    fail('benchmark contract only allowed for benchmark purpose');
  }
  return input;
}
