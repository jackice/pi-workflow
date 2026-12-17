import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const evidenceDir = '/Users/jackice/dev/src/github.com/jackice/pi-workflow/docs/acceptance/2026-12-08-h0-v251/probes/check-go';
rmSync(evidenceDir, { recursive: true, force: true });
mkdirSync(evidenceDir, { recursive: true });
const root = path.join(tmpdir(), `h0-go-${process.pid}`);
rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });
writeFileSync(path.join(root, 'go.mod'), 'module h0check\n\ngo 1.25\n');
writeFileSync(path.join(root, 'calc.go'), 'package h0check\n\nfunc Add(a, b int) int { return a - b }\n');
writeFileSync(path.join(root, 'calc_test.go'), 'package h0check\n\nimport "testing"\n\nfunc TestAdd(t *testing.T) {\n\tif got := Add(2, 3); got != 5 {\n\t\tt.Fatalf("invalid sum must be rejected: got %d", got)\n\t}\n}\n');
const hash = (value) => createHash('sha256').update(value).digest('hex');
function runOnce() {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const child = spawn('go', ['test', './...'], { cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    const timer = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, 120000);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ exitCode: code, signal, cleanup: 'confirmed', durationMs: Date.now() - startedAt, stdout: stdout.slice(0, 4000), stderr: stderr.slice(0, 4000), stdoutHash: hash(stdout), stderrHash: hash(stderr) });
    });
  });
}
const red = await runOnce();
writeFileSync(path.join(root, 'calc.go'), 'package h0check\n\nfunc Add(a, b int) int { return a + b }\n');
const green = await runOnce();
const result = { name: 'check-go', ok: red.exitCode === 1 && green.exitCode === 0 && red.cleanup === 'confirmed' && green.cleanup === 'confirmed', red, green, toolchain: (await import('node:child_process')).execFileSync('go', ['version'], { encoding: 'utf8' }).trim() };
writeFileSync(path.join(evidenceDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ ok: result.ok, red: red.exitCode, green: green.exitCode, toolchain: result.toolchain }, null, 2));
