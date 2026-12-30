import { createHash } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { validateCheckDefinition, type CheckDefinition } from './check.ts';
import { readCheckReport, type CheckReportSummary } from './check-report.ts';

export interface CheckRunEvidence {
  readonly id: string;
  readonly checkId: string;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly startedAt: number;
  readonly endedAt: number;
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly timedOut: boolean;
  readonly cleanup: 'confirmed' | 'unknown';
  readonly stdout: string;
  readonly stderr: string;
  readonly stdoutHash: string;
  readonly stderrHash: string;
  readonly commandDigest: string;
  readonly redactionApplied: boolean;
  readonly report?: CheckReportSummary | undefined;
}

function secretValues(env: Readonly<Record<string, string>> | undefined): string[] {
  if (env === undefined) return [];
  return Object.entries(env)
    .filter(([key, value]) => key !== 'PATH' && value.length >= 3)
    .map(([, value]) => value)
    .sort((left, right) => right.length - left.length);
}

function redact(value: string, secrets: readonly string[]): { readonly text: string; readonly changed: boolean } {
  let text = value;
  let changed = false;
  for (const secret of secrets) {
    if (text.includes(secret)) {
      text = text.split(secret).join('[REDACTED]');
      changed = true;
    }
  }
  return { text, changed };
}

function redactReport(report: CheckReportSummary, secrets: readonly string[]): { readonly report: CheckReportSummary; readonly changed: boolean } {
  let changed = false;
  const cases = report.cases.map((entry) => {
    const name = redact(entry.name, secrets);
    const message = entry.message === undefined ? undefined : redact(entry.message, secrets);
    if (name.changed || message?.changed === true) changed = true;
    return {
      ...entry,
      name: name.text,
      ...(message === undefined ? {} : { message: message.text }),
    };
  });
  const parseError = report.parseError === undefined ? undefined : redact(report.parseError, secrets);
  if (parseError?.changed === true) changed = true;
  return {
    report: {
      ...report,
      cases,
      ...(parseError === undefined ? {} : { parseError: parseError.text }),
    },
    changed,
  };
}

const MAX_OUTPUT_BYTES = 1024 * 1024;

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function resolveExecutable(command: string, cwd: string, envPath: string | undefined): string {
  if (command.includes('/')) {
    const absolute = path.resolve(cwd, command);
    if (!existsSync(absolute)) throw new Error(`CHECK_EXECUTABLE_MISSING: ${command}`);
    return absolute;
  }
  for (const dir of (envPath ?? '').split(path.delimiter)) {
    if (dir.length === 0) continue;
    const candidate = path.join(dir, command);
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // keep searching
    }
  }
  throw new Error(`CHECK_EXECUTABLE_MISSING: ${command}`);
}

function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** 单次受信本地检查：shell:false、独立进程组、有界输出、TERM→KILL 清理。 */
export async function runCheck(input: {
  definition: CheckDefinition;
  root: string;
  env?: Readonly<Record<string, string>>;
}): Promise<CheckRunEvidence> {
  const definition = validateCheckDefinition(input.definition);
  const cwd = path.resolve(input.root, definition.cwd);
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? '/usr/bin:/bin', ...input.env };
  const executable = resolveExecutable(definition.argv[0] as string, cwd, env.PATH);
  const argv = [executable, ...definition.argv.slice(1)];
  const commandDigest = hash(JSON.stringify({ executable, args: argv.slice(1), cwd }));
  const secrets = secretValues(input.env);
  const startedAt = Date.now();
  const reportFile = definition.report === undefined ? undefined : path.resolve(cwd, definition.report.path);
  const reportExistedBefore = reportFile === undefined ? false : existsSync(reportFile);
  const reportBeforeMtimeMs = reportFile !== undefined && reportExistedBefore ? statSync(reportFile).mtimeMs : undefined;
  return await new Promise((resolve, reject) => {
    const child = spawn(executable, argv.slice(1), { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let killTimer: NodeJS.Timeout | undefined;
    const append = (current: string, chunk: Buffer): string => {
      if (current.length >= MAX_OUTPUT_BYTES) return current;
      return current + chunk.toString('utf8').slice(0, MAX_OUTPUT_BYTES - current.length);
    };
    child.stdout.on('data', (chunk: Buffer) => { stdout = append(stdout, chunk); });
    child.stderr.on('data', (chunk: Buffer) => { stderr = append(stderr, chunk); });
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-(child.pid as number), 'SIGTERM'); } catch { /* already gone */ }
      killTimer = setTimeout(() => {
        try { process.kill(-(child.pid as number), 'SIGKILL'); } catch { /* already gone */ }
      }, 2000);
    }, definition.timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      if (killTimer !== undefined) clearTimeout(killTimer);
      reject(error);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (killTimer !== undefined) clearTimeout(killTimer);
      const alive = child.pid === undefined ? false : groupAlive(child.pid);
      const rawReport = definition.report === undefined ? undefined : readCheckReport({ root: cwd, contract: definition.report, startedAt, existedBefore: reportExistedBefore, beforeMtimeMs: reportBeforeMtimeMs });
      const redactedStdout = redact(stdout, secrets);
      const redactedStderr = redact(stderr, secrets);
      const redactedReport = rawReport === undefined ? undefined : redactReport(rawReport, secrets);
      const report = redactedReport?.report;
      resolve({
        id: randomUUID(),
        checkId: definition.id,
        argv,
        cwd,
        startedAt,
        endedAt: Date.now(),
        exitCode: code,
        signal,
        timedOut,
        cleanup: alive ? 'unknown' : 'confirmed',
        stdout: redactedStdout.text,
        stderr: redactedStderr.text,
        stdoutHash: hash(redactedStdout.text),
        stderrHash: hash(redactedStderr.text),
        commandDigest,
        redactionApplied: redactedStdout.changed || redactedStderr.changed || redactedReport?.changed === true,
        ...(report === undefined ? {} : { report }),
      });
    });
  });
}

export function checkPassed(evidence: CheckRunEvidence, expectedExitCodes: readonly number[]): boolean {
  return evidence.cleanup === 'confirmed' && !evidence.timedOut && evidence.signal === null && evidence.exitCode !== null && expectedExitCodes.includes(evidence.exitCode);
}
