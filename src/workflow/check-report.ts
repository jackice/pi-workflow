import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import type { CheckDefinition, CheckReportContract } from './check.ts';

export type CheckReportCaseStatus = 'passed' | 'failed' | 'skipped' | 'error' | 'xfail';

export interface CheckReportCase {
  readonly name: string;
  readonly status: CheckReportCaseStatus;
  readonly message?: string;
}

export interface CheckReportSummary {
  readonly format: CheckReportContract['format'];
  readonly path: string;
  readonly digest: string;
  readonly stale: boolean;
  readonly cases: readonly CheckReportCase[];
  readonly metrics?: Readonly<Record<string, number>>;
  readonly parseError?: string;
}

const MAX_REPORT_BYTES = 1024 * 1024;

function decodeXml(value: string): string {
  return value
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');
}

function attr(attrs: string, name: string): string | undefined {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'u').exec(attrs);
  if (match === null) return undefined;
  return decodeXml(match[1] ?? match[2] ?? '');
}

function parseJunit(content: string): CheckReportCase[] {
  const cases: CheckReportCase[] = [];
  const pattern = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/gu;
  for (const match of content.matchAll(pattern)) {
    const attrs = match[1] ?? '';
    const body = match[2] ?? '';
    const name = [attr(attrs, 'classname'), attr(attrs, 'name')].filter((entry) => entry !== undefined && entry.length > 0).join('.');
    if (name.length === 0) continue;
    if (/<error\b/u.test(body)) {
      const errorMatch = /<error\b([^>]*?)(?:\/>|>([\s\S]*?)<\/error>)/u.exec(body);
      const message = errorMatch === null ? undefined : (attr(errorMatch[1] ?? '', 'message') ?? decodeXml(errorMatch[2] ?? '').trim());
      cases.push({ name, status: 'error', ...(message === undefined || message.length === 0 ? {} : { message }) });
    } else if (/<failure\b/u.test(body)) {
      const failureMatch = /<failure\b([^>]*?)(?:\/>|>([\s\S]*?)<\/failure>)/u.exec(body);
      const message = failureMatch === null ? undefined : (attr(failureMatch[1] ?? '', 'message') ?? decodeXml(failureMatch[2] ?? '').trim());
      cases.push({ name, status: 'failed', ...(message === undefined || message.length === 0 ? {} : { message }) });
    } else if (/<skipped\b/u.test(body)) {
      cases.push({ name, status: 'skipped' });
    } else {
      cases.push({ name, status: 'passed' });
    }
  }
  return cases;
}

function parseTap(content: string): CheckReportCase[] {
  const cases: CheckReportCase[] = [];
  const lines = content.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!.trim();
    if (/^Bail out!/iu.test(line)) {
      cases.push({ name: 'bail-out', status: 'error', message: line });
      continue;
    }
    const match = /^(not ok|ok)\b\s*(?:\d+\s*)?(?:-\s*)?(.*)$/u.exec(line);
    if (match === null) continue;
    const ok = match[1] === 'ok';
    const description = match[2] ?? '';
    const directive = /\s+#\s*(SKIP|TODO)\b(.*)$/iu.exec(description);
    const name = (directive === null ? description : description.slice(0, directive.index)).trim();
    if (name.length === 0) continue;
    const diagnostics: string[] = [];
    let inYaml = false;
    for (let next = index + 1; next < lines.length; next += 1) {
      const diagnostic = lines[next]!.trim();
      if (diagnostic === '---') { inYaml = true; continue; }
      if (inYaml) {
        if (diagnostic === '...') { inYaml = false; break; }
        if (diagnostic.length > 0) diagnostics.push(diagnostic);
        continue;
      }
      if (!diagnostic.startsWith('#')) break;
      diagnostics.push(diagnostic.replace(/^#\s*/u, ''));
    }
    const message = diagnostics.length === 0 ? undefined : diagnostics.join('\n');
    if (directive !== null) {
      const kind = directive[1]!.toUpperCase();
      cases.push({ name, status: kind === 'SKIP' ? 'skipped' : 'xfail', ...(message === undefined ? {} : { message }) });
    } else {
      cases.push({ name, status: ok ? 'passed' : 'failed', ...(message === undefined ? {} : { message }) });
    }
  }
  return cases;
}

function normalizeStatus(entry: Record<string, unknown>): CheckReportCaseStatus {
  const raw = String(entry.status ?? entry.state ?? entry.outcome ?? '').toLowerCase();
  if (['passed', 'pass', 'ok', 'success'].includes(raw)) return 'passed';
  if (['failed', 'fail', 'failure'].includes(raw)) return 'failed';
  if (['skipped', 'skip', 'pending'].includes(raw)) return 'skipped';
  if (['xfail', 'todo', 'expected_failure'].includes(raw)) return 'xfail';
  if (['error', 'errored', 'broken'].includes(raw)) return 'error';
  if (entry.passed === true || entry.ok === true) return 'passed';
  if (entry.passed === false || entry.ok === false) return entry.error === true || entry.kind === 'error' ? 'error' : 'failed';
  if (entry.skipped === true) return 'skipped';
  return 'error';
}

function parseJsonReport(content: string): CheckReportCase[] {
  const parsed = JSON.parse(content) as unknown;
  const list = Array.isArray(parsed)
    ? parsed
    : parsed !== null && typeof parsed === 'object'
      ? ((parsed as Record<string, unknown>).tests ?? (parsed as Record<string, unknown>).cases ?? (parsed as Record<string, unknown>).results)
      : undefined;
  if (!Array.isArray(list)) return [];
  const cases: CheckReportCase[] = [];
  for (const item of list) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    const nameValue = entry.name ?? entry.title ?? entry.test ?? entry.description;
    if (typeof nameValue !== 'string' || nameValue.length === 0) continue;
    const status = normalizeStatus(entry);
    const messageValue = entry.message ?? entry.error ?? entry.failure ?? entry.stack;
    const message = typeof messageValue === 'string' ? messageValue : messageValue !== undefined ? JSON.stringify(messageValue) : undefined;
    cases.push({ name: nameValue, status, ...(message === undefined || message.length === 0 ? {} : { message }) });
  }
  return cases;
}

export function parseCheckReport(input: {
  contract: CheckReportContract;
  content: string;
  stale: boolean;
}): CheckReportSummary {
  const base = {
    format: input.contract.format,
    path: input.contract.path,
    digest: createHash('sha256').update(input.content).digest('hex'),
    stale: input.stale,
  };
  try {
    const cases = input.contract.format === 'junit'
      ? parseJunit(input.content)
      : input.contract.format === 'tap'
        ? parseTap(input.content)
        : parseJsonReport(input.content);
    let metrics: Record<string, number> | undefined;
    if (input.contract.format === 'json') {
      try {
        const parsed = JSON.parse(input.content) as unknown;
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const rawMetrics = (parsed as Record<string, unknown>).metrics ?? (parsed as Record<string, unknown>).measurements;
          if (rawMetrics !== null && typeof rawMetrics === 'object' && !Array.isArray(rawMetrics)) {
            const values: Record<string, number> = {};
            for (const [key, value] of Object.entries(rawMetrics as Record<string, unknown>)) {
              if (typeof value === 'number' && Number.isFinite(value)) values[key] = value;
            }
            if (Object.keys(values).length > 0) metrics = values;
          }
        }
      } catch { /* parse error handled by cases */ }
    }
    if (cases.length === 0 && metrics === undefined) return { ...base, cases, parseError: 'REPORT_EMPTY' };
    return { ...base, cases, ...(metrics === undefined ? {} : { metrics }) };
  } catch (error) {
    return { ...base, cases: [], parseError: `REPORT_PARSE_FAILED:${error instanceof Error ? error.message : String(error)}` };
  }
}

export function readCheckReport(input: {
  root: string;
  contract: CheckReportContract;
  startedAt: number;
  existedBefore: boolean;
  beforeMtimeMs?: number | undefined;
}): CheckReportSummary {
  const file = path.resolve(input.root, input.contract.path);
  if (!existsSync(file)) {
    return { format: input.contract.format, path: input.contract.path, digest: '', stale: input.existedBefore, cases: [], parseError: 'REPORT_MISSING' };
  }
  let content: string;
  try {
    const rootReal = realpathSync(input.root);
    const link = lstatSync(file);
    if (link.isSymbolicLink() || !link.isFile()) return { format: input.contract.format, path: input.contract.path, digest: '', stale: true, cases: [], parseError: 'REPORT_NOT_FILE' };
    const real = realpathSync(file);
    const relative = path.relative(rootReal, real);
    if (relative.length === 0 || relative.startsWith('..') || path.isAbsolute(relative)) return { format: input.contract.format, path: input.contract.path, digest: '', stale: true, cases: [], parseError: 'REPORT_OUTSIDE_ROOT' };
    const stat = statSync(file);
    if (!stat.isFile()) return { format: input.contract.format, path: input.contract.path, digest: '', stale: true, cases: [], parseError: 'REPORT_NOT_FILE' };
    if (stat.size > MAX_REPORT_BYTES) return { format: input.contract.format, path: input.contract.path, digest: '', stale: true, cases: [], parseError: 'REPORT_TOO_LARGE' };
    const bytes = readFileSync(file);
    if (bytes.byteLength > MAX_REPORT_BYTES) return { format: input.contract.format, path: input.contract.path, digest: createHash('sha256').update(bytes).digest('hex'), stale: input.existedBefore, cases: [], parseError: 'REPORT_TOO_LARGE' };
    content = bytes.toString('utf8');
  } catch (error) {
    return { format: input.contract.format, path: input.contract.path, digest: '', stale: input.existedBefore, cases: [], parseError: `REPORT_READ_FAILED:${error instanceof Error ? error.message : String(error)}` };
  }
  let afterMtimeMs: number;
  try { afterMtimeMs = statSync(file).mtimeMs; } catch (error) {
    return { format: input.contract.format, path: input.contract.path, digest: '', stale: true, cases: [], parseError: `REPORT_STAT_FAILED:${error instanceof Error ? error.message : String(error)}` };
  }
  const stale = input.beforeMtimeMs !== undefined ? afterMtimeMs <= input.beforeMtimeMs : afterMtimeMs < input.startedAt;
  return parseCheckReport({ contract: input.contract, content, stale });
}

export interface CheckEvidenceView {
  readonly cleanup: 'confirmed' | 'unknown';
  readonly timedOut: boolean;
  readonly signal: string | null;
  readonly exitCode: number | null;
  readonly stderr: string;
  readonly report?: CheckReportSummary | undefined;
}

function matchingCases(summary: CheckReportSummary, expectedCase: string | undefined): readonly CheckReportCase[] {
  if (expectedCase === undefined || expectedCase.length === 0) return summary.cases;
  return summary.cases.filter((entry) => entry.name === expectedCase);
}

function reportHealthy(summary: CheckReportSummary): boolean {
  return summary.stale !== true && summary.parseError === undefined && summary.cases.length > 0;
}

/** Red：真实进程结束 + 已批准退出码 + 可验证报告中的唯一断言失败；未声明报告契约时不可证明，返回 false。 */
export function redAssertionObserved(evidence: CheckEvidenceView, check: CheckDefinition): boolean {
  if (evidence.cleanup !== 'confirmed' || evidence.timedOut || evidence.signal !== null || evidence.exitCode === null) return false;
  if (!(check.redExpectedExitCodes ?? []).includes(evidence.exitCode)) return false;
  const expectedFailure = check.regression?.expectedFailure ?? '';
  if (expectedFailure.length === 0) return false;
  const summary = evidence.report;
  if (summary === undefined || !reportHealthy(summary)) return false;
  if (summary.cases.some((entry) => entry.status === 'error' || entry.status === 'skipped' || entry.status === 'xfail')) return false;
  const matched = matchingCases(summary, check.report?.expectedCase);
  if (check.report?.expectedCase !== undefined && matched.length !== 1) return false;
  if (matched.length !== 1 || matched[0]!.status !== 'failed') return false;
  return (matched[0]!.message ?? '').includes(expectedFailure);
}

/** Green：进程退出码通过；若声明报告契约，要求报告新鲜、匹配用例实际通过且无失败/错误/xfail。 */
export function greenPassed(evidence: CheckEvidenceView, check: CheckDefinition): boolean {
  if (evidence.cleanup !== 'confirmed' || evidence.timedOut || evidence.signal !== null || evidence.exitCode === null) return false;
  if (!check.expectedExitCodes.includes(evidence.exitCode)) return false;
  if (check.report === undefined) return true;
  const summary = evidence.report;
  if (summary === undefined || !reportHealthy(summary)) return false;
  if (summary.cases.some((entry) => entry.status !== 'passed')) return false;
  const matched = matchingCases(summary, check.report.expectedCase);
  if (check.report.expectedCase !== undefined) return matched.length === 1 && matched[0]!.status === 'passed';
  return true;
}
