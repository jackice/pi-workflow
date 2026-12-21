// H9/H7 candidate freeze: build from clean git-archive trees, pack tarballs, record hashes and load-check bundles.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = process.cwd();
const repos = {
  workflow: repo,
  subagents: path.resolve(repo, '../pi-subagents'),
  gate: path.resolve(repo, '../pi-approval-gate'),
  todo: path.resolve(repo, '../pi-session-todo'),
};
const evidence = path.join(repo, 'docs/acceptance/2026-12-21-h7-convergence/candidate');
const work = mkdtempSync(path.join(tmpdir(), 'h9-candidate-'));
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sha = (value) => createHash('sha256').update(value).digest('hex');
const fileSha = (file) => sha(readFileSync(file));

function cleanArchive(name, dir) {
  const target = path.join(work, `src-${name}`);
  mkdirSync(target, { recursive: true });
  const archive = path.join(work, `${name}.tar`);
  run('git', ['-C', dir, 'archive', '--format=tar', 'HEAD', '-o', archive], work);
  run('tar', ['-xf', archive, '-C', target], work);
  const nodeModules = path.join(dir, 'node_modules');
  if (existsSync(nodeModules)) symlinkSync(nodeModules, path.join(target, 'node_modules'), 'dir');
  return target;
}

function pack(name, dir, build) {
  const workingTreeDirty = run('git', ['-C', dir, 'status', '--porcelain'], dir)
    .split('\n')
    .filter(Boolean)
    .some((line) => !/ docs\/(acceptance|evidence)\//u.test(` ${line}`));
  const sourceDir = cleanArchive(name, dir);
  if (build) run('bun', ['run', 'build'], sourceDir);
  const out = path.join(work, `out-${name}`);
  mkdirSync(out, { recursive: true });
  const line = run('npm', ['pack', '--pack-destination', out, '--silent'], sourceDir).split('\n').pop();
  const tarball = path.join(out, line);
  const copy = path.join(evidence, 'packages', path.basename(tarball));
  cpSync(tarball, copy);
  const extractRoot = path.join(work, `extract-${name}`);
  mkdirSync(extractRoot, { recursive: true });
  run('tar', ['-xzf', tarball, '-C', extractRoot], work);
  const packageDir = path.join(extractRoot, 'package');
  const nodeModules = path.join(dir, 'node_modules');
  if (existsSync(nodeModules)) symlinkSync(nodeModules, path.join(packageDir, 'node_modules'), 'dir');
  const pkg = JSON.parse(readFileSync(path.join(sourceDir, 'package.json'), 'utf8'));
  return {
    packageDir,
    tarball: copy,
    sha256: fileSha(copy),
    gitHead: run('git', ['-C', dir, 'rev-parse', 'HEAD'], dir),
    version: pkg.version,
    packageName: pkg.name,
    sourceTree: 'git-archive HEAD',
    workingTreeDirty,
  };
}

try {
  rmSync(evidence, { recursive: true, force: true });
  mkdirSync(path.join(evidence, 'packages'), { recursive: true });
  const packages = {
    workflow: pack('workflow', repos.workflow, true),
    subagents: pack('subagents', repos.subagents, true),
    gate: pack('gate', repos.gate, false),
    todo: pack('todo', repos.todo, false),
  };

  const entries = [
    path.join(packages.workflow.packageDir, 'bundle/index.js'),
    path.join(packages.subagents.packageDir, 'bundle/index.js'),
    path.join(packages.gate.packageDir, 'index.ts'),
    path.join(packages.todo.packageDir, 'index.ts'),
  ];
  const agentDir = path.join(work, 'agent');
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(path.join(agentDir, 'settings.json'), '{}\n');
  const piEntry = '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-coding-agent/dist/index.js';
  const { discoverAndLoadExtensions } = await import(pathToFileURL(piEntry).href);
  const loaded = await discoverAndLoadExtensions(entries, '/tmp', agentDir);
  const tools = loaded.extensions.flatMap((extension) => [...(extension.tools ?? new Map()).entries()]);
  const commands = loaded.extensions.flatMap((extension) => [...(extension.commands ?? new Map()).keys()]).sort();
  const task = tools.find(([name]) => name === 'task')?.[1];
  const schema = task?.definition?.parameters ?? task?.definition?.schema ?? task?.parameters;
  const properties = Object.keys(schema?.properties ?? {}).sort();
  const checks = {
    noLoadErrors: loaded.errors.length === 0,
    noLoadWarnings: loaded.warnings.length === 0,
    workflowTool: tools.some(([name]) => name === 'workflow'),
    workflowCommand: commands.includes('workflow'),
    subagentsCommand: commands.includes('subagents'),
    sessionTodoTool: tools.some(([name]) => name === 'session_todo'),
    noLegacyTaskFields: !properties.includes('deliveryId') && !properties.includes('nodeId'),
    isolatedAgentDir: agentDir.startsWith(tmpdir()),
  };

  const hashedFiles = {
    workflow: {
      'bundle/index.js': fileSha(path.join(packages.workflow.packageDir, 'bundle/index.js')),
      'package.json': fileSha(path.join(packages.workflow.packageDir, 'package.json')),
    },
    subagents: {
      'bundle/index.js': fileSha(path.join(packages.subagents.packageDir, 'bundle/index.js')),
      'bundle/protocol-v2.js': fileSha(path.join(packages.subagents.packageDir, 'bundle/protocol-v2.js')),
      'package.json': fileSha(path.join(packages.subagents.packageDir, 'package.json')),
    },
    gate: {
      'index.ts': fileSha(path.join(packages.gate.packageDir, 'index.ts')),
      'src/execution-activity.ts': fileSha(path.join(packages.gate.packageDir, 'src/execution-activity.ts')),
      'package.json': fileSha(path.join(packages.gate.packageDir, 'package.json')),
    },
    todo: {
      'index.ts': fileSha(path.join(packages.todo.packageDir, 'index.ts')),
      'package.json': fileSha(path.join(packages.todo.packageDir, 'package.json')),
    },
  };
  const fixtures = {
    'probes/h9-convergence-packed-e2e.mjs': fileSha(path.join(repo, 'probes/h9-convergence-packed-e2e.mjs')),
    'probes/h9-convergence-child-provider.mjs': fileSha(path.join(repo, 'probes/h9-convergence-child-provider.mjs')),
    'probes/h9-convergence-parent-probe.mjs': fileSha(path.join(repo, 'probes/h9-convergence-parent-probe.mjs')),
    'probes/h7-02-routing-fixtures.json': fileSha(path.join(repo, 'probes/h7-02-routing-fixtures.json')),
    'probes/h7-02-production-real.mjs': fileSha(path.join(repo, 'probes/h7-02-production-real.mjs')),
    'probes/h7-02-routing-run.mjs': fileSha(path.join(repo, 'probes/h7-02-routing-run.mjs')),
    'probes/h7-02-smoke.mjs': fileSha(path.join(repo, 'probes/h7-02-smoke.mjs')),
    'probes/h7-02-chat-plan.mjs': fileSha(path.join(repo, 'probes/h7-02-chat-plan.mjs')),
    'probes/h7-02-dual-pass.mjs': fileSha(path.join(repo, 'probes/h7-02-dual-pass.mjs')),
    'probes/h7-02-managed-writing.mjs': fileSha(path.join(repo, 'probes/h7-02-managed-writing.mjs')),
    'probes/h7-02-managed-investigation.mjs': fileSha(path.join(repo, 'probes/h7-02-managed-investigation.mjs')),
    'probes/h7-02-abnormal.mjs': fileSha(path.join(repo, 'probes/h7-02-abnormal.mjs')),
    'probes/h7-02-host-dual-pass.mjs': fileSha(path.join(repo, 'probes/h7-02-host-dual-pass.mjs')),
    'probes/h7-02-host-conflict.mjs': fileSha(path.join(repo, 'probes/h7-02-host-conflict.mjs')),
    'probes/h7-02-long-check.mjs': fileSha(path.join(repo, 'probes/h7-02-long-check.mjs')),
    'probes/h7-02-a27-slo.mjs': fileSha(path.join(repo, 'probes/h7-02-a27-slo.mjs')),
    'probes/h7-02-a27-runtime.mjs': fileSha(path.join(repo, 'probes/h7-02-a27-runtime.mjs')),
    'probes/h7-candidate-binding.mjs': fileSha(path.join(repo, 'probes/h7-candidate-binding.mjs')),
    'docs/acceptance/2026-12-11-h7/expected-evidence.json': fileSha(path.join(repo, 'docs/acceptance/2026-12-11-h7/expected-evidence.json')),
  };
  const environment = {
    node: process.version,
    bun: run('bun', ['--version'], repo),
    npm: run('npm', ['--version'], repo),
    pi: run('/Users/jackice/.bun/bin/pi', ['--version'], repo),
    piCodingAgent: JSON.parse(readFileSync(piEntry.replace(/\/dist\/index\.js$/u, '/package.json'), 'utf8')).version,
    piAi: JSON.parse(readFileSync('/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-ai/package.json', 'utf8')).version,
    git: run('git', ['--version'], repo),
  };
  const summary = {
    version: 1,
    schema: 'h9-candidate-freeze@1',
    generatedAt: new Date().toISOString(),
    sourceCommit: run('git', ['-C', repo, 'rev-parse', 'HEAD'], repo),
    sourceDirty: run('git', ['-C', repo, 'status', '--porcelain', '--', 'index.ts', 'src', 'package.json', 'probes', 'workflows'], repo).length > 0,
    packages: Object.fromEntries(Object.entries(packages).map(([name, value]) => [name, {
      packageName: value.packageName,
      version: value.version,
      gitHead: value.gitHead,
      sha256: value.sha256,
      tarball: path.basename(value.tarball),
      workingTreeDirty: value.workingTreeDirty,
      files: hashedFiles[name],
    }])),
    load: {
      entries: entries.map((entry) => path.relative(work, entry)),
      toolNames: tools.map(([name]) => name).sort(),
      commands,
      taskProperties: properties,
      errors: loaded.errors,
      warnings: loaded.warnings,
      checks,
    },
    fixtures,
    environment,
    allPassed: Object.values(checks).every(Boolean),
  };
  writeFileSync(path.join(evidence, 'result.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
  if (!summary.allPassed) process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
