// H0-01 环境基线采集：只读调用实际命令并落盘 manifest，避免手工抄写。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const repoRoot = path.resolve(new URL('..', import.meta.url).pathname);
const outFile = process.argv[2] ?? path.join(repoRoot, 'docs/acceptance/2026-12-07-h0/manifest.json');
const planPath = process.argv[3] ?? path.resolve(repoRoot, '../dotfiles/docs/pi-workflow/pi-workflow-implementation-plan-v2.4.md');
const dotfiles = path.resolve(repoRoot, '../dotfiles');
const agentDir = path.join(dotfiles, 'pi/.pi/agent');
const npmDir = path.join(agentDir, 'npm');
const settingsPath = path.join(agentDir, 'settings.json');

const run = (command, args, cwd = repoRoot) => {
  try {
    return { ok: true, out: execFileSync(command, args, { cwd, encoding: 'utf8' }).trim() };
  } catch (error) {
    return { ok: false, out: '', error: String(error?.stderr ?? error?.message ?? error) };
  }
};
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

const version = (() => {
  try {
    return readFileSync(path.join(agentDir, 'npm/node_modules/@jackice/pi-subagents/package.json'), 'utf8') ? null : null;
  } catch {
    return null;
  }
})();
void version;

const settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
const lock = JSON.parse(readFileSync(path.join(npmDir, 'package-lock.json'), 'utf8'));
const integrity = (name) => {
  const pkg = lock.packages?.[`node_modules/${name}`];
  return pkg === undefined ? null : { version: pkg.version, integrity: pkg.integrity, resolved: pkg.resolved };
};
const installed = (name) => {
  try {
    return JSON.parse(readFileSync(path.join(npmDir, 'node_modules', name, 'package.json'), 'utf8')).version;
  } catch {
    return null;
  }
};
const pkgFromSource = (source) => (source.startsWith('npm:') ? source.slice(4) : source.startsWith('file:') ? source : null);

const packages = (settings.packages ?? []).map((source) => {
  const name = pkgFromSource(source);
  return {
    source,
    name,
    installedVersion: name === null ? null : installed(name),
    lock: name === null ? null : integrity(name),
    path: name === null ? null : path.join(npmDir, 'node_modules', name),
  };
});

const listDir = (dir, limit = 200) => {
  if (!existsSync(dir)) return null;
  return readdirSync(dir).slice(0, limit).map((entry) => {
    const full = path.join(dir, entry);
    try {
      const info = statSync(full);
      return { name: entry, dir: info.isDirectory() };
    } catch {
      return { name: entry, dir: null };
    }
  });
};

const piBin = run('which', ['pi']).out;
const piPackage = piBin === '' ? null : execFileSync('readlink', ['-f', piBin], { encoding: 'utf8' }).trim();
const piInstallDir = piPackage === null ? null : path.dirname(path.dirname(path.dirname(piPackage)));
const piVersion = piInstallDir === null ? null : JSON.parse(readFileSync(path.join(piInstallDir, 'package.json'), 'utf8')).version;

const manifest = {
  generatedAt: new Date().toISOString(),
  plan: {
    path: planPath,
    sha256: existsSync(planPath) ? sha256(planPath) : null,
  },
  dotfiles: {
    path: dotfiles,
    head: run('git', ['rev-parse', 'HEAD'], dotfiles).out,
    branch: run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], dotfiles).out,
    statusPorcelain: run('git', ['status', '--porcelain=v1'], dotfiles).out.split('\n').filter(Boolean),
    diffs: {
      settings: run('git', ['diff', '--', 'pi/.pi/agent/settings.json'], dotfiles).out,
      ompConfig: run('git', ['diff', '--', 'omp/.omp/agent/config.yml'], dotfiles).out,
    },
  },
  toolchain: {
    pi: { version: piVersion, bin: piBin, package: piPackage },
    node: run('node', ['--version']).out,
    bun: run('bun', ['--version']).out,
    git: run('git', ['--version']).out,
    tmux: run('tmux', ['-V']).out,
    os: run('uname', ['-a']).out,
  },
  piAgent: {
    dir: agentDir,
    resolvedFrom: `${homedir()}/.pi`,
    settingsPath,
    settingsSha256: existsSync(settingsPath) ? sha256(settingsPath) : null,
    approvalGate: settings.approvalGate ?? null,
    subagents: settings.subagents ?? null,
    defaultProvider: settings.defaultProvider ?? null,
    defaultModel: settings.defaultModel ?? null,
    packages,
    dirs: {
      extensions: listDir(path.join(agentDir, 'extensions')),
      skills: listDir(path.join(agentDir, 'skills')),
      agents: listDir(path.join(agentDir, 'agents')),
      themes: listDir(path.join(agentDir, 'themes')),
      models: listDir(path.join(agentDir, 'models')),
    },
  },
  repos: run('sh', ['-c', (() => {
    const parent = path.dirname(repoRoot);
    return `for d in pi-subagents pi-ui pi-tool-ui pi-approval-gate pi-session-todo pi-annotate pi-prompt pi-lsp pi-dap; do printf "%s " "$d"; git -C "${parent}/$d" rev-parse --short HEAD 2>/dev/null || echo missing; done`;
  })()])
    .out.split('\n').filter(Boolean),
};

mkdirSync(path.dirname(outFile), { recursive: true });
writeFileSync(outFile, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`wrote ${outFile}`);
console.log(JSON.stringify({ plan: manifest.plan.sha256, dotfiles: manifest.dotfiles.head, packages: packages.length }));
