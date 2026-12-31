import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { makeTestHost } from '../e2e/host-helpers.ts';
import { classifyToolCapability } from '../../src/workflow/capabilities.ts';
import { resolveTarget, extractRequestedPaths } from '../../src/workflow/target.ts';
import { parseWorkflowYaml } from '../../src/workflow/yaml.ts';
import { validateWorkflowDefinition } from '../../src/workflow/schema.ts';

const writingDefinition = validateWorkflowDefinition(parseWorkflowYaml(readFileSync(path.resolve('workflows/writing.yaml'), 'utf8')));

function gitFixture(project: string): void {
  mkdirSync(project, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 'v320-h3@example.test');
  git('config', 'user.name', 'V320H3');
  writeFileSync(path.join(project, 'README.md'), 'v320 h3 baseline\n');
  git('add', '.');
  git('commit', '-q', '-m', 'base');
}

function stateFiles(agentDir: string): string[] {
  const dir = path.join(agentDir, 'workflows', 'v3', 'runs');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map((id) => path.join(dir, id, 'state.json'));
}

test('[v320-H3 target] explicit > natural language > legal default, with no silent project-file downgrade', () => {
  const naturalFile = resolveTarget({ goal: '请研究并撰写公众号文章，将 HTML 文件保存到 README.md', definition: writingDefinition });
  assert.equal(naturalFile.target, 'project-file');
  assert.equal(naturalFile.source, 'natural-language');
  assert.deepEqual(naturalFile.requestedPaths, ['README.md']);
  assert.match(naturalFile.reason, /README\.md/u);

  const explicit = resolveTarget({ goal: '将文章保存到 README.md', definition: writingDefinition, explicitTarget: 'response' });
  assert.equal(explicit.target, 'response');
  assert.equal(explicit.source, 'explicit');

  const negated = resolveTarget({ goal: '写一篇文章但别保存 HTML', definition: writingDefinition });
  assert.equal(negated.target, 'response');
  assert.equal(negated.source, 'natural-language');
  assert.deepEqual(negated.requestedPaths, []);

  const explain = resolveTarget({ goal: '解释 docs/example.html 是什么', definition: writingDefinition });
  assert.equal(explain.target, 'response');
  assert.equal(explain.ambiguous, false);

  const ambiguous = resolveTarget({ goal: '写一下并输出 HTML', definition: writingDefinition });
  assert.equal(ambiguous.target, 'response');
  assert.equal(ambiguous.ambiguous, true);
  assert.equal(ambiguous.requiresClarification, true);

  const missingPath = resolveTarget({ goal: 'save the draft as an HTML file', definition: writingDefinition });
  assert.equal(missingPath.target, 'project-file');
  assert.equal(missingPath.requiresClarification, true);

  const explicitMissingPath = resolveTarget({ goal: 'save the draft', definition: writingDefinition, explicitTarget: 'project-file' });
  assert.equal(explicitMissingPath.requiresClarification, true);

  const multi = resolveTarget({ goal: '把结果写入 docs/a.md 和 docs/b.html', definition: writingDefinition });
  assert.equal(multi.target, 'project-file');
  assert.deepEqual(multi.requestedPaths, ['docs/a.md', 'docs/b.html']);

  const urls = extractRequestedPaths('参考 https://example.com/docs/a.html 并写入 docs/b.md');
  assert.deepEqual(urls, ['docs/b.md']);

  const responseOnly = { ...writingDefinition, targets: ['response'] as ['response'] };
  const undeclared = resolveTarget({ goal: '保存到 README.md', definition: responseOnly, explicitTarget: 'project-file' });
  assert.match(undeclared.error ?? '', /TARGET_NOT_DECLARED/u);

  const saveWithoutPath = resolveTarget({ goal: '写一篇文章并保存', definition: writingDefinition });
  assert.equal(saveWithoutPath.target, 'project-file');
  assert.equal(saveWithoutPath.requiresClarification, true);

  const saveDraft = resolveTarget({ goal: 'save the draft', definition: writingDefinition });
  assert.equal(saveDraft.target, 'project-file');
  assert.equal(saveDraft.requiresClarification, true);

  const noExtensionPath = resolveTarget({ goal: 'write article to docs/article', definition: writingDefinition });
  assert.equal(noExtensionPath.target, 'project-file');
  assert.deepEqual(noExtensionPath.requestedPaths, ['docs/article']);

  const rstPath = resolveTarget({ goal: 'write to docs/article.rst', definition: writingDefinition });
  assert.equal(rstPath.target, 'project-file');
  assert.deepEqual(rstPath.requestedPaths, ['docs/article.rst']);

  const unicodePath = resolveTarget({ goal: '把结果保存到 docs/文章.md', definition: writingDefinition });
  assert.equal(unicodePath.target, 'project-file');
  assert.deepEqual(unicodePath.requestedPaths, ['docs/文章.md']);

  for (const goal of ['解释如何写入 README.md', 'explain how to write to README.md']) {
    const explained = resolveTarget({ goal, definition: writingDefinition });
    assert.equal(explained.target, 'response', goal);
    assert.equal(explained.requiresClarification, false, goal);
  }
  for (const goal of ['不需要将结果保存到 README.md', "don't need to save to README.md"]) {
    const negated = resolveTarget({ goal, definition: writingDefinition });
    assert.equal(negated.target, 'response', goal);
    assert.deepEqual(negated.requestedPaths, [], goal);
  }

  const responseOnlyNatural = resolveTarget({ goal: '保存到 README.md', definition: responseOnly });
  assert.equal(responseOnlyNatural.target, 'project-file');
  assert.match(responseOnlyNatural.error ?? '', /TARGET_NOT_DECLARED:project-file/u);

  const { targets: _ignoredTargets, ...writingWithoutTargets } = writingDefinition;
  const codeDefinition = { ...writingWithoutTargets, id: 'code-probe', delivery: 'code' as const, access: 'write' as const };
  const codeExplicit = resolveTarget({ goal: 'fix src/app.ts', definition: codeDefinition, explicitTarget: 'project-file' });
  assert.match(codeExplicit.error ?? '', /TARGET_NOT_DECLARED:project-file/u);
  const codePaths = resolveTarget({ goal: 'fix src/app.ts', definition: codeDefinition });
  assert.deepEqual(codePaths.requestedPaths, ['src/app.ts']);

  const noSpaceSave = resolveTarget({ goal: '把结果保存到README.md', definition: writingDefinition });
  assert.equal(noSpaceSave.target, 'project-file');
  assert.deepEqual(noSpaceSave.requestedPaths, ['README.md']);

  for (const goal of ['写一篇关于 CI/CD 的文章', 'write about CI/CD pipelines', 'write an article about Node.js', '写一篇关于 Vue.js 的文章', '写一篇关于HTTP/HTTPS的文章', '参考 /etc/hosts 写一篇文章']) {
    const topic = resolveTarget({ goal, definition: writingDefinition });
    assert.equal(topic.target, 'response', goal);
    assert.deepEqual(topic.requestedPaths, [], goal);
  }
  assert.deepEqual(extractRequestedPaths('保存到..\\outside.html'), ['../outside.html']);

  for (const goal of ['如何写入 README.md', '怎么保存到 README.md', '我想了解如何写入 README.md']) {
    const question = resolveTarget({ goal, definition: writingDefinition });
    assert.equal(question.target, 'response', goal);
    assert.deepEqual(question.requestedPaths, [], goal);
  }

  for (const goal of [
    'Read README.md and write the summary to docs/summary.md',
    'Explain the README and save the result to docs/result.md',
    '解释一下这篇文章，然后保存到 docs/summary.md',
  ]) {
    const mixed = resolveTarget({ goal, definition: writingDefinition });
    assert.equal(mixed.target, 'project-file', goal);
    assert.equal(mixed.requiresClarification, false, goal);
    assert.ok(mixed.requestedPaths.length === 1 && mixed.requestedPaths[0]?.startsWith('docs/'), goal);
  }

  for (const goal of [
    '写一篇 Node.js 教程',
    'write a Node.js guide',
    '写一篇 Vue/React 对比',
    'write a guide for vue/react',
    '写一篇文章，说明 /etc/hosts 的作用',
    '写一篇文章提到 /etc/hosts',
    'write an introduction to Node.js',
    'write a guide to Vue/React',
    'write an article about migrating to Node.js',
    '写一篇文章，涉及到 /etc/hosts',
    '写一篇文章，谈到 docs/a.md',
    'Write an article explaining DNS and mention /etc/hosts',
  ]) {
    const topic = resolveTarget({ goal, definition: writingDefinition });
    assert.equal(topic.target, 'response', goal);
    assert.deepEqual(topic.requestedPaths, [], goal);
  }

  for (const goal of [
    '请问，如何写入 README.md',
    '我想知道如何保存到 README.md',
    '解释一下，如何写入 README.md',
    'Explain, how to write to README.md',
    '帮我看看，怎么保存到 README.md',
  ]) {
    const question = resolveTarget({ goal, definition: writingDefinition });
    assert.equal(question.target, 'response', goal);
    assert.deepEqual(question.requestedPaths, [], goal);
  }

  const unicodeBare = resolveTarget({ goal: '保存到 文章.md', definition: writingDefinition });
  assert.equal(unicodeBare.target, 'project-file');
  assert.deepEqual(unicodeBare.requestedPaths, ['文章.md']);

  const unicodeNoExt = resolveTarget({ goal: '把结果保存到 docs/文章', definition: writingDefinition });
  assert.equal(unicodeNoExt.target, 'project-file');
  assert.deepEqual(unicodeNoExt.requestedPaths, ['docs/文章']);

  for (const [goal, expectedPath] of [
    ['解释 README.md 并保存到 docs/result.md', 'docs/result.md'],
    ['说明 README.md 然后写入 docs/out.md', 'docs/out.md'],
  ] as const) {
    const mixed = resolveTarget({ goal, definition: writingDefinition });
    assert.equal(mixed.target, 'project-file', goal);
    assert.deepEqual(mixed.requestedPaths, [expectedPath], goal);
  }

  for (const [goal, expectedPath] of [
    ['write the summary in docs/summary.md', 'docs/summary.md'],
    ['save the summary in docs/summary.md', 'docs/summary.md'],
    ['save the file in docs/out.md', 'docs/out.md'],
    ['create a file docs/a.md', 'docs/a.md'],
    ['把结果写进 docs/a.md', 'docs/a.md'],
    ['把总结写进 README.md', 'README.md'],
  ] as const) {
    const delivered = resolveTarget({ goal, definition: writingDefinition });
    assert.equal(delivered.target, 'project-file', goal);
    assert.equal(delivered.requiresClarification, false, goal);
    assert.deepEqual(delivered.requestedPaths, [expectedPath], goal);
  }

  for (const [goal, expectedPath] of [
    ['write a proposal to docs/proposal.rst', 'docs/proposal.rst'],
    ['draft a report in docs/report.rst', 'docs/report.rst'],
    ['draft an essay to docs/essay.rst', 'docs/essay.rst'],
    ['generate a report in docs/report.rst', 'docs/report.rst'],
    ['produce a report in docs/report.rst', 'docs/report.rst'],
    ['put the summary in docs/summary.rst', 'docs/summary.rst'],
    ['draft the article to docs/article.md', 'docs/article.md'],
    ['起草一份报告到 docs/report.rst', 'docs/report.rst'],
    ['产出一份报告到 docs/report.rst', 'docs/report.rst'],
    ['write a paper to docs/paper.tex', 'docs/paper.tex'],
    ['把结果放入文件 docs/a.md', 'docs/a.md'],
    ['write an essay to docs/essay.md', 'docs/essay.md'],
    ['写一篇散文到 docs/a.md', 'docs/a.md'],
    ['save data to docs/data.json', 'docs/data.json'],
    ['create a new file docs/a.md', 'docs/a.md'],
    ['write the summary in the file docs/summary.md', 'docs/summary.md'],
    ['save the output in the file docs/out.md', 'docs/out.md'],
    ['把结果保存在 docs/a.md', 'docs/a.md'],
    ['把结果写入文件 docs/a.md', 'docs/a.md'],
    ['写到文件 docs/a.md', 'docs/a.md'],
    ['把报告存到文件 docs/report.md', 'docs/report.md'],
  ] as const) {
    const delivered = resolveTarget({ goal, definition: writingDefinition });
    assert.equal(delivered.target, 'project-file', goal);
    assert.equal(delivered.requiresClarification, false, goal);
    assert.deepEqual(delivered.requestedPaths, [expectedPath], goal);
  }

  for (const [goal, expectedPath] of [
    ['解释 README.md 并保存到 README.md', 'README.md'],
    ['参考 docs/a.md，然后保存到 docs/a.md', 'docs/a.md'],
    ['参考 docs/a.md 并保存到 docs/a.md', 'docs/a.md'],
    ['write to mydir/note', 'mydir/note'],
    ['write to drafts/note', 'drafts/note'],
    ['write to chapters/chapter1', 'chapters/chapter1'],
  ] as const) {
    const delivered = resolveTarget({ goal, definition: writingDefinition });
    assert.equal(delivered.target, 'project-file', goal);
    assert.equal(delivered.requiresClarification, false, goal);
    assert.deepEqual(delivered.requestedPaths, [expectedPath], goal);
  }
  assert.deepEqual(extractRequestedPaths('fix bug in Makefile'), ['Makefile']);
  assert.deepEqual(extractRequestedPaths('在 Makefile 中添加部署目标'), ['Makefile']);
});

test('[v320-H3 capabilities] capability states do not form a second tool allowlist', () => {
  assert.equal(classifyToolCapability({ toolName: 'probe_unknown', readOnlyTools: new Set(['read']) }).allowed, true);
  assert.equal(classifyToolCapability({ toolName: 'bash', externalDenied: 'gate denied' }).status, 'external-denied');
  assert.equal(classifyToolCapability({ toolName: 'bash', missing: true }).status, 'missing');
  assert.equal(classifyToolCapability({ toolName: 'write', planMode: true }).allowed, false);
  assert.equal(classifyToolCapability({ toolName: 'read', planMode: true }).allowed, true);
  assert.equal(classifyToolCapability({ toolName: 'bash', autoPending: true, readOnlyTools: new Set(['read']) }).status, 'available');
  assert.equal(classifyToolCapability({ toolName: 'bash', workflowStateBlocked: true, readOnlyTools: new Set(['read']) }).status, 'available');
});

test('[v320-H3 G0] activation freezes Goal/target/receipt and settings preauth produces an auditable receipt', async () => {
  const host = makeTestHost({ noUI: true });
  try {
    gitFixture(host.project);
    writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({
      preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md'], maxRisk: 'complex' }],
    }));
    host.start(true, host.project);
    await host.command('use', 'writing');
    host.input('rpc', '请研究并撰写公众号文章，将 HTML 文件保存到 README.md');
    const injected = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(injected.systemPrompt), /Workflow: writing/u);
    const files = stateFiles(host.agentDir);
    assert.equal(files.length, 1);
    const state = JSON.parse(readFileSync(files[0]!, 'utf8')).state as Record<string, any>;
    assert.equal(state.target, 'project-file');
    assert.equal(state.goalSnapshot.target, 'project-file');
    assert.equal(state.goalSnapshot.source, 'natural-language');
    assert.deepEqual(state.goalSnapshot.requestedPaths, ['README.md']);
    assert.equal(state.goalSnapshot.scope.root, realpathSync(host.project));
    assert.equal(state.g0Receipt.decision, 'approve');
    assert.equal(state.g0Receipt.source, 'settings-preauthorized');
    assert.equal(state.g0Receipt.definitionDigest, state.definitionDigest);
    assert.match(state.g0Receipt.planDigest, /^[a-f0-9]{64}$/u);
    assert.equal(state.goalSnapshot.planDigest, state.g0Receipt.planDigest);
    assert.equal(state.g0Receipt.workflowId, 'writing');
    assert.equal(state.g0Receipt.risk, state.risk);
  } finally {
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }
});

test('[v320-H3 G0] model cannot supply approved=true and interactive reject starts no run', async () => {
  const host = makeTestHost({ noUI: true });
  const project = host.project;
  try {
    gitFixture(project);
    host.start(true, project);
    const forged = await host.tool({ action: 'select', workflowId: 'writing', goal: '保存到 README.md', approved: true }, host.ctx);
    assert.equal(forged.isError, true);
    assert.match(String(forged.content?.[0]?.text ?? ''), /approved is user-only/u);
    assert.equal(stateFiles(host.agentDir).length, 0);

    host.ctx.ui = { notify() {}, setStatus() {}, async select() { return 'reject'; } };
    await host.command('use', 'writing');
    host.input('rpc', '写一篇文章');
    const rejected = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(rejected.systemPrompt), /G0 approval rejected/u);
    assert.equal(stateFiles(host.agentDir).length, 0);
  } finally {
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }
});

test('[v320-H3 G0] interactive timeout starts no run', async () => {
  const previous = process.env.PI_WORKFLOW_G0_TIMEOUT_MS;
  process.env.PI_WORKFLOW_G0_TIMEOUT_MS = '20';
  const host = makeTestHost();
  try {
    gitFixture(host.project);
    host.start(true, host.project);
    host.ctx.ui = { notify() {}, setStatus() {}, async select() { return new Promise<string>(() => {}); } };
    await host.command('use', 'writing');
    host.input('rpc', '写一篇文章');
    const timedOut = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(timedOut.systemPrompt), /G0 approval cancelled or timed out/u);
    assert.equal(stateFiles(host.agentDir).length, 0);
  } finally {
    if (previous === undefined) delete process.env.PI_WORKFLOW_G0_TIMEOUT_MS;
    else process.env.PI_WORKFLOW_G0_TIMEOUT_MS = previous;
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }
});

test('[v320-H3 G0] interactive prompt shows goal/scope/risk/digests and duplicate request identity does not re-ask', async () => {
  const host = makeTestHost();
  try {
    gitFixture(host.project);
    host.start(true, host.project);
    const prompts: string[] = [];
    let answers = 0;
    host.ctx.ui = {
      notify() {},
      setStatus() {},
      async select(title: string) { prompts.push(title); answers += 1; return 'approve'; },
    };
    await host.command('use', 'writing');
    host.input('rpc', '写一篇文章', undefined, false, undefined, 'h3-req-1');
    const started = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(started.systemPrompt), /Workflow: writing/u);
    assert.equal(answers, 1);
    const prompt = prompts[0] ?? '';
    assert.match(prompt, /goal=写一篇文章/u);
    assert.match(prompt, /risk=simple/u);
    assert.match(prompt, /allowedPaths=/u);
    assert.match(prompt, /definitionDigest=[a-f0-9]{64}/u);
    assert.match(prompt, /planDigest=[a-f0-9]{64}/u);
    assert.match(prompt, /target=response/u);
    host.input('rpc', '写一篇文章', undefined, false, undefined, 'h3-req-1');
    assert.equal(await host.before({ messageType: 'user', systemPrompt: 'BASE' }), undefined);
    assert.equal(answers, 1);
    const files = stateFiles(host.agentDir);
    assert.equal(files.length, 1);
    const state = JSON.parse(readFileSync(files[0]!, 'utf8')).state as Record<string, any>;
    assert.equal(state.g0Receipt.source, 'interactive-user');
    assert.equal(state.goalSnapshot.goal, '写一篇文章');
    assert.equal(state.goalSnapshot.definitionDigest, state.definitionDigest);
    assert.match(state.goalSnapshot.planDigest, /^[a-f0-9]{64}$/u);
  } finally {
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }
});

test('[v320-H3 target-scope] project-file path outside root or preauthorized scope does not downgrade or bypass G0', async () => {
  for (const requested of ['../outside.html', '/etc/passwd.html']) {
    const host = makeTestHost({ noUI: true });
    try {
      gitFixture(host.project);
      writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({
        preauthorizedScopes: [{ root: host.project, allowedPaths: ['.'], maxRisk: 'complex' }],
      }));
      host.start(true, host.project);
      await host.command('use', 'writing');
      host.input('rpc', `请研究并撰写文章，将 HTML 保存到 ${requested}`);
      const blocked = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
      assert.match(String(blocked.systemPrompt), /REQUESTED_PATH_OUTSIDE_ROOT/u, requested);
      assert.equal(stateFiles(host.agentDir).length, 0, requested);
    } finally {
      rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
    }
  }

  const scoped = makeTestHost({ noUI: true });
  try {
    gitFixture(scoped.project);
    writeFileSync(path.join(scoped.agentDir, 'workflows', 'settings.json'), JSON.stringify({
      preauthorizedScopes: [{ root: scoped.project, allowedPaths: ['README.md'], maxRisk: 'complex' }],
    }));
    scoped.start(true, scoped.project);
    await scoped.command('use', 'writing');
    scoped.input('rpc', '请研究并撰写文章，将 HTML 保存到 docs/other.md');
    const blocked = await scoped.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(blocked.systemPrompt), /Managed workflow requires G0 scope authorization/u);
    assert.equal(stateFiles(scoped.agentDir).length, 0);
  } finally {
    rmSync(path.dirname(scoped.agentDir), { recursive: true, force: true });
  }
});

test('[v320-H3 preauth-code] code workflow requestedPaths must be covered by preauthorized scope', async () => {
  const host = makeTestHost({ noUI: true });
  try {
    gitFixture(host.project);
    writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({
      preauthorizedScopes: [{ root: host.project, allowedPaths: ['calc.js'], maxRisk: 'complex' }],
    }));
    host.start(true, host.project);
    await host.command('use', 'feature');
    host.input('rpc', 'fix src/app.ts');
    const blocked = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(blocked.systemPrompt), /Managed workflow requires G0 scope authorization/u);
    assert.equal(stateFiles(host.agentDir).length, 0);
  } finally {
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }

  for (const goal of [
    'fix bug in calc.js',
    'fix bug in Makefile',
    '在 Makefile 中添加部署目标',
    'implement login in calc.js',
    'add login to calc.js',
    'add feature in calc.js',
    'create tests in test/calc.mjs',
    'remove old code from calc.js',
    '在 calc.js 中添加登录功能',
    '添加登录功能到 calc.js',
  ]) {
    const scoped = makeTestHost({ noUI: true });
    try {
      gitFixture(scoped.project);
      writeFileSync(path.join(scoped.agentDir, 'workflows', 'settings.json'), JSON.stringify({
        preauthorizedScopes: [{ root: scoped.project, allowedPaths: ['README.md'], maxRisk: 'complex' }],
      }));
      scoped.start(true, scoped.project);
      await scoped.command('use', 'feature');
      scoped.input('rpc', goal);
      const blocked = await scoped.before({ messageType: 'user', systemPrompt: 'BASE' });
      assert.match(String(blocked.systemPrompt), /Managed workflow requires G0 scope authorization/u, goal);
      assert.equal(stateFiles(scoped.agentDir).length, 0, goal);
    } finally {
      rmSync(path.dirname(scoped.agentDir), { recursive: true, force: true });
    }
  }
});

test('[v320-H3 writing-delivery] explicit writing paths start project-file without closed object vocabulary', async () => {
  const host = makeTestHost({ noUI: true });
  try {
    gitFixture(host.project);
    writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({
      preauthorizedScopes: [{ root: host.project, allowedPaths: ['.'], maxRisk: 'complex' }],
    }));
    host.start(true, host.project);
    await host.command('use', 'writing');
    host.input('rpc', 'write a proposal to docs/proposal.rst');
    const started = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(started.systemPrompt), /Workflow: writing/u);
    const files = stateFiles(host.agentDir);
    assert.equal(files.length, 1);
    const state = JSON.parse(readFileSync(files[0]!, 'utf8')).state as Record<string, any>;
    assert.equal(state.target, 'project-file');
    assert.deepEqual(state.goalSnapshot.requestedPaths, ['docs/proposal.rst']);
  } finally {
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }
});

test('[v320-H3 pinned-guard] pinned activation failure keeps formal-action guard for the request', async () => {
  const host = makeTestHost({ noUI: true });
  try {
    gitFixture(host.project);
    host.start(true, host.project);
    await host.command('pin', 'writing');
    host.input('rpc', '写一篇文章');
    const blocked = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(blocked.systemPrompt), /Managed workflow requires G0 scope authorization/u);
    for (const toolName of ['write', 'bash', 'unknown_ext_tool']) {
      const decision = host.toolCall(toolName, { path: 'README.md', command: 'echo x' });
      assert.equal(decision, undefined, toolName);
    }
    const userBash = host.handlers.get('user_bash')?.({ command: 'echo x' }, host.ctx);
    assert.equal(userBash, undefined);
    assert.equal(stateFiles(host.agentDir).length, 0);
  } finally {
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }
});

test('[v320-H3 model-target] model select target cannot override natural-language target or trusted goal', async () => {
  const host = makeTestHost({ noUI: true });
  try {
    gitFixture(host.project);
    writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({
      preauthorizedScopes: [{ root: host.project, allowedPaths: ['.'], maxRisk: 'complex' }],
    }));
    host.start(true, host.project);
    await host.command('auto', '');
    const userGoal = '请研究并撰写公众号文章，将 HTML 文件保存到 README.md';
    host.input('rpc', userGoal);
    const routed = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(routed.systemPrompt), /Workflow Auto routing/u);
    const selected = await host.tool({ action: 'select', workflowId: 'writing', goal: 'slim goal', target: 'response' }, host.ctx);
    assert.equal(selected.isError ?? false, false, JSON.stringify(selected));
    const files = stateFiles(host.agentDir);
    assert.equal(files.length, 1);
    const state = JSON.parse(readFileSync(files[0]!, 'utf8')).state as Record<string, any>;
    assert.equal(state.target, 'project-file');
    assert.equal(state.goalSnapshot.target, 'project-file');
    assert.equal(state.goalSnapshot.source, 'natural-language');
    assert.equal(state.goalSnapshot.goal, userGoal);
    assert.equal(state.g0Receipt.goal, userGoal);
  } finally {
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }
});

test('[v320-H3 topic-gate] topic/reference prose does not start project-file run under preauth', async () => {
  for (const goal of [
    'write an introduction to Node.js',
    'write a guide to Vue/React',
    '写一篇文章，涉及到 /etc/hosts',
    '写一篇文章，谈到 docs/a.md',
  ]) {
    const host = makeTestHost({ noUI: true });
    try {
      gitFixture(host.project);
      writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({
        preauthorizedScopes: [{ root: host.project, allowedPaths: ['.'], maxRisk: 'complex' }],
      }));
      host.start(true, host.project);
      await host.command('use', 'writing');
      host.input('rpc', goal);
      const result = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
      assert.match(String(result.systemPrompt), /Workflow: writing/u, goal);
      const files = stateFiles(host.agentDir);
      if (files.length > 0) {
        const state = JSON.parse(readFileSync(files[0]!, 'utf8')).state as Record<string, any>;
        assert.equal(state.target, 'response', goal);
        assert.deepEqual(state.goalSnapshot.requestedPaths, [], goal);
      }
    } finally {
      rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
    }
  }
});

test('[v320-H3 auto-mixed] Auto mixed explain+save enters routing instead of Native', async () => {
  for (const goal of ['explain this file and save it to README.md', '解释这个文件并保存到 README.md']) {
    const host = makeTestHost({ settings: { mode: 'auto' } });
    try {
      host.start(true);
      host.input('rpc', goal);
      const routed = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
      assert.match(String(routed.systemPrompt), /Workflow Auto routing/u, goal);
      assert.equal(host.toolCall('write', { path: 'README.md', content: 'x' }), undefined, goal);
    } finally {
      rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
    }
  }
});

test('[v320-H3 target-lifecycle] document target is ignored by code/report and cleared after activation attempt', async () => {
  const host = makeTestHost({ noUI: true });
  try {
    gitFixture(host.project);
    writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({
      preauthorizedScopes: [{ root: host.project, allowedPaths: ['.'], maxRisk: 'complex' }],
    }));
    host.start(true, host.project);
    await host.command('target', 'project-file');
    await host.command('use', 'writing');
    host.input('rpc', 'save the draft');
    const clarified = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(clarified.systemPrompt), /TARGET_CLARIFICATION_REQUIRED/u);
    assert.equal(stateFiles(host.agentDir).length, 0);

    await host.command('use', 'investigation');
    host.input('rpc', 'investigate runtime facts');
    const started = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(started.systemPrompt), /Workflow: investigation/u);
    assert.doesNotMatch(String(started.systemPrompt), /TARGET_NOT_DECLARED/u);
    const files = stateFiles(host.agentDir);
    assert.equal(files.length, 1);
    const state = JSON.parse(readFileSync(files[0]!, 'utf8')).state as Record<string, any>;
    assert.equal(state.workflowId, 'investigation');
    assert.equal(state.goalSnapshot.source, 'default');
  } finally {
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }
});

test('[v320-H3 blocked-native] blocked non-reconcile run remains visible and guarded in Native mode', async () => {
  const first = makeTestHost({ noUI: true });
  gitFixture(first.project);
  writeFileSync(path.join(first.agentDir, 'workflows', 'settings.json'), JSON.stringify({
    preauthorizedScopes: [{ root: first.project, allowedPaths: ['README.md'], maxRisk: 'complex' }],
  }));
  first.start(true, first.project);
  await first.command('use', 'writing');
  first.input('rpc', '写一篇文章');
  const started = await first.before({ messageType: 'user', systemPrompt: 'BASE' });
  assert.match(String(started.systemPrompt), /Workflow: writing/u);
  const files = stateFiles(first.agentDir);
  assert.equal(files.length, 1);
  const stored = JSON.parse(readFileSync(files[0]!, 'utf8')) as { state: Record<string, unknown> };
  stored.state.status = 'blocked';
  stored.state.blockReason = 'REPAIR_LIMIT:fixture';
  delete stored.state.inflight;
  const { Journal } = await import('../../src/workflow/journal.ts');
  new Journal(path.dirname(files[0]!)).append({ type: 'BLOCKED', runId: stored.state.id, reason: 'REPAIR_LIMIT:fixture' }, stored.state);

  const second = makeTestHost({ noUI: true, deps: { agentDir: first.agentDir } });
  try {
    second.start(true, first.project);
    assert.ok(second.activeTools().includes('workflow'));
    second.input('rpc', 'native follow-up');
    const blocked = await second.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(blocked.systemPrompt), /Workflow: writing \(active\)/u);
    assert.match(String(blocked.systemPrompt), /REPAIR_LIMIT:fixture/u);
    assert.equal(second.toolCall('write', { path: 'README.md', content: 'x' }), undefined);
    assert.equal(second.toolCall('bash', { command: 'echo x' }), undefined);
  } finally {
    rmSync(path.dirname(first.agentDir), { recursive: true, force: true });
  }
});

test('[v320-H3 target-clarify] ambiguous or missing-path file intent asks before G0 and starts no run', async () => {
  for (const goal of ['写一下并输出 HTML', 'save the draft as an HTML file', '写一篇文章并保存']) {
    const host = makeTestHost({ noUI: true });
    try {
      gitFixture(host.project);
      host.start(true, host.project);
      await host.command('use', 'writing');
      host.input('rpc', goal);
      const result = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
      assert.match(String(result.systemPrompt), /TARGET_CLARIFICATION_REQUIRED/u, goal);
      assert.equal(stateFiles(host.agentDir).length, 0, goal);
    } finally {
      rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
    }
  }
});

test('[v320-H3 target-explicit] /workflow target response overrides natural language file intent', async () => {
  const host = makeTestHost({ noUI: true });
  try {
    gitFixture(host.project);
    writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({
      preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md'], maxRisk: 'complex' }],
    }));
    host.start(true, host.project);
    await host.command('target', 'response');
    await host.command('use', 'writing');
    host.input('rpc', '请撰写文章并保存到 README.md');
    const injected = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(injected.systemPrompt), /Workflow: writing/u);
    const files = stateFiles(host.agentDir);
    assert.equal(files.length, 1);
    const state = JSON.parse(readFileSync(files[0]!, 'utf8')).state as Record<string, any>;
    assert.equal(state.target, 'response');
    assert.equal(state.goalSnapshot.source, 'explicit');
    assert.deepEqual(state.goalSnapshot.requestedPaths, ['README.md']);
  } finally {
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }
});

test('[v320-H3 target P1] clause negation, quoted paths and multi-file clarification', () => {
  const negated = resolveTarget({ goal: '不要保存到 a.html，请保存到 b.html', definition: writingDefinition });
  assert.equal(negated.target, 'project-file');
  assert.deepEqual(negated.requestedPaths, ['b.html']);
  assert.equal(negated.requiresClarification, false);

  const quoted = resolveTarget({ goal: 'write article to ""docs/my article.html"""', definition: writingDefinition });
  assert.equal(quoted.target, 'project-file');
  assert.deepEqual(quoted.requestedPaths, ['docs/my article.html']);
  assert.equal(quoted.requiresClarification, false);

  const conflict = resolveTarget({ goal: '保存到 a.html，不要保存到 b.html', definition: writingDefinition });
  assert.equal(conflict.target, 'project-file');
  assert.deepEqual(conflict.requestedPaths, ['a.html']);

  const multi = resolveTarget({ goal: '把结果写入 docs/a.md 和 docs/b.html', definition: writingDefinition });
  assert.equal(multi.target, 'project-file');
  assert.equal(multi.requiresClarification, true);
  assert.equal(multi.ambiguous, true);
});

test('[v320-H3 target P1] colon and full-width colon path segments stay one path', () => {
  for (const [goal, expected] of [
    ['保存到 docs/bottom/:article.html', 'docs/bottom/:article.html'],
    ['保存到 docs/bottom/：article.html', 'docs/bottom/：article.html'],
    ['保存到 bottom/：article.html、', 'bottom/：article.html'],
  ] as const) {
    const resolved = resolveTarget({ goal, definition: writingDefinition });
    assert.equal(resolved.target, 'project-file', goal);
    assert.deepEqual(resolved.requestedPaths, [expected], goal);
    assert.equal(resolved.requiresClarification, false, goal);
  }
});

test('[v320-H3 use-clarify] Writing clarification preserves pending use and native tools', async () => {
  const host = makeTestHost({ noUI: true });
  try {
    gitFixture(host.project);
    writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({
      preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md', 'docs/**'], maxRisk: 'complex' }],
    }));
    host.start(true, host.project);
    await host.command('use', 'writing');
    host.input('rpc', '写一篇文章并保存');
    const clarified = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(clarified.systemPrompt), /TARGET_CLARIFICATION_REQUIRED/u);
    assert.equal(host.toolCall('bash', { command: 'git log --oneline -5' }), undefined);
    assert.equal(host.toolCall('last30days'), undefined);
    assert.equal(stateFiles(host.agentDir).length, 0);
    host.input('rpc', '保存到 docs/article.html');
    const started = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(started.systemPrompt), /Workflow: writing \(explicit\)/u);
    const files = stateFiles(host.agentDir);
    assert.equal(files.length, 1);
    const state = JSON.parse(readFileSync(files[0]!, 'utf8')).state as Record<string, any>;
    assert.equal(state.workflowId, 'writing');
    assert.equal(state.target, 'project-file');
    assert.deepEqual(state.goalSnapshot.requestedPaths, ['docs/article.html']);
  } finally {
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }
});

test('[v320-H3 clarify-override] clarification can replace unresolved multi-file paths', async () => {
  const host = makeTestHost({ noUI: true });
  try {
    gitFixture(host.project);
    writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({
      preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md', 'docs/**'], maxRisk: 'complex' }],
    }));
    host.start(true, host.project);
    await host.command('use', 'writing');
    host.input('rpc', '把结果写入 docs/a.md 和 docs/b.html');
    const clarified = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(clarified.systemPrompt), /TARGET_CLARIFICATION_REQUIRED/u);
    host.input('rpc', '只保存到 docs/b.html');
    const started = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(started.systemPrompt), /Workflow: writing \(explicit\)/u);
    const files = stateFiles(host.agentDir);
    assert.equal(files.length, 1);
    const state = JSON.parse(readFileSync(files[0]!, 'utf8')).state as Record<string, any>;
    assert.equal(state.target, 'project-file');
    assert.deepEqual(state.goalSnapshot.requestedPaths, ['docs/b.html']);
  } finally {
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }
});

test('[v320-H3 clarify-no-downgrade] style clarification stays pending and merges into goal; path-only overrides', async () => {
  const host = makeTestHost({ noUI: true });
  try {
    gitFixture(host.project);
    writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({
      preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md', 'docs/**'], maxRisk: 'complex' }],
    }));
    host.start(true, host.project);
    await host.command('use', 'writing');
    host.input('rpc', '把结果写入 docs/a.md 和 docs/b.html');
    await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    host.input('rpc', '用中文，面向开发者');
    const still = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(still.systemPrompt), /TARGET_CLARIFICATION_REQUIRED/u);
    assert.equal(stateFiles(host.agentDir).length, 0);
    host.input('rpc', 'docs/b.html');
    const started = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(started.systemPrompt), /Workflow: writing \(explicit\)/u);
    const files = stateFiles(host.agentDir);
    assert.equal(files.length, 1);
    const state = JSON.parse(readFileSync(files[0]!, 'utf8')).state as Record<string, any>;
    assert.equal(state.target, 'project-file');
    assert.deepEqual(state.goalSnapshot.requestedPaths, ['docs/b.html']);
    assert.match(state.goal, /用中文，面向开发者/u);
  } finally {
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }
});

test('[v320-H3 clarify-explicit-response] explicit response clarification still activates response', async () => {
  const host = makeTestHost({ noUI: true });
  try {
    gitFixture(host.project);
    writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({
      preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md', 'docs/**'], maxRisk: 'complex' }],
    }));
    host.start(true, host.project);
    await host.command('use', 'writing');
    host.input('rpc', '把结果写入 docs/a.md 和 docs/b.html');
    await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    host.input('rpc', '直接回复，不用保存');
    const started = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(started.systemPrompt), /Workflow: writing \(explicit\)/u);
    const files = stateFiles(host.agentDir);
    assert.equal(files.length, 1);
    const state = JSON.parse(readFileSync(files[0]!, 'utf8')).state as Record<string, any>;
    assert.equal(state.target, 'response');
    assert.deepEqual(state.goalSnapshot.requestedPaths, []);
  } finally {
    rmSync(path.dirname(host.agentDir), { recursive: true, force: true });
  }
});

test('[v320-H3 clarify-priority] negated/reference paths do not become targets and final clarification is frozen', async () => {
  const makeHost = async () => {
    const host = makeTestHost({ noUI: true });
    gitFixture(host.project);
    writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({
      preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md', 'docs/**'], maxRisk: 'complex' }],
    }));
    host.start(true, host.project);
    await host.command('use', 'writing');
    host.input('rpc', '把结果写入 docs/a.md 和 docs/b.html');
    await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    return host;
  };
  const negated = await makeHost();
  try {
    negated.input('rpc', '直接回复，不要保存到 docs/a.md');
    const started = await negated.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(started.systemPrompt), /Workflow: writing \(explicit\)/u);
    const files = stateFiles(negated.agentDir);
    assert.equal(files.length, 1);
    const state = JSON.parse(readFileSync(files[0]!, 'utf8')).state as Record<string, any>;
    assert.equal(state.target, 'response');
    assert.deepEqual(state.goalSnapshot.requestedPaths, []);
  } finally { rmSync(path.dirname(negated.agentDir), { recursive: true, force: true }); }

  const referenced = await makeHost();
  try {
    referenced.input('rpc', '参考 docs/b.html 的结构');
    const still = await referenced.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(still.systemPrompt), /TARGET_CLARIFICATION_REQUIRED/u);
    assert.equal(stateFiles(referenced.agentDir).length, 0);
  } finally { rmSync(path.dirname(referenced.agentDir), { recursive: true, force: true }); }

  const final = await makeHost();
  try {
    final.input('rpc', '只保存到 docs/b.html，文风幽默');
    const started = await final.before({ messageType: 'user', systemPrompt: 'BASE' });
    assert.match(String(started.systemPrompt), /Workflow: writing \(explicit\)/u);
    const files = stateFiles(final.agentDir);
    assert.equal(files.length, 1);
    const state = JSON.parse(readFileSync(files[0]!, 'utf8')).state as Record<string, any>;
    assert.equal(state.target, 'project-file');
    assert.deepEqual(state.goalSnapshot.requestedPaths, ['docs/b.html']);
    assert.match(state.goal, /文风幽默/u);
    assert.match(state.g0Receipt.goal, /文风幽默/u);
  } finally { rmSync(path.dirname(final.agentDir), { recursive: true, force: true }); }
});

test('[v320-H3 clarify-p2] path-only README/about and bare no-save clarifications resolve', async () => {
  const makeHost = async () => {
    const host = makeTestHost({ noUI: true });
    gitFixture(host.project);
    writeFileSync(path.join(host.agentDir, 'workflows', 'settings.json'), JSON.stringify({
      preauthorizedScopes: [{ root: host.project, allowedPaths: ['README.md', 'docs/**'], maxRisk: 'complex' }],
    }));
    host.start(true, host.project);
    await host.command('use', 'writing');
    host.input('rpc', '把结果写入 docs/a.md 和 docs/b.html');
    await host.before({ messageType: 'user', systemPrompt: 'BASE' });
    return host;
  };
  for (const pathInput of ['docs/README.md', 'docs/about.html']) {
    const host = await makeHost();
    try {
      host.input('rpc', pathInput);
      const started = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
      assert.match(String(started.systemPrompt), /Workflow: writing \(explicit\)/u, pathInput);
      const files = stateFiles(host.agentDir);
      assert.equal(files.length, 1, pathInput);
      const state = JSON.parse(readFileSync(files[0]!, 'utf8')).state as Record<string, any>;
      assert.equal(state.target, 'project-file', pathInput);
      assert.deepEqual(state.goalSnapshot.requestedPaths, [pathInput], pathInput);
    } finally { rmSync(path.dirname(host.agentDir), { recursive: true, force: true }); }
  }
  for (const reply of ['不要保存', '不需要保存']) {
    const host = await makeHost();
    try {
      host.input('rpc', reply);
      const started = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
      assert.match(String(started.systemPrompt), /Workflow: writing \(explicit\)/u, reply);
      const files = stateFiles(host.agentDir);
      assert.equal(files.length, 1, reply);
      const state = JSON.parse(readFileSync(files[0]!, 'utf8')).state as Record<string, any>;
      assert.equal(state.target, 'response', reply);
      assert.deepEqual(state.goalSnapshot.requestedPaths, [], reply);
    } finally { rmSync(path.dirname(host.agentDir), { recursive: true, force: true }); }
  }
});

test('[v320-H3 target P1] quoted paths preserve spaces, commas and connectors', () => {
  for (const [goal, expected] of [
    ['write article to "docs/research and development.html"', 'docs/research and development.html'],
    ['write article to "docs/a,b.html"', 'docs/a,b.html'],
  ] as const) {
    const resolved = resolveTarget({ goal, definition: writingDefinition });
    assert.equal(resolved.target, 'project-file', goal);
    assert.deepEqual(resolved.requestedPaths, [expected], goal);
  }
});
