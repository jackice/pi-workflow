import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const evidence = path.join(repo, 'docs/acceptance/2026-12-11-h5/crash');
const work = `/tmp/h5-02-inventory-${process.pid}-${Date.now()}`;
const packages = {
  workflow: repo,
  subagents: '/Users/jackice/dev/src/github.com/jackice/pi-subagents',
  gate: '/Users/jackice/dev/src/github.com/jackice/pi-approval-gate',
  sessionTodo: '/Users/jackice/dev/src/github.com/jackice/pi-session-todo',
  annotate: '/Users/jackice/dev/src/github.com/jackice/pi-annotate',
  lsp: '/Users/jackice/dev/src/github.com/jackice/pi-lsp',
  dap: '/Users/jackice/dev/src/github.com/jackice/pi-dap',
  ui: '/Users/jackice/dev/src/github.com/jackice/pi-ui',
};
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sha = (value) => createHash('sha256').update(value).digest('hex');
rmSync(work, { recursive: true, force: true }); mkdirSync(work, { recursive: true }); mkdirSync(evidence, { recursive: true });
const result = { generatedAt: new Date().toISOString(), packages: {} };
for (const [name, dir] of Object.entries(packages)) {
  const out = path.join(work, name); mkdirSync(out, { recursive: true });
  const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const gitHead = run('git', ['rev-parse', 'HEAD'], dir).trim();
  const status = run('git', ['status', '--porcelain'], dir).trim().split('\n').filter(Boolean);
  const diff = run('git', ['diff', 'HEAD'], dir);
  const line = run('npm', ['pack', '--pack-destination', out], dir).trim().split('\n').pop();
  const tarball = path.join(out, line);
  result.packages[name] = { dir, version: pkg.version, gitHead, dirty: status.length > 0, dirtyPaths: status, diffSha256: sha(diff), tarball: line, sha256: sha(readFileSync(tarball)), bytes: readFileSync(tarball).length, extensions: pkg.pi?.extensions ?? [] };
}
result.allClean = Object.values(result.packages).every((entry) => !entry.dirty);
writeFileSync(path.join(evidence, 'inventory.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
rmSync(work, { recursive: true, force: true });
if (!result.allClean) process.exitCode = 2;
