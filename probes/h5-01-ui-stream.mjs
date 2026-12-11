import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const uiRepo = '/Users/jackice/dev/src/github.com/jackice/pi-ui';
const log = process.env.H5_STREAM_LOG;
if (log === undefined) throw new Error('H5_STREAM_LOG is required');
const work = `/tmp/h5-ui-stream-${process.pid}-${Date.now()}`;
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
mkdirSync(work, { recursive: true }); mkdirSync(path.dirname(log), { recursive: true });
const out = path.join(work, 'ui'); mkdirSync(out, { recursive: true });
const line = run('npm', ['pack', '--pack-destination', out], uiRepo).trim().split('\n').pop();
const extract = path.join(work, 'extract'); mkdirSync(extract, { recursive: true });
run('tar', ['-xzf', path.join(out, line), '-C', extract], out);
const packageDir = path.join(extract, 'package'); symlinkSync(path.join(uiRepo, 'node_modules'), path.join(packageDir, 'node_modules'), 'dir');
const { StatusLine } = await import(path.join(packageDir, 'dist/index.js'));
const { TodoView } = await import(path.join(packageDir, 'dist/views/todo.js'));
const { displayWidth } = await import(path.join(packageDir, 'dist/core/ansi.js'));
const theme = { fg: (tone, text) => `\x1b[38;5;${({ text: 252, muted: 245, accent: 117, success: 114, warning: 221, error: 203, border: 240 })[tone] ?? 252}m${text}\x1b[0m`, bold: (text) => `\x1b[1m${text}\x1b[22m` };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
process.stdout.write('\x1b[?1049h');
try {
  for (let revision = 1; revision <= 16; revision++) {
    const width = Math.max(20, process.stdout.columns ?? 80);
    const status = new StatusLine(theme, { icon: '◆', title: 'feature/standard 工作流', path: 'src/集成/projection-v2.ts', meta: `stream rev ${revision} · ${revision < 5 ? '范围' : revision < 10 ? '实现' : '验证'}`, tone: revision < 5 ? 'accent' : revision < 10 ? 'warning' : 'success' });
    const todo = { title: '工程阶段', mode: 'serial', phases: [{ id: 'p', name: '实现投影', tasks: [{ id: 't1', content: 'live resize 与 streaming', status: revision < 10 ? 'in_progress' : 'completed' }, { id: 't2', content: 'CJK 😀 宽度', status: 'pending' }] }], currentTaskId: 't1' };
    const view = new TodoView(theme, { model: todo, expanded: true, maxLines: 10 });
    const lines = [...status.render(width), ...view.render(width)];
    process.stdout.write('\x1b[2J\x1b[H');
    process.stdout.write(lines.join('\n'));
    process.stdout.write(`\nframe revision=${revision} width=${width}\n`);
    const widths = lines.map((value) => displayWidth(value));
    appendFileSync(log, `${JSON.stringify({ ts: Date.now(), revision, width, lines: lines.length, maxWidth: Math.max(...widths), overflow: widths.some((value) => value > width), background: lines.some((value) => /\x1b\[(?:4[0-9]|48;)/.test(value)) })}\n`);
    await sleep(450);
  }
  await sleep(1500);
} finally {
  process.stdout.write('\x1b[?1049l');
  rmSync(work, { recursive: true, force: true });
}
