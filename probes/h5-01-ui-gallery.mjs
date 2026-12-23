import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { candidateBinding, resolveCandidateBundles } from './h7-candidate-binding.mjs';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const candidateBundles = resolveCandidateBundles(repo);
const uiRepo = '/Users/jackice/dev/src/github.com/jackice/pi-ui';
const evidence = path.resolve(process.env.H5_UI_EVIDENCE ?? path.join(repo, 'docs/acceptance/2026-12-11-h5/ui'));
const work = `/tmp/h5-ui-${process.pid}-${Date.now()}`;
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sha = (value) => createHash('sha256').update(value).digest('hex');
rmSync(work, { recursive: true, force: true }); mkdirSync(evidence, { recursive: true }); mkdirSync(work, { recursive: true });
const out = path.join(work, 'ui'); mkdirSync(out, { recursive: true });
const line = run('npm', ['pack', '--pack-destination', out], uiRepo).trim().split('\n').pop();
const tarball = path.join(out, line); const extract = path.join(work, 'extract'); mkdirSync(extract, { recursive: true });
run('tar', ['-xzf', tarball, '-C', extract], out);
const packageDir = path.join(extract, 'package'); symlinkSync(path.join(uiRepo, 'node_modules'), path.join(packageDir, 'node_modules'), 'dir');
const { StatusLine } = await import(path.join(packageDir, 'dist/index.js'));
const { TodoView } = await import(path.join(packageDir, 'dist/views/todo.js'));
const { displayWidth } = await import(path.join(packageDir, 'dist/core/ansi.js'));
const workflowPackageDir = candidateBundles.packages.workflow.packageDir;
await import(path.join(workflowPackageDir, 'src/integrations/ui-model.ts'));
const { startRun } = await import(path.join(workflowPackageDir, 'src/core/reducer.ts'));
const { FEATURE_STANDARD } = await import(path.join(workflowPackageDir, 'src/playbooks/builtin.ts'));
const { TodoProjectionConsumer } = await import(path.join(workflowPackageDir, 'src/integrations/todo-projection.ts'));
const { createWorkflowUiModel } = await import(path.join(workflowPackageDir, 'src/integrations/ui-model.ts'));
const palettes = {
  mocha: { text: 252, muted: 245, accent: 117, success: 114, warning: 221, error: 203, border: 240 },
  latte: { text: 236, muted: 243, accent: 25, success: 28, warning: 136, error: 160, border: 250 },
};
const theme = (palette) => ({
  fg(tone, text) { return `\x1b[38;5;${palette[tone] ?? palette.text}m${text}\x1b[0m`; },
  bold(text) { return `\x1b[1m${text}\x1b[22m`; },
});
const uiRun = startRun({ id: 'h5-ui', sessionId: 'h5-ui', goal: 'UI gallery fixture', mode: 'coding', risk: 'standard', playbook: FEATURE_STANDARD }).run;
const projection = new TodoProjectionConsumer({ ownerRef: 'h5-ui' }).apply({
  protocolVersion: 1, ownerRef: 'h5-ui', generation: 1, revision: 1,
  phases: [
    { id: 'scope', name: '范围 范围 📐', tasks: [{ id: 't1', content: '确认目标与验收', status: 'completed' }, { id: 't2', content: '写失败测试 🧪', status: 'completed' }] },
    { id: 'implement', name: '实现 实现', tasks: [{ id: 't3', content: '接 projection:v2 桥', status: 'in_progress' }, { id: 't4', content: 'CJK 宽度与 emoji 😀 检查', status: 'pending' }] },
    { id: 'verify', name: '验证', tasks: [{ id: 't5', content: '真实终端/宽度/resize', status: 'pending' }] },
  ],
  currentTaskId: 't3',
});
const todo = createWorkflowUiModel({ run: uiRun, todo: projection.state?.projection }).todo;
const widths = [40, 64, 80, 120, 240];
const renders = [];
for (const [name, palette] of Object.entries(palettes)) {
  const current = theme(palette);
  for (const width of widths) {
    const status = new StatusLine(current, { icon: '◆', title: 'feature/standard 工作流', path: 'src/集成/projection-v2.ts', meta: 'active · 实现 · rev 7', tone: 'accent' });
    const view = new TodoView(current, { model: todo, expanded: true, maxPhases: 4, maxTasks: 6, maxLines: 12 });
    const lines = [...status.render(width), ...view.render(width)];
    const actual = lines.map((value) => displayWidth(value));
    renders.push({ theme: name, width, lines: lines.length, maxWidth: Math.max(...actual), overflow: actual.some((value) => value > width), ansiBackground: lines.some((value) => /\x1b\[(?:4[0-9]|48;)/.test(value)) });
    console.log(`--- ${name} width=${width} ---`);
    for (const value of lines) console.log(value);
  }
}
const summary = { generatedAt: new Date().toISOString(), binding: candidateBinding(repo, { loaded: candidateBundles.loaded }), package: sha(readFileSync(tarball)), renders, allPassed: renders.every((entry) => !entry.overflow && !entry.ansiBackground) };
writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(summary, null, 2)}\n`);
rmSync(work, { recursive: true, force: true });
if (!summary.allPassed) process.exitCode = 1;
