// H0-05 RegressionBinding 最小 fixture：
// 冻结测试输入 manifest、真实 Red/Green、弱化断言失效、独立临时 worktree 重建 Red、跨树身份区分。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const evidenceDir = '/Users/jackice/dev/src/github.com/jackice/pi-workflow/docs/acceptance/2026-12-08-h0-v251/probes/regression-binding';
rmSync(evidenceDir, { recursive: true, force: true });
mkdirSync(evidenceDir, { recursive: true });

const root = path.join(tmpdir(), `h0-regression-${process.pid}`);
rmSync(root, { recursive: true, force: true });
const repo = path.join(root, 'repo');
mkdirSync(repo, { recursive: true });
const run = (command, args, cwd = repo, allowFail = false) => {
  try {
    return { code: 0, out: execFileSync(command, args, { cwd, encoding: 'utf8' }), err: '' };
  } catch (error) {
    if (!allowFail) throw error;
    return { code: error.status ?? 1, out: String(error.stdout ?? ''), err: String(error.stderr ?? '') };
  }
};
const sha = (value) => createHash('sha256').update(value).digest('hex');
const canonical = (value) => JSON.stringify(value);

run('git', ['init', '-q', '-b', 'main']);
run('git', ['config', 'user.email', 'h0@example.com']);
run('git', ['config', 'user.name', 'H0']);

const write = (relative, content) => writeFileSync(path.join(repo, relative), content);
write('calc.js', 'export const add = (a, b) => a - b;\n');
write('calc.test.js', [
  "import assert from 'node:assert/strict';",
  "import { add } from './calc.js';",
  "assert.equal(add(2, 3), 5, 'invalid sum must be rejected');",
  '',
].join('\n'));
run('git', ['add', '-A']);
run('git', ['commit', '-qm', 'base buggy calc']);
const base = run('git', ['rev-parse', 'HEAD']).out.trim();

const testInputs = () => {
  const files = ['calc.test.js'];
  const entries = files.map((relative) => ({ relative, sha256: sha(readFileSync(path.join(repo, relative))) }));
  return { files: entries, digest: sha(canonical(entries)) };
};

const check = (cwd = repo) => {
  const result = run('node', ['calc.test.js'], cwd, true);
  const assertionFailure = result.code !== 0 && /invalid sum must be rejected/.test(result.err);
  return { exitCode: result.code, assertionFailure, stdout: result.out, stderr: result.err };
};

const binding = () => ({
  regressionId: 'add-positive',
  expectedCase: 'add-negative-case',
  expectedFailure: 'invalid sum must be rejected',
  testInputs: testInputs(),
  logicalRegressionDigest: sha(canonical({ case: 'add-positive', expectedFailure: 'invalid sum must be rejected', argv: ['node', 'calc.test.js'], testInputs: testInputs().digest })),
});

const redBinding = binding();
const red = check();
const baseline = { base, productionManifest: { 'calc.js': sha(readFileSync(path.join(repo, 'calc.js'))) }, binding: redBinding };

writeFileSync(path.join(repo, 'calc.js'), 'export const add = (a, b) => a + b;\n');
const green = check();
const greenBinding = binding();

// 弱化断言：同名测试但断言内容改变 -> testInputs digest 必须失效。
write('calc.test.js', [
  "import assert from 'node:assert/strict';",
  "import { add } from './calc.js';",
  "assert.ok(add(2, 3) !== undefined);",
  '',
].join('\n'));
const weakened = binding();
const weakenedDigestChanged = weakened.testInputs.digest !== redBinding.testInputs.digest;
const redBindingInvalidated = weakenedDigestChanged;

// 在独立临时 worktree 重建 Red：恢复 base 生产代码，仅应用“修复前”的原始测试输入。
const rebuildRoot = path.join(root, 'rebuild');
run('git', ['worktree', 'add', '--detach', rebuildRoot, base]);
const originalTest = [
  "import assert from 'node:assert/strict';",
  "import { add } from './calc.js';",
  "assert.equal(add(2, 3), 5, 'invalid sum must be rejected');",
  '',
].join('\n');
writeFileSync(path.join(rebuildRoot, 'calc.test.js'), originalTest);
const rebuildRed = check(rebuildRoot);
const currentTreeUnchanged = readFileSync(path.join(repo, 'calc.js'), 'utf8').includes('a + b');
const productionNotCopied = readFileSync(path.join(rebuildRoot, 'calc.js'), 'utf8').includes('a - b');

// 跨树身份：逻辑身份相同，执行身份（含实际 root）不同。
const execIdentity = (cwd) => sha(canonical({ root: cwd, argv: ['node', 'calc.test.js'], cwd: '.' }));
const crossTree = {
  logicalSame: greenBinding.logicalRegressionDigest === redBinding.logicalRegressionDigest,
  executionDifferent: execIdentity(repo) !== execIdentity(rebuildRoot),
};

const result = {
  name: 'regression-binding',
  ok: red.assertionFailure && green.exitCode === 0 && redBindingInvalidated && rebuildRed.assertionFailure && currentTreeUnchanged && productionNotCopied && crossTree.logicalSame && crossTree.executionDifferent,
  baseline,
  red,
  green,
  weakenedDigestChanged,
  redBindingInvalidated,
  rebuild: { rebuildRed, currentTreeUnchanged, productionNotCopied },
  crossTree,
};
writeFileSync(path.join(evidenceDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ ok: result.ok, red: red.exitCode, green: green.exitCode, weakenedDigestChanged, rebuildRed: rebuildRed.exitCode, crossTree }, null, 2));
