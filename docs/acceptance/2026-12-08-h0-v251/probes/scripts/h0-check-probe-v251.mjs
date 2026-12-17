// H0-05 本地检查适配探针：真实执行五语言（可用者）Red/Green、退出码、清理与进程组。
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = '/Users/jackice/dev/src/github.com/jackice/pi-workflow';
const fixtures = path.join(repo, 'tests/fixtures/checks');
const evidenceDir = '/Users/jackice/dev/src/github.com/jackice/pi-workflow/docs/acceptance/2026-12-08-h0-v251/probes/check-adapter';
rmSync(evidenceDir, { recursive: true, force: true });
mkdirSync(evidenceDir, { recursive: true });

const hash = (value) => createHash('sha256').update(value).digest('hex');
const results = [];

function runCheck(language, argv, cwd, timeoutMs = 120000) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const child = spawn(argv[0], argv.slice(1), { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let cleanup = 'pending';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid, 'SIGTERM'); } catch {}
      setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, 2000);
    }, timeoutMs);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      cleanup = 'confirmed';
      resolve({
        language,
        argv,
        cwd,
        exitCode: code,
        signal,
        timedOut,
        startedAt,
        endedAt: Date.now(),
        durationMs: Date.now() - startedAt,
        cleanup,
        stdoutHash: hash(stdout),
        stderrHash: hash(stderr),
        stdout: stdout.slice(0, 4000),
        stderr: stderr.slice(0, 4000),
      });
    });
  });
}

function freshFixture(name) {
  const dir = path.join(tmpdir(), `h0-check-${name}-${process.pid}-${Date.now()}`);
  cpSync(path.join(fixtures, name), dir, { recursive: true });
  return dir;
}

async function redGreen(name, applyFix, redArgv, greenArgv) {
  // Red 与 Green 各自使用全新副本，避免运行产物（__pycache__、target、*.class）跨阶段污染。
  const redDir = freshFixture(name);
  const red = await runCheck(`${name}-red`, redArgv(redDir), redDir, 180000);
  rmSync(redDir, { recursive: true, force: true });
  const greenDir = freshFixture(name);
  applyFix(greenDir);
  const green = await runCheck(`${name}-green`, greenArgv(greenDir), greenDir, 180000);
  rmSync(greenDir, { recursive: true, force: true });
  const entry = { name, red, green };
  results.push(entry);
  return entry;
}

console.error('stage nodeResult');
const nodeResult = await redGreen(
  'node',
  (dir) => { writeFileSync(path.join(dir, 'calc.js'), readFileSync(path.join(dir, 'calc.fixed.js'))); },
  (dir) => ['node', 'test.mjs'],
  () => ['node', 'test.mjs'],
);
console.error('stage bunResult');
const bunResult = await redGreen(
  'node',
  (dir) => { writeFileSync(path.join(dir, 'calc.js'), readFileSync(path.join(dir, 'calc.fixed.js'))); },
  () => ['bun', 'test.mjs'],
  () => ['bun', 'test.mjs'],
);
console.error('stage pythonResult');
const pythonResult = await redGreen(
  'python',
  (dir) => { writeFileSync(path.join(dir, 'calc.py'), readFileSync(path.join(dir, 'calc.fixed.py'))); },
  () => ['python3', '-m', 'unittest', '-q', 'test_calc'],
  () => ['python3', '-m', 'unittest', '-q', 'test_calc'],
);
console.error('stage rustResult');
const rustResult = await redGreen(
  'rust',
  (dir) => { writeFileSync(path.join(dir, 'src/lib.rs'), readFileSync(path.join(dir, 'src/lib.fixed.rs'))); },
  () => ['cargo', 'test', '--offline', '--quiet'],
  () => ['cargo', 'test', '--offline', '--quiet'],
);
console.error('stage javaResult');
const javaResult = await redGreen(
  'java',
  (dir) => { writeFileSync(path.join(dir, 'Calc.java'), readFileSync(path.join(dir, 'Calc.fixed.java'))); },
  () => ['sh', '-c', 'javac Calc.java CalcTest.java && java -ea CalcTest'],
  () => ['sh', '-c', 'javac Calc.java CalcTest.java && java -ea CalcTest'],
);

// 进程组清理：父进程与孙进程都必须在组终止后消失。
const groupDir = path.join(tmpdir(), `h0-check-group-${process.pid}`);
mkdirSync(groupDir, { recursive: true });
console.error('stage process-group');
const groupCheck = await runCheck('process-group', ['sh', '-c', 'sleep 30 & echo $! > child.pid; wait'], groupDir, 800);
const childPid = Number(readFileSync(path.join(groupDir, 'child.pid'), 'utf8').trim());
const childAlive = (() => { try { process.kill(childPid, 0); return true; } catch { return false; } })();
rmSync(groupDir, { recursive: true, force: true });

const summary = {
  generatedAt: new Date().toISOString(),
  toolchains: {
    node: process.version,
    bun: (await runCheck('bun-version', ['bun', '--version'], repo, 5000)).stdout.trim(),
    python: (await runCheck('python-version', ['python3', '--version'], repo, 5000)).stdout.trim(),
    rustc: (await runCheck('rustc-version', ['rustc', '--version'], repo, 5000)).stdout.trim(),
    cargo: (await runCheck('cargo-version', ['cargo', '--version'], repo, 5000)).stdout.trim(),
    java: (await runCheck('java-version', ['java', '-version'], repo, 5000)).stderr.trim().split('\n')[0],
    javac: (await runCheck('javac-version', ['javac', '-version'], repo, 5000)).stdout.trim(),
  },
  checks: { node: nodeResult, bun: bunResult, python: pythonResult, rust: rustResult, java: javaResult, processGroup: { run: groupCheck, childPid, childAliveAfterGroupKill: childAlive } },
  notRun: [
    { language: 'go', reason: 'go toolchain not installed (go: MISSING)' },
    { language: 'java-maven', reason: 'plain javac/java used; Maven/Gradle project identity fixture deferred to H2-03' },
  ],
};

// 判定：各语言 Red 必须是非零退出且输出为断言失败；Green 必须 0。
const assertionRed = {
  node: (run) => run.exitCode !== 0 && run.stderr.includes('"status":"fail"'),
  bun: (run) => run.exitCode !== 0 && run.stderr.includes('"status":"fail"'),
  python: (run) => run.exitCode !== 0 && /AssertionError/.test(run.stderr),
  rust: (run) => run.exitCode !== 0 && /assertion `left == right` failed/.test(run.stdout + run.stderr),
  java: (run) => run.exitCode !== 0 && /AssertionError/.test(run.stderr),
};
const verdicts = {
  node: assertionRed.node(nodeResult.red) && nodeResult.green.exitCode === 0,
  bun: assertionRed.bun(bunResult.red) && bunResult.green.exitCode === 0,
  python: assertionRed.python(pythonResult.red) && pythonResult.green.exitCode === 0,
  rust: assertionRed.rust(rustResult.red) && rustResult.green.exitCode === 0,
  java: assertionRed.java(javaResult.red) && javaResult.green.exitCode === 0,
  processGroup: groupCheck.timedOut && groupCheck.cleanup === 'confirmed' && !childAlive,
};
summary.verdicts = verdicts;
summary.ok = Object.values(verdicts).every(Boolean);

writeFileSync(path.join(evidenceDir, 'result.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify({ ok: summary.ok, verdicts, toolchains: summary.toolchains }, null, 2));
