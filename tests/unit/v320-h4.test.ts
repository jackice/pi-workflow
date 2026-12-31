import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WorkflowEngine, type AgentPort, type ManagedRun, type ReviewerPort } from '../../src/workflow/engine.ts';
import { parseWorkflowYaml } from '../../src/workflow/yaml.ts';
import { compileVariant, validateWorkflowDefinition, type ManagedDefinition, type Risk } from '../../src/workflow/schema.ts';
import { captureGitBaseline } from '../../src/workflow/scope.ts';
import { captureWorkspaceDelta, validateFormalWritePaths } from '../../src/workflow/workspace-baseline.ts';
import { validateDocumentDelivery, validateHtmlDocument } from '../../src/workflow/document-validator.ts';
import { buildFileDeliveryReceipt, buildReportDeliveryReceipt, verifyFileDeliveryReceipt } from '../../src/workflow/delivery-receipt.ts';

function definitionOf(id: string): ManagedDefinition {
  const def = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows', `${id}.yaml`), 'utf8')));
  assert.equal(def.execution, 'managed');
  return def as ManagedDefinition;
}

function fixture(options: { readonly git: boolean; readonly name: string }): { root: string; project: string; agentDir: string } {
  const root = mkdtempSync(path.join(tmpdir(), `v320-h4-${options.name}-`));
  const project = path.join(root, 'project');
  const agentDir = path.join(root, 'agent');
  mkdirSync(path.join(project, 'docs'), { recursive: true });
  mkdirSync(path.join(agentDir, 'workflows'), { recursive: true });
  writeFileSync(path.join(project, 'README.md'), 'h4 baseline\n');
  if (options.git) {
    const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
    git('init', '-q');
    git('config', 'user.email', 'h4@example.test');
    git('config', 'user.name', 'H4');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
  }
  return { root, project, agentDir };
}

function passReviewer(): ReviewerPort {
  let calls = 0;
  return {
    async review(input) {
      calls += 1;
      const coverage = [...new Set([...input.changedPaths, input.target.split('@')[0] ?? input.target, ...(input.inputs ?? []).map((item) => item.id)])];
      return {
        raw: { version: 1, verdict: 'pass', dimensions: { spec: 'pass', quality: 'pass' }, summary: 'ok', findings: [], coverage, reviewedPackageDigest: input.packageDigest },
        attempt: { runId: 'h4-review', attemptId: `r-${calls}` },
        fresh: true,
      };
    },
  };
}

function agentPortFor(planBody: string): AgentPort {
  return {
    async run(input) {
      if (input.output.type === 'spec') return { content: { summary: 'spec', design: 'design', acceptance: ['a'], risks: [] } };
      if (input.output.type === 'plan') return { content: { tasks: [{ id: 't1', title: 't1', brief: 'deliver', dependencies: [], ownedPaths: ['docs/article.html'], acceptance: ['a'], checkIds: [] }] } };
      if (input.output.type === 'document' || input.output.type === 'report') return { content: { body: planBody, coverage: ['research'], evidenceRefs: ['README.md'] } };
      return { content: { body: planBody, coverage: [], evidenceRefs: [] } };
    },
  };
}

async function drive(engine: WorkflowEngine, run: ManagedRun, contentFor: (stage: any, run: ManagedRun) => unknown): Promise<ManagedRun> {
  let result = await engine.advance(run);
  for (let step = 0; step < 100 && result.action !== 'completed' && result.action !== 'blocked'; step += 1) {
    const stage = result.run.stages.find((entry) => entry.id === result.run.cursor.stageId)!;
    if (result.action === 'awaiting-delivery') {
      const artifact = [...result.run.artifacts].reverse().find((entry) => entry.id === 'final-copy' && entry.type === 'document')
        ?? [...result.run.artifacts].reverse().find((entry) => entry.type === 'document')
        ?? [...result.run.artifacts].reverse().find((entry) => entry.type === 'report')
        ?? [...result.run.artifacts].reverse().find((entry) => entry.type !== 'review' && entry.type !== 'findings');
      const content = artifact?.content !== null && typeof artifact?.content === 'object' && !Array.isArray(artifact?.content)
        ? (artifact.content as Record<string, unknown>).body
        : undefined;
      const sealed = engine.recordResponseDelivery(result.run.id, { text: typeof content === 'string' ? content : 'response body', messageRef: 'test-delivery', delivered: true });
      if (sealed === undefined) throw new Error('response delivery seal failed');
      result = { run: sealed, action: sealed.status === 'completed' ? 'completed' : 'blocked', ...(sealed.blockReason === undefined ? {} : { reason: sealed.blockReason }) };
      continue;
    }
    if (result.action === 'awaiting-approval') {
      result = await engine.approve(result.run, stage.id, result.run.approvalChallenge?.challengeId);
      continue;
    }
    if (result.action !== 'awaiting-submit') throw new Error(`unexpected state ${result.action} at ${stage.id}/${result.run.cursor.step}`);
    if (stage.kind === 'agent' && stage.agent === 'main') {
      result = await engine.submit(result.run, { content: contentFor(stage, result.run) });
      continue;
    }
    if (stage.kind === 'task-loop' && (result.run.delivery === 'document' || stage.strategy === 'inline')) {
      contentFor(stage, result.run);
      result = await engine.submit(result.run, { phase: 'green' });
      continue;
    }
    throw new Error(`unexpected stage ${stage.id}/${stage.kind}`);
  }
  return result.run;
}

test('[v320-H4 baseline] non-Git baseline, traversal, symlink escape, scope and drift detection', () => {
  const f = fixture({ git: false, name: 'baseline' });
  try {
    writeFileSync(path.join(f.project, 'article.html'), '<html><body><p>ok</p></body></html>');
    const before = captureGitBaseline(f.project);
    assert.equal(before.kind, 'non-git');
    assert.ok(before.changedPaths.includes('article.html'));
    const delta = captureWorkspaceDelta(before, f.project);
    assert.deepEqual(delta.changedPaths, []);
    writeFileSync(path.join(f.project, 'article.html'), '<html><body><p>changed</p></body></html>');
    assert.deepEqual(captureWorkspaceDelta(before, f.project).changedPaths, ['article.html']);

    const ok = validateFormalWritePaths({ root: f.project, paths: ['docs/media.html'], allowedPaths: ['docs/**'], requestedPaths: ['docs/media.html'] });
    assert.equal(ok.ok, true);
    const overwrite = validateFormalWritePaths({ root: f.project, paths: ['article.html'], allowedPaths: ['article.html', 'docs/**'], requestedPaths: ['article.html'] });
    assert.equal(overwrite.ok, true);
    for (const bad of ['../outside.html', '/etc/passwd', 'README.md']) {
      const rejected = validateFormalWritePaths({ root: f.project, paths: [bad], allowedPaths: ['docs/**'], requestedPaths: ['docs/media.html'] });
      assert.equal(rejected.ok, false, bad);
    }
    const outside = path.join(f.root, 'outside');
    mkdirSync(outside, { recursive: true });
    symlinkSync(outside, path.join(f.project, 'docs', 'escape'));
    const escaped = validateFormalWritePaths({ root: f.project, paths: ['docs/escape/file.html'], allowedPaths: ['docs/**'], requestedPaths: ['docs/escape/file.html'] });
    assert.equal(escaped.ok, false);
    assert.match(escaped.reason, /SYMLINK_OUTSIDE_ROOT|PATH_OUTSIDE_ROOT/u);
    mkdirSync(path.join(f.project, 'src'), { recursive: true });
    writeFileSync(path.join(f.project, 'src', 'secret.txt'), 'secret\n');
    symlinkSync('../src', path.join(f.project, 'docs', 'alias-dir'));
    symlinkSync('../README.md', path.join(f.project, 'docs', 'alias-file.md'));
    symlinkSync('/tmp/outside-dangling-h4', path.join(f.project, 'docs', 'dangling.md'));
    for (const bad of ['docs/alias-dir/secret.txt', 'docs/alias-file.md', 'docs/dangling.md']) {
      const rejected = validateFormalWritePaths({ root: f.project, paths: [bad], allowedPaths: ['docs/**'], requestedPaths: [bad] });
      assert.equal(rejected.ok, false, bad);
      assert.match(rejected.reason, /SYMLINK_OUTSIDE_ROOT|PATH_OUT_OF_SCOPE|PATH_NOT_REQUESTED/u);
    }
    symlinkSync('link2', path.join(f.project, 'docs', 'link-chain'));
    symlinkSync('/tmp/outside-chain-h4', path.join(f.project, 'docs', 'link2'));
    for (const requested of [[], ['docs/link-chain']]) {
      const chained = validateFormalWritePaths({ root: f.project, paths: ['docs/link-chain'], allowedPaths: ['docs/**'], ...(requested.length === 0 ? {} : { requestedPaths: requested }) });
      assert.equal(chained.ok, false);
      assert.match(chained.reason, /SYMLINK_OUTSIDE_ROOT|PATH_OUTSIDE_ROOT|PATH_OUT_OF_SCOPE|PATH_NOT_REQUESTED/u);
    }
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v320-H4 baseline-dirty] Git pre-existing dirty/untracked files are excluded from document delta and delivery checks', async () => {
  const f = fixture({ git: true, name: 'baseline-dirty' });
  const htmlBody = '<html><body><h1>Article</h1><p>Body content</p></body></html>';
  try {
    writeFileSync(path.join(f.project, 'README.md'), 'h4 user dirty edit\n');
    writeFileSync(path.join(f.project, 'docs', 'leftover.md'), 'user untracked note\n');
    const responseEngine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: agentPortFor(htmlBody) });
    const responseRun = responseEngine.create({
      sessionId: 's1', goal: 'write article', loaded: { id: 'writing', definition: definitionOf('writing') },
      risk: 'simple', root: f.project, allowedPaths: ['docs/**'], target: 'response', requestedPaths: [],
    });
    const response = await drive(responseEngine, responseRun, (stage) => stage.output?.type === 'document' ? { body: htmlBody, coverage: [], evidenceRefs: [] } : { body: 'report', coverage: [], evidenceRefs: [] });
    assert.equal(response.status, 'completed', response.blockReason);

    writeFileSync(path.join(f.project, '.gitignore'), 'docs/ignored-response.md\n');
    const ignoredEngine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: agentPortFor(htmlBody) });
    const ignoredRun = ignoredEngine.create({
      sessionId: 's-ignored', goal: 'write article', loaded: { id: 'writing', definition: definitionOf('writing') },
      risk: 'simple', root: f.project, allowedPaths: ['docs/**'], target: 'response', requestedPaths: [],
    });
    const ignoredResponse = await drive(ignoredEngine, ignoredRun, (stage) => {
      if (stage.output?.type === 'document') writeFileSync(path.join(f.project, 'docs', 'ignored-response.md'), 'ignored write\n');
      return stage.output?.type === 'document' ? { body: htmlBody, coverage: [], evidenceRefs: [] } : { body: 'report', coverage: [], evidenceRefs: [] };
    });
    assert.equal(ignoredResponse.status, 'blocked');
    assert.match(ignoredResponse.blockReason ?? '', /RESPONSE_TARGET_FILE_WRITE/u);

    writeFileSync(path.join(f.project, 'docs', 'article.html'), 'old user draft\n');
    const fileEngine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: agentPortFor(htmlBody) });
    const fileRun = fileEngine.create({
      sessionId: 's2', goal: 'write html article to docs/article.html', loaded: { id: 'writing', definition: definitionOf('writing') },
      risk: 'simple', root: f.project, allowedPaths: ['docs/**'], target: 'project-file', requestedPaths: ['docs/article.html'],
    });
    const delivered = await drive(fileEngine, fileRun, (stage) => {
      if (stage.output?.type === 'document') return { body: htmlBody, coverage: [], evidenceRefs: [] };
      if (stage.kind === 'task-loop') writeFileSync(path.join(f.project, 'docs', 'article.html'), htmlBody);
      return { body: 'report', coverage: [], evidenceRefs: [] };
    });
    assert.equal(delivered.status, 'completed', delivered.blockReason);
    assert.equal(readFileSync(path.join(f.project, 'docs', 'article.html'), 'utf8'), htmlBody);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v320-H4 validator] HTML structure, UTF-8, empty, scope, final-copy consistency and receipt drift', () => {
  const f = fixture({ git: false, name: 'validator' });
  try {
    const htmlBody = '<html><body><h1>Title</h1><p>Real content</p></body></html>';
    writeFileSync(path.join(f.project, 'docs', 'article.html'), htmlBody);
    const valid = validateDocumentDelivery({
      root: f.project,
      target: 'project-file',
      goal: 'write html',
      requestedPaths: ['docs/article.html'],
      allowedPaths: ['docs/**'],
      finalCopy: { content: { body: htmlBody, coverage: ['research'], evidenceRefs: [] } },
      runId: 'r1',
      epoch: 1,
    });
    assert.equal(valid.ok, true, valid.ok ? '' : valid.reason);
    if (valid.ok) {
      assert.equal(valid.receipt.kind, 'project-file');
      assert.equal(valid.receipt.files?.[0]?.format, 'html');
      assert.equal(valid.receipt.files?.[0]?.path, 'docs/article.html');
      assert.ok((valid.receipt.files?.[0]?.checkerIds.length ?? 0) >= 1);
    }

    const badHtml = validateHtmlDocument('<html><body><div>broken</body></html>');
    assert.equal(badHtml.ok, false);
    assert.match(badHtml.reason ?? '', /DELIVERY_HTML_TAG_MISMATCH/u);
    assert.equal(validateHtmlDocument('<html><body>   </body></html>').ok, false);
    assert.equal(validateHtmlDocument('<div>not a full document</div>').ok, false);

    writeFileSync(path.join(f.project, 'docs', 'article.html'), '   ');
    const empty = validateDocumentDelivery({ root: f.project, target: 'project-file', goal: 'write', requestedPaths: ['docs/article.html'], allowedPaths: ['docs/**'], finalCopy: { content: { body: 'x' } } });
    assert.equal(empty.ok, false);
    assert.match(empty.reason, /DELIVERY_FILE_EMPTY/u);

    writeFileSync(path.join(f.project, 'docs', 'article.html'), Buffer.from([0xff, 0xfe, 0x00]));
    const encoding = validateDocumentDelivery({ root: f.project, target: 'project-file', goal: 'write', requestedPaths: ['docs/article.html'], allowedPaths: ['docs/**'], finalCopy: { content: { body: 'x' } } });
    assert.equal(encoding.ok, false);
    assert.match(encoding.reason, /DELIVERY_ENCODING_INVALID/u);

    writeFileSync(path.join(f.project, 'docs', 'article.html'), htmlBody);
    const stale = validateDocumentDelivery({ root: f.project, target: 'project-file', goal: 'write', requestedPaths: ['docs/article.html'], allowedPaths: ['docs/**'], finalCopy: { content: { body: '<html><body><p>new version</p></body></html>' } } });
    assert.equal(stale.ok, false);
    assert.match(stale.reason, /DELIVERY_CONTENT_MISMATCH/u);

    const outside = validateDocumentDelivery({ root: f.project, target: 'project-file', goal: 'write', requestedPaths: ['../outside.html'], allowedPaths: ['docs/**'], finalCopy: { content: { body: 'x' } } });
    assert.equal(outside.ok, false);

    const response = validateDocumentDelivery({ root: f.project, target: 'response', goal: 'write', requestedPaths: [], allowedPaths: ['docs/**'], finalCopy: { content: { body: 'response body' } } });
    assert.equal(response.ok, true);
    if (response.ok) assert.equal(response.receipt.kind, 'response');

    const optionalHtml = '<html><body><ul><li>one<li>two</ul><p>alpha<p>beta</body></html>';
    assert.equal(validateHtmlDocument(optionalHtml).ok, true);
    assert.equal(validateHtmlDocument('<html><body><div title="</div>">text</div></body></html>').ok, true);
    assert.equal(validateHtmlDocument('<html><body><textarea><div>not a tag</div></textarea></body></html>').ok, true);
    assert.equal(validateHtmlDocument('<html><body><script>if (a < b) {}</script><p>ok</p></body></html>').ok, true);
    assert.equal(validateHtmlDocument('<html><body><p><span>x<p>y</body></html>').ok, true);
    assert.equal(validateHtmlDocument('<html><body><p>a<em>b<div>c</div></body></html>').ok, true);
    assert.equal(validateHtmlDocument('<html><body><noscript><span>x</noscript></body></html>').ok, true);
    for (const valid of [
      '<!doctype html><html><body><main><p>Hello <em>world</p></main></body></html>',
      '<!doctype html><html><body><p><span>x</p></body></html>',
      '<!doctype html><html><body><ul><li><span>x</li></ul></body></html>',
      '<!doctype html><html><head><title>x</title><body><p>hi</p></body></html>',
      '<!doctype html><html><head><title>x</title></head><body><p>hi</p>',
    ]) {
      assert.equal(validateHtmlDocument(valid).ok, true, valid);
    }
    const unclosedHtml = '<html><body><h1>broken</body></html>';
    assert.equal(validateHtmlDocument(unclosedHtml).ok, false);
    assert.match(validateHtmlDocument(unclosedHtml).reason ?? '', /DELIVERY_HTML_TAG_MISMATCH/u);
    const reportReceipt = buildReportDeliveryReceipt({ runId: 'r1', epoch: 1, contentDigest: 'digest', artifactId: 'report-1' });
    assert.equal(reportReceipt.deliveryStatus, 'pending');
    assert.equal(reportReceipt.readback, true);
    assert.equal(reportReceipt.artifactId, 'report-1');
    assert.equal(reportReceipt.messageRef, undefined);

    const receipt = buildFileDeliveryReceipt({ root: f.project, paths: ['docs/article.html'], target: 'project-file', runId: 'r1', epoch: 1, checkerIds: ['readback'] });
    assert.equal(receipt.ok, true);
    if (receipt.ok) {
      assert.equal(verifyFileDeliveryReceipt(receipt.receipt, f.project).ok, true);
      writeFileSync(path.join(f.project, 'docs', 'article.html'), `${htmlBody}<!-- drift -->`);
      const drift = verifyFileDeliveryReceipt(receipt.receipt, f.project);
      assert.equal(drift.ok, false);
      assert.match(drift.reason ?? '', /DELIVERY_HASH_DRIFT|DELIVERY_SIZE_DRIFT/u);
    }
    const truncated = validateDocumentDelivery({
      root: f.project,
      target: 'project-file',
      goal: 'write markdown',
      requestedPaths: ['docs/note.md'],
      allowedPaths: ['docs/**'],
      finalCopy: { content: { body: '# Title' } },
    });
    writeFileSync(path.join(f.project, 'docs', 'note.md'), '# Title\n\nLong body\n');
    const mismatch = validateDocumentDelivery({
      root: f.project,
      target: 'project-file',
      goal: 'write markdown',
      requestedPaths: ['docs/note.md'],
      allowedPaths: ['docs/**'],
      finalCopy: { content: { body: '# Title' } },
    });
    assert.equal(truncated.ok, false);
    assert.equal(mismatch.ok, false);
    if (!mismatch.ok) assert.match(mismatch.reason, /DELIVERY_CONTENT_MISMATCH/u);
    writeFileSync(path.join(f.project, 'docs', 'table.csv'), 'completely wrong stale content');
    const csvStale = validateDocumentDelivery({
      root: f.project, target: 'project-file', goal: 'write csv', requestedPaths: ['docs/table.csv'], allowedPaths: ['docs/**'],
      finalCopy: { content: { body: 'a,b\n1,2\n' } },
    });
    assert.equal(csvStale.ok, false);
    if (!csvStale.ok) assert.match(csvStale.reason, /DELIVERY_CONTENT_MISMATCH/u);
    writeFileSync(path.join(f.project, 'docs', 'table.csv'), '   \n');
    const csvBlank = validateDocumentDelivery({
      root: f.project, target: 'project-file', goal: 'write csv', requestedPaths: ['docs/table.csv'], allowedPaths: ['docs/**'],
      finalCopy: { content: { body: '   \n' } },
    });
    assert.equal(csvBlank.ok, false);
    writeFileSync(path.join(f.project, 'docs', 'data.json'), '{ invalid');
    const badJson = validateDocumentDelivery({
      root: f.project, target: 'project-file', goal: 'write json', requestedPaths: ['docs/data.json'], allowedPaths: ['docs/**'],
      finalCopy: { content: { body: '{ invalid' } },
    });
    assert.equal(badJson.ok, false);
    assert.match(badJson.reason, /DELIVERY_JSON_INVALID/u);
    const customComplex = validateWorkflowDefinition(parseWorkflowYaml(`version: 3
id: custom-doc-complex
name: Custom Doc Complex
description: custom complex document delivery
execution: managed
access: write
delivery: document
targets: [project-file]
risk: { minimum: complex }
variants:
  complex:
    strategy: inline
    requires: [independent-review]
    stages:
      - { id: draft, kind: agent, agent: main, task: draft, output: { id: draft, type: document } }
      - { id: deliver-file, kind: task-loop, agent: main, reviewer: reviewer, strategy: inline, when: project-output }
      - { id: verify, kind: verify, scope: integration }
      - { id: final-review, kind: review, agent: reviewer, target: review-input }
      - { id: complete, kind: complete }
`));
    assert.equal(compileVariant(customComplex, 'complex', 'project-file').effectiveStrategy, 'inline');
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v320-H4 matrix] six writing risk×target branches complete on Git and non-Git projects with real delivery receipts', async () => {
  const htmlBody = '<html><body><h1>Article</h1><p>Body content</p></body></html>';
  for (const git of [true, false]) {
    for (const risk of ['simple', 'standard', 'complex'] as Risk[]) {
      for (const target of ['response', 'project-file'] as const) {
        const f = fixture({ git, name: `matrix-${git ? 'git' : 'nongit'}-${risk}-${target}` });
        try {
          const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: agentPortFor(htmlBody) });
          const run = engine.create({
            sessionId: 's1',
            goal: target === 'project-file' ? 'write html article to docs/article.html' : 'write html article',
            loaded: { id: 'writing', definition: definitionOf('writing') },
            risk,
            root: f.project,
            allowedPaths: ['docs/**', 'README.md'],
            target,
            requestedPaths: target === 'project-file' ? ['docs/article.html'] : [],
          });
          const completed = await drive(engine, run, (stage) => {
            if (stage.output?.type === 'document') return { body: htmlBody, coverage: ['research'], evidenceRefs: ['README.md'] };
            if (stage.kind === 'task-loop' && target === 'project-file') {
              writeFileSync(path.join(f.project, 'docs', 'article.html'), htmlBody);
            }
            return { body: stage.kind === 'task-loop' ? '' : 'report body', coverage: ['README.md'], evidenceRefs: ['README.md'] };
          });
          assert.equal(completed.status, 'completed', `${git}/${risk}/${target}: ${completed.blockReason}`);
          const eventLog = readFileSync(path.join(f.agentDir, 'workflows', 'v3', 'runs', completed.id, 'events.jsonl'), 'utf8');
          assert.match(eventLog, /DELIVERY_RECHECKED/u);
          if (target === 'project-file') {
            assert.equal(completed.deliveryReceipt?.kind, 'project-file');
            assert.deepEqual(completed.deliveryReceipt?.files?.map((file) => file.path), ['docs/article.html']);
            assert.equal(readFileSync(path.join(f.project, 'docs', 'article.html'), 'utf8'), htmlBody);
          } else {
            assert.equal(completed.deliveryReceipt?.kind, 'response');
            assert.equal(existsSync(path.join(f.project, 'docs', 'article.html')), false);
          }
        } finally { rmSync(f.root, { recursive: true, force: true }); }
      }
    }
  }
});

test('[v320-H4 negatives] bad HTML, stale/empty/wrong-path files, response file writes, unreviewed polish and code non-Git are blocked', async () => {
  const scenarios: Array<{ name: string; target: 'response' | 'project-file'; body: string; write?: string; file?: string; expect: RegExp }> = [
    { name: 'bad-html', target: 'project-file', body: '<html><body><h1>broken</body></html>', write: '<html><body><h1>broken</body></html>', file: 'docs/article.html', expect: /DELIVERY_HTML|DELIVERY_CONTENT_MISMATCH/u },
    { name: 'empty-file', target: 'project-file', body: 'text', write: '   ', file: 'docs/article.md', expect: /DELIVERY_FILE_EMPTY/u },
    { name: 'stale-file', target: 'project-file', body: 'new text', write: 'old text', file: 'docs/article.md', expect: /DELIVERY_CONTENT_MISMATCH/u },
    { name: 'response-write', target: 'response', body: 'response-only body', write: 'unexpected file', file: 'docs/article.md', expect: /RESPONSE_TARGET_FILE_WRITE/u },
  ];
  for (const scenario of scenarios) {
    const f = fixture({ git: false, name: scenario.name });
    try {
      const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: agentPortFor(scenario.body) });
      const run = engine.create({
        sessionId: 's1',
        goal: scenario.target === 'project-file' ? `write to ${scenario.file ?? 'docs/article.md'}` : 'write response',
        loaded: { id: 'writing', definition: definitionOf('writing') },
        risk: 'simple',
        root: f.project,
        allowedPaths: ['docs/**'],
        target: scenario.target,
        requestedPaths: scenario.target === 'project-file' ? [scenario.file ?? 'docs/article.md'] : [],
      });
      const result = await drive(engine, run, (stage) => {
        if (scenario.write !== undefined && (stage.kind === 'task-loop' || (scenario.name === 'response-write' && stage.id === 'polish'))) {
          writeFileSync(path.join(f.project, scenario.file ?? 'docs/article.md'), scenario.write);
        }
        return { body: stage.output?.type === 'document' ? scenario.body : 'report body', coverage: [], evidenceRefs: [] };
      });
      assert.equal(result.status, 'blocked', `${scenario.name}: ${result.status}`);
      assert.match(result.blockReason ?? '', scenario.expect, `${scenario.name}: ${result.blockReason}`);
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  }

  const missingPath = fixture({ git: false, name: 'missing-path' });
  try {
    const engine = new WorkflowEngine({ agentDir: missingPath.agentDir, reviewer: passReviewer(), agentPort: agentPortFor('body') });
    const run = engine.create({ sessionId: 's1', goal: 'save doc', loaded: { id: 'writing', definition: definitionOf('writing') }, risk: 'simple', root: missingPath.project, allowedPaths: ['docs/**'], target: 'project-file' });
    const blocked = await drive(engine, run, () => ({ body: 'body', coverage: [], evidenceRefs: [] }));
    assert.equal(blocked.status, 'blocked');
    assert.match(blocked.blockReason ?? '', /DELIVERY_PATH_REQUIRED/u);
  } finally { rmSync(missingPath.root, { recursive: true, force: true }); }

  const premature = fixture({ git: false, name: 'premature' });
  try {
    const html = '<html><body><p>early</p></body></html>';
    const engine = new WorkflowEngine({ agentDir: premature.agentDir, reviewer: passReviewer(), agentPort: agentPortFor(html) });
    const run = engine.create({ sessionId: 's1', goal: 'write to docs/article.html', loaded: { id: 'writing', definition: definitionOf('writing') }, risk: 'simple', root: premature.project, allowedPaths: ['docs/**'], target: 'project-file', requestedPaths: ['docs/article.html'] });
    const blocked = await drive(engine, run, (stage) => {
      if (stage.id === 'draft') writeFileSync(path.join(premature.project, 'docs', 'article.html'), html);
      return { body: stage.output?.type === 'document' ? html : 'report', coverage: [], evidenceRefs: [] };
    });
    assert.equal(blocked.status, 'blocked');
    assert.match(blocked.blockReason ?? '', /PREMATURE_DELIVERY_WRITE/u);
  } finally { rmSync(premature.root, { recursive: true, force: true }); }

  const unreviewed = fixture({ git: false, name: 'unreviewed' });
  try {
    const bodyDraft = '<html><body><p>draft reviewed</p></body></html>';
    const bodyFinal = '<html><body><p>polished unreviewed</p></body></html>';
    const engine = new WorkflowEngine({ agentDir: unreviewed.agentDir, reviewer: passReviewer(), agentPort: agentPortFor(bodyDraft) });
    const strippedBase = definitionOf('writing');
    const strippedSimpleSource = strippedBase.variants.simple!;
    const strippedSimple = { ...strippedSimpleSource, stages: strippedSimpleSource.stages.filter((stage) => stage.id !== 'final-review') };
    const strippedDefinition = { ...strippedBase, variants: { ...strippedBase.variants, simple: strippedSimple } } as typeof strippedBase;
    const run = engine.create({ sessionId: 's1', goal: 'write to docs/article.html', loaded: { id: 'writing', definition: strippedDefinition }, risk: 'simple', root: unreviewed.project, allowedPaths: ['docs/**'], target: 'project-file', requestedPaths: ['docs/article.html'] });
    const blocked = await drive(engine, run, (stage) => {
      if (stage.kind === 'task-loop') writeFileSync(path.join(unreviewed.project, 'docs', 'article.html'), bodyFinal);
      return { body: stage.output?.type === 'document' ? (stage.id === 'polish' ? bodyFinal : bodyDraft) : 'report', coverage: [], evidenceRefs: [] };
    });
    assert.equal(blocked.status, 'blocked');
    assert.match(blocked.blockReason ?? '', /FINAL_COPY_UNREVIEWED/u);
  } finally { rmSync(unreviewed.root, { recursive: true, force: true }); }

  const code = fixture({ git: false, name: 'code-nongit' });
  try {
    writeFileSync(path.join(code.agentDir, 'workflows', 'checks.json'), JSON.stringify({
      unit: {
        id: 'unit', argv: ['node', 'check.mjs'], cwd: '.', timeoutMs: 1000,
        expectedExitCodes: [0], redExpectedExitCodes: [1], purpose: 'local-test', phase: 'red-green',
        dispatchInputs: ['check.mjs'],
        report: { format: 'tap', path: '.test-output/unit.tap', expectedCase: 'unit adds' },
        regression: { id: 'unit', expectedFailure: 'unit broken', testInputs: ['check.mjs'] },
      },
    }));
    const engine = new WorkflowEngine({ agentDir: code.agentDir });
    assert.throws(() => engine.create({ sessionId: 's1', goal: 'fix bug', loaded: { id: 'feature', definition: definitionOf('feature') }, risk: 'simple', root: code.project, allowedPaths: ['README.md'] }), (error: unknown) => /G0_GIT_REQUIRED/u.test(String(error)));
  } finally { rmSync(code.root, { recursive: true, force: true }); }
});

test('[v320-H4 response-receipt] Host binds visible assistant message and blocks failed delivery', async () => {
  const { makeTestHost } = await import('../e2e/host-helpers.ts');
  const runResponseHost = async (deliveredText: string | undefined, withToolCall = false, withRestart = false, lateWrite = false, sideEffectTool?: string) => {
    const host = makeTestHost({ noUI: true, deps: { reviewer: passReviewer() } });
    const git = (...args: string[]) => execFileSync('git', ['-C', host.project, ...args], { encoding: 'utf8' });
    git('init', '-q');
    git('config', 'user.email', 'h4@example.test');
    git('config', 'user.name', 'H4');
    writeFileSync(path.join(host.project, 'README.md'), 'h4 baseline\n');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({
      preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md'], maxRisk: 'complex' }],
    }));
    host.start(true, host.project);
    await host.command('use', 'writing');
    host.input('rpc', '写一篇文章');
    await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    const runsDir = path.join(host.agentDir, 'workflows', 'v3', 'runs');
    for (let step = 0; step < 12; step += 1) {
      const runId = (await import('node:fs')).readdirSync(runsDir)[0]!;
      const state = JSON.parse(readFileSync(path.join(runsDir, runId, 'state.json'), 'utf8')).state as Record<string, any>;
      if (state.status === 'completed' || state.status === 'finalizing') break;
      if (state.status === 'blocked') throw new Error(`unexpected blocked: ${state.blockReason}`);
      const submitted = await host.tool({ action: 'submit', content: { body: 'response body', coverage: [], evidenceRefs: [] } }, host.ctx);
      assert.equal(submitted.isError ?? false, false, String(submitted.content?.[0]?.text ?? ''));
    }
    const runId = (await import('node:fs')).readdirSync(runsDir)[0]!;
    const pending = JSON.parse(readFileSync(path.join(runsDir, runId, 'state.json'), 'utf8')).state as Record<string, any>;
    assert.equal(pending.status, 'finalizing');
    assert.equal(pending.deliveryReceipt.kind, 'response');
    assert.equal(pending.deliveryReceipt.deliveryStatus, 'pending');
    assert.equal(new WorkflowEngine({ agentDir: host.agentDir }).load(runId)?.status, 'finalizing');
    assert.equal(host.toolCall('write', { path: 'docs/late.md', content: 'x' }), undefined);
    if (lateWrite) {
      mkdirSync(path.join(host.project, 'docs'), { recursive: true });
      writeFileSync(path.join(host.project, 'docs', 'late.md'), 'late write\n');
    }
    let handlers = host.handlers;
    let deliveryCtx = host.ctx;
    if (withRestart) {
      const { createV3WorkflowHost } = await import('../../src/workflow/host.ts');
      const restartHandlers = new Map<string, (event: any, ctx: any) => unknown>();
      const restartCtx: any = {
        cwd: host.project,
        isProjectTrusted: () => false,
        sessionManager: { getSessionId: () => 'session-test', getLeafId: () => 'leaf-restart' },
      };
      const restartPi: any = {
        on(event: string, handler: (event: any, ctx: any) => unknown) { restartHandlers.set(event, handler); return () => undefined; },
        registerCommand() {},
        registerTool() {},
        getActiveTools() { return ['read', 'write']; },
        setActiveTools() {},
      };
      createV3WorkflowHost(restartPi, {
        agentDir: host.agentDir,
        roleRegistry: ['architect', 'design-reviewer', 'editorial-reviewer', 'evidence-verifier', 'implementer', 'investigator', 'planner', 'reviewer', 'writer'],
      });
      await restartHandlers.get('session_start')?.({}, restartCtx);
      handlers = restartHandlers as typeof host.handlers;
      deliveryCtx = restartCtx;
      handlers.get('input')?.({ source: 'rpc', text: 'continue response delivery' }, deliveryCtx);
      const recoveredPrompt = await handlers.get('before_agent_start')?.({ messageType: 'user', systemPrompt: 'BASE' }, deliveryCtx);
      assert.match(String((recoveredPrompt as { systemPrompt?: string } | undefined)?.systemPrompt ?? ''), /response body/u);
    }
    if (deliveredText === undefined) {
      handlers.get('agent_settled')?.({}, deliveryCtx);
    } else if (sideEffectTool !== undefined) {
      handlers.get('message_end')?.({
        message: {
          role: 'assistant',
          id: 'assistant-side-effect',
          content: [{ type: 'text', text: deliveredText }, { type: 'toolCall', name: sideEffectTool, arguments: { path: 'docs/late.md' } }],
        },
      }, deliveryCtx);
      const midState = JSON.parse(readFileSync(path.join(runsDir, runId, 'state.json'), 'utf8')).state as Record<string, any>;
      assert.equal(midState.status, 'finalizing');
      assert.equal(host.toolCall(sideEffectTool, { path: 'docs/late.md' }), undefined);
      handlers.get('message_end')?.({ message: { role: 'assistant', id: 'assistant-msg-2', content: [{ type: 'text', text: deliveredText }] } }, deliveryCtx);
    } else {
      const content = withToolCall
        ? [{ type: 'text', text: deliveredText }, { type: 'toolCall', name: 'read', arguments: {} }]
        : [{ type: 'text', text: deliveredText }];
      handlers.get('message_end')?.({ message: { role: 'assistant', id: 'assistant-msg-1', content } }, deliveryCtx);
    }
    const finalState = JSON.parse(readFileSync(path.join(runsDir, runId, 'state.json'), 'utf8')).state as Record<string, any>;
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
    return finalState;
  };

  const delivered = await runResponseHost('response body');
  assert.equal(delivered.status, 'completed');
  assert.equal(delivered.deliveryReceipt.deliveryStatus, 'delivered');
  assert.equal(delivered.deliveryReceipt.messageRef, 'assistant-msg-1');
  assert.equal(typeof delivered.deliveryReceipt.contentDigest, 'string');
  const deliveredWithTool = await runResponseHost('response body', true);
  assert.equal(deliveredWithTool.status, 'completed');
  assert.equal(deliveredWithTool.deliveryReceipt.deliveryStatus, 'delivered');
  const deliveredAfterRestart = await runResponseHost('response body', false, true);
  assert.equal(deliveredAfterRestart.status, 'completed');
  assert.equal(deliveredAfterRestart.deliveryReceipt.deliveryStatus, 'delivered');
  const lateWriteResult = await runResponseHost('response body', false, false, true);
  assert.equal(lateWriteResult.status, 'blocked');
  assert.match(lateWriteResult.blockReason ?? '', /RESPONSE_TARGET_FILE_WRITE|FINALIZE_RECONCILE_REQUIRED:snapshot_drift/u);
  const sideEffectResult = await runResponseHost('response body', false, false, false, 'write');
  assert.equal(sideEffectResult.status, 'completed');
  assert.equal(sideEffectResult.deliveryReceipt.deliveryStatus, 'delivered');
  assert.equal(sideEffectResult.deliveryReceipt.messageRef, 'assistant-msg-2');

  const mismatch = await runResponseHost('wrong delivered text');
  assert.equal(mismatch.status, 'blocked');
  assert.equal(mismatch.deliveryReceipt.deliveryStatus, 'failed');
  assert.match(mismatch.blockReason ?? '', /RESPONSE_DELIVERY_FAILED:RESPONSE_CONTENT_MISMATCH/u);

  const missing = await runResponseHost(undefined);
  assert.equal(missing.status, 'blocked');
  assert.equal(missing.deliveryReceipt.deliveryStatus, 'failed');
  assert.match(missing.blockReason ?? '', /RESPONSE_DELIVERY_FAILED:NO_VISIBLE_ASSISTANT_MESSAGE/u);
});

test('[v320-H4 P1-1] Host inline write enforces requestedPaths only for document project-file', async () => {
  const { makeTestHost } = await import('../e2e/host-helpers.ts');
  const host = makeTestHost({ noUI: true, deps: { reviewer: passReviewer() } });
  try {
    const git = (...args: string[]) => execFileSync('git', ['-C', host.project, ...args], { encoding: 'utf8' });
    git('init', '-q');
    git('config', 'user.email', 'h4@example.test');
    git('config', 'user.name', 'H4');
    mkdirSync(path.join(host.project, 'test'), { recursive: true });
    writeFileSync(path.join(host.project, 'calc.js'), 'export function add(a, b) { return a + b - 1; }\n');
    writeFileSync(path.join(host.project, 'test', 'calc.mjs'), 'process.exit(0);\n');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    writeFileSync(path.join(host.agentDir, 'workflows', 'checks.json'), JSON.stringify({
      unit: {
        id: 'unit', argv: ['node', 'test/calc.mjs'], cwd: '.', timeoutMs: 1000, expectedExitCodes: [0], redExpectedExitCodes: [1],
        purpose: 'local-test', phase: 'red-green', dispatchInputs: ['test/calc.mjs'],
        report: { format: 'tap', path: '.test-output/unit.tap', expectedCase: 'calc adds' },
        regression: { id: 'unit', expectedFailure: 'calc broken', testInputs: ['test/calc.mjs'] },
      },
    }));
    writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({
      preauthorizedScopes: [{ root: host.project, allowedPaths: ['calc.js', 'test/**'], maxRisk: 'simple' }],
    }));
    host.start(true, host.project);
    await host.command('use', 'feature');
    host.input('rpc', 'fix add in calc.js');
    const injected = await host.before();
    assert.match(String(injected.systemPrompt), /Workflow: feature/u);
    const submitted = await host.tool({ action: 'submit', content: { goal: 'fix add in calc.js', acceptance: ['add works'], scopeProposal: ['calc.js'] } });
    assert.equal(submitted.isError ?? false, false, String(submitted.content?.[0]?.text ?? ''));
    assert.equal(host.toolCall('write', { path: 'test/calc.mjs', content: 'updated' }), undefined);
    assert.equal(host.toolCall('write', { path: 'calc.js', content: 'updated' }), undefined);
    const outside = host.toolCall('write', { path: 'outside.txt', content: 'x' });
    assert.equal(outside?.block, true);
  } finally { rmSync(path.dirname(host.agentDir), { recursive: true, force: true }); }
});

test('[v320-H4 P1-polish] Polish early delivery write is blocked before task-loop', async () => {
  const f = fixture({ git: false, name: 'polish' });
  try {
    const htmlBody = '<html><body><h1>Article</h1><p>Body content</p></body></html>';
    const engine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: agentPortFor(htmlBody) });
    const run = engine.create({
      sessionId: 's-polish', goal: 'write html article to ./docs/article.html', loaded: { id: 'writing', definition: definitionOf('writing') },
      risk: 'simple', root: f.project, allowedPaths: ['docs/**'], target: 'project-file', requestedPaths: ['./docs/article.html'],
    });
    assert.deepEqual(run.requestedPaths, ['docs/article.html']);
    const result = await drive(engine, run, (stage) => {
      if (stage.id === 'polish') writeFileSync(path.join(f.project, 'docs', 'article.html'), htmlBody);
      return stage.output?.type === 'document' ? { body: htmlBody, coverage: [], evidenceRefs: [] } : { body: 'report', coverage: [], evidenceRefs: [] };
    });
    assert.equal(result.status, 'blocked');
    assert.match(result.blockReason ?? '', /PREMATURE_DELIVERY_WRITE/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v320-H4 P2-3/P2-6] Git ignored allowed delta and same-content symlink replacement are detected', () => {
  const f = fixture({ git: true, name: 'delta-extra' });
  try {
    const git = (...args: string[]) => execFileSync('git', ['-C', f.project, ...args], { encoding: 'utf8' });
    writeFileSync(path.join(f.project, '.gitignore'), 'docs/ignored.md\ndocs/new-ignored.md\n');
    git('add', '.gitignore');
    git('commit', '-q', '-m', 'ignore docs');
    writeFileSync(path.join(f.project, 'docs', 'ignored.md'), 'one\n');
    const base = captureGitBaseline(f.project, { includeEntries: true, entryPaths: ['docs/**'] });
    assert.deepEqual(captureWorkspaceDelta(base, f.project).changedPaths, []);
    writeFileSync(path.join(f.project, 'docs', 'ignored.md'), 'two\n');
    assert.deepEqual(captureWorkspaceDelta(base, f.project).changedPaths, ['docs/ignored.md']);
    writeFileSync(path.join(f.project, 'docs', 'new-ignored.md'), 'new\n');
    assert.ok(captureWorkspaceDelta(base, f.project).changedPaths.includes('docs/new-ignored.md'));

    writeFileSync(path.join(f.project, 'docs', 'same-a.txt'), 'same\n');
    writeFileSync(path.join(f.project, 'docs', 'same-b.txt'), 'same\n');
    const beforeLink = captureGitBaseline(f.project, { includeEntries: true, entryPaths: ['docs/**'] });
    unlinkSync(path.join(f.project, 'docs', 'same-a.txt'));
    symlinkSync('same-b.txt', path.join(f.project, 'docs', 'same-a.txt'));
    assert.ok(captureWorkspaceDelta(beforeLink, f.project).changedPaths.includes('docs/same-a.txt'));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v320-H4 P2-1] empty Git repository remains kind git with null head', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'v320-h4-empty-git-'));
  try {
    const project = path.join(root, 'project');
    mkdirSync(project, { recursive: true });
    const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
    git('init', '-q');
    const baseline = captureGitBaseline(project);
    assert.equal(baseline.kind, 'git');
    assert.equal(baseline.head, null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('[v320-H4 P1-01/P1-02] dirty workspace baseline ignores pre-existing changes and detects second modification', async () => {
  const f = fixture({ git: true, name: 'dirty-baseline' });
  try {
    writeFileSync(path.join(f.project, 'README.md'), 'pre-existing dirty edit\n');
    const reportEngine = new WorkflowEngine({ agentDir: f.agentDir });
    const reportDef = definitionOf('investigation');
    const reportRun = reportEngine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: reportDef }, risk: 'simple', root: f.project, allowedPaths: ['README.md'] });
    let reportStep = await reportEngine.advance(reportRun);
    assert.equal(reportStep.action, 'awaiting-submit');
    reportStep = await reportEngine.submit(reportStep.run, { content: { body: 'report body', coverage: ['README.md'], evidenceRefs: ['README.md'] } });
    assert.equal(reportStep.action, 'awaiting-delivery');
    const delivered = reportEngine.recordResponseDelivery(reportStep.run.id, { text: 'report body', messageRef: 'm1', delivered: true });
    assert.equal(delivered?.status, 'completed', delivered?.blockReason);

    writeFileSync(path.join(f.agentDir, 'workflows', 'checks.json'), JSON.stringify({
      unit: {
        id: 'unit', argv: ['node', 'test/unit.mjs'], cwd: '.', timeoutMs: 1000, expectedExitCodes: [0], redExpectedExitCodes: [1],
        purpose: 'local-test', phase: 'red-green', dispatchInputs: ['test/unit.mjs'],
        report: { format: 'tap', path: '.test-output/unit.tap', expectedCase: 'unit' },
        regression: { id: 'unit', expectedFailure: 'unit broken', testInputs: ['test/unit.mjs'] },
      },
    }));
    const codeDef = definitionOf('feature');
    const codeEngine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: { async run(input) { return { content: input.output.type === 'spec' ? { summary: 's', design: 'd', acceptance: ['a'], risks: [] } : { tasks: [{ id: 't1', title: 't1', brief: 't1', dependencies: [], ownedPaths: [], acceptance: ['a'], checkIds: ['unit'] }] } }; } } });
    mkdirSync(path.join(f.project, 'src'), { recursive: true });
    writeFileSync(path.join(f.project, 'src', 'app.ts'), 'export const x = 0;\n');
    const codeRun = codeEngine.create({ sessionId: 's1', goal: 'change code', loaded: { id: 'feature', definition: codeDef }, risk: 'complex', root: f.project, allowedPaths: ['README.md', 'src/**', 'test/**'] });
    let codeStep = await codeEngine.advance(codeRun);
    assert.equal(codeStep.action, 'awaiting-submit', codeStep.run.blockReason);
    codeStep = await codeEngine.submit(codeStep.run, { content: { goal: 'change code', acceptance: ['a'], scopeProposal: ['src/app.ts'] } });
    assert.equal(codeStep.action, 'awaiting-approval', codeStep.run.blockReason);
    writeFileSync(path.join(f.project, 'src', 'app.ts'), 'export const x = 2;\n');
    const blocked = await codeEngine.approve(codeStep.run, 'spec-approve', codeStep.run.approvalChallenge?.challengeId);
    assert.equal(blocked.action, 'blocked');
    assert.match(blocked.run.blockReason ?? '', /PREMATURE_CODE_CHANGE/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v320-H4 P1-02/P1-03] baseline tracks file mode and reads symlink/FIFO safely', () => {
  const f = fixture({ git: true, name: 'mode-fifo' });
  try {
    const git = (...args: string[]) => execFileSync('git', ['-C', f.project, ...args], { encoding: 'utf8' });
    writeFileSync(path.join(f.project, 'app.sh'), '#!/bin/sh\necho hi\n');
    git('add', '.'); git('commit', '-q', '-m', 'script');
    const base = captureGitBaseline(f.project, { includeEntries: true, entryPaths: ['**'] });
    chmodSync(path.join(f.project, 'app.sh'), 0o755);
    assert.deepEqual(captureWorkspaceDelta(base, f.project).changedPaths, ['app.sh']);

    const fifo = path.join(f.root, 'fifo');
    execFileSync('mkfifo', [fifo]);
    symlinkSync(fifo, path.join(f.project, 'link-to-fifo'));
    const started = Date.now();
    const captured = captureGitBaseline(f.project, { includeEntries: true, entryPaths: ['**'] });
    assert.ok(Date.now() - started < 1500, 'baseline capture must not block on FIFO symlink');
    assert.equal(captured.entries?.['link-to-fifo']?.type, 'symlink');
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('[v320-H4 P1-03/P1-04] report delivery requires visible response and code boundary blocks premature edits', async () => {
  const f = fixture({ git: true, name: 'report-boundary' });
  try {
    const reportDef = definitionOf('investigation');
    const reportEngine = new WorkflowEngine({ agentDir: f.agentDir });
    const reportRun = reportEngine.create({ sessionId: 's1', goal: 'investigate', loaded: { id: 'investigation', definition: reportDef }, risk: 'simple', root: f.project, allowedPaths: ['README.md'] });
    let step = await reportEngine.advance(reportRun);
    assert.equal(step.action, 'awaiting-submit');
    step = await reportEngine.submit(step.run, { content: { body: 'report body', coverage: ['README.md'], evidenceRefs: ['README.md'] } });
    assert.equal(step.action, 'awaiting-delivery');
    assert.equal(step.run.status, 'finalizing');
    assert.equal(step.run.deliveryReceipt?.deliveryStatus, 'pending');
    const delivered = reportEngine.recordResponseDelivery(step.run.id, { text: 'report body', messageRef: 'm1', delivered: true });
    assert.equal(delivered?.status, 'completed');
    assert.equal(delivered?.deliveryReceipt?.deliveryStatus, 'delivered');

    const featureDef = definitionOf('feature');
    writeFileSync(path.join(f.agentDir, 'workflows', 'checks.json'), JSON.stringify({
      unit: {
        id: 'unit', argv: ['node', 'test/unit.mjs'], cwd: '.', timeoutMs: 1000, expectedExitCodes: [0], redExpectedExitCodes: [1],
        purpose: 'local-test', phase: 'red-green', dispatchInputs: ['test/unit.mjs'],
        report: { format: 'tap', path: '.test-output/unit.tap', expectedCase: 'unit' },
        regression: { id: 'unit', expectedFailure: 'unit broken', testInputs: ['test/unit.mjs'] },
      },
    }));
    const codeEngine = new WorkflowEngine({ agentDir: f.agentDir, reviewer: passReviewer(), agentPort: { async run(input) { return { content: input.output.type === 'spec' ? { summary: 's', design: 'd', acceptance: ['a'], risks: [] } : { tasks: [{ id: 't1', title: 't1', brief: 't1', dependencies: [], ownedPaths: [], acceptance: ['a'], checkIds: ['unit'] }] } }; } } });
    const codeRun = codeEngine.create({ sessionId: 's1', goal: 'change code', loaded: { id: 'feature', definition: featureDef }, risk: 'complex', root: f.project, allowedPaths: ['src/**', 'test/**'] });
    let codeStep = await codeEngine.advance(codeRun);
    codeStep = await codeEngine.submit(codeStep.run, { content: { goal: 'change code', acceptance: ['a'], scopeProposal: ['src/app.ts'] } });
    assert.equal(codeStep.action, 'awaiting-approval');
    mkdirSync(path.join(f.project, 'src'), { recursive: true });
    writeFileSync(path.join(f.project, 'src', 'app.ts'), 'export const x = 1;\n');
    const blocked = await codeEngine.approve(codeStep.run, 'spec-approve', codeStep.run.approvalChallenge?.challengeId);
    assert.equal(blocked.action, 'blocked');
    assert.match(blocked.run.blockReason ?? '', /PREMATURE_CODE_CHANGE/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
