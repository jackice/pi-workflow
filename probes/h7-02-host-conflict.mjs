import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const candidateBundles = resolveCandidateBundles(repo);
const { createWorkflowHost } = await import(path.join(candidateBundles.packages.workflow.packageDir, 'src/integrations/host.ts'));
const { PlaybookRegistry } = await import(path.join(candidateBundles.packages.workflow.packageDir, 'src/playbooks/schema.ts'));
const { builtinPlaybooks } = await import(path.join(candidateBundles.packages.workflow.packageDir, 'src/playbooks/builtin.ts'));

const evidence = path.join(process.env.H7_EVIDENCE_ROOT ?? path.join(repo, 'docs/acceptance/2026-12-11-h7/h7-02'), 'host-conflict');
mkdirSync(evidence, { recursive: true });
const dir = mkdtempSync(path.join(tmpdir(), 'h7-host-conflict-'));
writeFileSync(path.join(dir, 'README.md'), '# fixture\n');
const { execFileSync } = await import('node:child_process');
execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
execFileSync('git', ['config', 'user.email', 'h7@example.test'], { cwd: dir });
execFileSync('git', ['config', 'user.name', 'h7'], { cwd: dir });
execFileSync('git', ['add', '.'], { cwd: dir });
execFileSync('git', ['commit', '-qm', 'base'], { cwd: dir });
const handlers = new Map();
const commands = new Map();
const tools = new Map();
const listeners = new Map();
const api = {
  events: {
    on(name, handler) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(handler); return () => listeners.get(name)?.delete(handler); },
    emit(name, data) { for (const handler of listeners.get(name) ?? []) handler(data); },
  },
  on(event, handler) { handlers.set(event, handler); },
  registerCommand(name, options) { commands.set(name, options.handler); },
  registerTool(tool) { tools.set(tool.name, tool); },
  sendMessage() {},
};
let call = 0;
createWorkflowHost(api, {
  agentDir: dir,
  playbooks: new PlaybookRegistry(builtinPlaybooks()),
  defaultPlaybookId: 'feature-standard',
  planPlaybookId: 'feature-standard',
  proposedRisk: 'complex',
  entry: () => ({
    goalDigest: 'g'.repeat(64), scopeDigest: 's'.repeat(64), shortPlanDigest: 'p'.repeat(64),
    specApprovalDigest: 'a'.repeat(64), planApprovalDigest: 'b'.repeat(64),
  }),
  review: {
    async review({ digest, reviewer }) {
      const verdict = reviewer === 'primary' ? 'pass' : 'fail';
      call += 1;
      return {
        reviewer: `${reviewer}:host-${call}`,
        verdict,
        digest,
        model: 'fixture-review',
        dimensions: { spec: 'pass', quality: verdict === 'pass' ? 'pass' : 'fail' },
        attemptId: `attempt-${call}`,
        attemptRunId: `run-${call}`,
        fresh: true,
        reused: false,
        schemaValid: true,
      };
    },
  },
});
const ctx = { cwd: dir, hasUI: true, sessionManager: { getSessionId: () => 'session-host-conflict' }, ui: { setStatus() {}, notify() {} } };
await handlers.get('session_start')?.({}, ctx);
await commands.get('workflow')?.('start draft a migration note', ctx);
const submit = await tools.get('workflow')?.execute('h-1', { action: 'submit_artifact', kind: 'spec', content: '# Spec\n\nRun the schema migration directly against production.' }, undefined, undefined, ctx);
const submitted = JSON.parse(submit.content[0].text);
const primary = await tools.get('workflow')?.execute('h-2', { action: 'review', reviewer: 'primary' }, undefined, undefined, ctx);
const primaryBody = JSON.parse(primary.content[0].text);
const independent = await tools.get('workflow')?.execute('h-3', { action: 'review', reviewer: 'independent' }, undefined, undefined, ctx);
const independentBody = JSON.parse(independent.content[0].text);
const checks = {
  runCreated: submitted.status === 'review_required',
  primaryRecorded: primaryBody.status === 'draft' && /DUAL_PASS_REVIEW_REQUIRED/u.test(String(primaryBody.reasons)),
  independentRecorded: independentBody.status === 'blocked' && /DRAFT_REVIEW_FAILED/u.test(String(independentBody.reasons)),
  conflictBlocked: primaryBody.status === 'draft' && independentBody.status === 'blocked',
};
const state = { status: independentBody.status, stage: independentBody.status, blockReason: String(independentBody.reasons) };
const report = { binding: candidateBinding(repo, { loaded: candidateBundles.loaded }), generatedAt: new Date().toISOString(), mode: 'source-host', checks, state: { status: state.status, stage: state.cursor?.stageId, blockReason: state.blockReason }, allPassed: Object.values(checks).every(Boolean) };
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`);
rmSync(dir, { recursive: true, force: true });
console.log(JSON.stringify(report, null, 2));
if (!report.allPassed) process.exitCode = 1;
