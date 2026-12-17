import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { captureGitBaseline, scopeDrift } from '/Users/jackice/dev/src/github.com/jackice/pi-workflow/src/evidence/scope.ts';

const evidenceDir = '/Users/jackice/dev/src/github.com/jackice/pi-workflow/docs/acceptance/2026-12-08-h0-v251/probes/git-baseline';
rmSync(evidenceDir, { recursive: true, force: true });
mkdirSync(evidenceDir, { recursive: true });
const root = path.join(tmpdir(), `h0-git-${process.pid}`);
rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });
const run = (args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' });
run(['init', '-q', '-b', 'main']);
run(['config', 'user.email', 'h0@example.com']);
run(['config', 'user.name', 'H0']);
writeFileSync(path.join(root, 'a b.txt'), 'A\n');
writeFileSync(path.join(root, 'ünïcode.txt'), 'U\n');
writeFileSync(path.join(root, 'line\nbreak.txt'), 'L\n');
writeFileSync(path.join(root, 'old.txt'), 'O\n');
symlinkSync('a b.txt', path.join(root, 'link.txt'));
run(['add', '-A']);
run(['commit', '-qm', 'base']);
run(['mv', 'old.txt', 'new.txt']);
writeFileSync(path.join(root, 'a b.txt'), 'A2\n');
writeFileSync(path.join(root, 'untracked space.txt'), 'X\n');
writeFileSync(path.join(root, 'link\nnew.txt'), 'N\n');
const baseline = captureGitBaseline(root);
const expected = ['a b.txt', 'link\nnew.txt', 'new.txt', 'untracked space.txt'];
const missing = expected.filter((item) => !baseline.changedPaths.includes(item));
const before = baseline.digest;
writeFileSync(path.join(root, 'a b.txt'), 'A3\n');
const drift = scopeDrift(baseline, root);
const result = {
  name: 'git-baseline',
  ok: baseline.head !== null && missing.length === 0 && drift.drift === true && drift.digest !== before,
  head: baseline.head,
  changedPaths: baseline.changedPaths,
  missing,
  digest: baseline.digest,
  drift: drift.drift,
  symlinkTracked: baseline.changedPaths.includes('link.txt') === false,
};
writeFileSync(path.join(evidenceDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
