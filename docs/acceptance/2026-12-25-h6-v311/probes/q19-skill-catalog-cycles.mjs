import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..', '..', '..');
const subagents = path.resolve(repo, '..', 'pi-subagents');
const outFile = path.join(here, 'q19-skill-catalog-cycles.json');
const { loadAgentDefinitions } = await import(path.join(subagents, 'src', 'definitions', 'agents.ts'));
const { makeTestHost } = await import(path.join(repo, 'tests', 'e2e', 'host-helpers.ts'));

const root = mkdtempSync(path.join(tmpdir(), 'q19-'));
const agentDir = path.join(root, 'agent');
const project = path.join(root, 'project');
mkdirSync(path.join(agentDir, 'agents'), { recursive: true });
mkdirSync(path.join(agentDir, 'skills'), { recursive: true });
mkdirSync(project, { recursive: true });
writeFileSync(path.join(agentDir, 'agents', 'worker.md'), '---\nname: worker\ndescription: Worker\ntools: read\ninheritSkills: true\n---\nWorker.\n');
const count = 300;
const bodyMarker = 'Q19_SKILL_BODY_MUST_NOT_BE_INJECTED';
let totalBodyBytes = 0;
for (let index = 0; index < count; index += 1) {
  const directory = path.join(agentDir, 'skills', `catalog-skill-${String(index).padStart(3, '0')}`);
  mkdirSync(directory, { recursive: true });
  const description = `catalog description ${index} ${'d'.repeat(60)}`;
  const body = `${bodyMarker} ${'b'.repeat(2048)}`;
  totalBodyBytes += Buffer.byteLength(body, 'utf8');
  writeFileSync(path.join(directory, 'SKILL.md'), `---\nname: catalog-skill-${String(index).padStart(3, '0')}\ndescription: ${description}\n---\n${body}\n`);
}
const loadStart = performance.now();
const agent = loadAgentDefinitions({ agentDir, cwd: project, projectTrusted: true }).find((entry) => entry.id === 'worker');
const loadMs = performance.now() - loadStart;
const inherited = agent?.inheritedSkills ?? '';
const catalogEntries = inherited.split('\n').filter((line) => line.startsWith('- catalog-skill-')).length;
const catalog = {
  skillCount: count,
  totalBodyBytes,
  inheritedBytes: Buffer.byteLength(inherited, 'utf8'),
  inheritedEntries: catalogEntries,
  bodyInjected: inherited.includes(bodyMarker),
  allDescriptionsPresent: catalogEntries === count,
  loadMs: Math.round(loadMs * 100) / 100,
};

const host = makeTestHost({ noUI: true });
let beforeDefined = 0;
const cycleStart = performance.now();
host.start(false, project);
for (let index = 0; index < 100; index += 1) {
  host.input('rpc', `normal chat request ${index}`);
  const before = await host.before({ messageType: 'user', systemPrompt: 'BASE' });
  if (before !== undefined) beforeDefined += 1;
}
const cycleMs = performance.now() - cycleStart;
const runRoot = path.join(host.agentDir, 'workflows', 'v3', 'runs');
const runDirs = (() => { try { return readdirSync(runRoot); } catch { return []; } })();
const idle = {
  cycles: 100,
  beforePayloads: beforeDefined,
  extraRuns: runDirs.length,
  elapsedMs: Math.round(cycleMs * 100) / 100,
  extraHandles: Math.max(0, (process._getActiveHandles?.().length ?? 0) - 0),
};
const result = {
  generatedAt: new Date().toISOString(),
  candidate: {
    node: process.version,
    subagentsCommit: (await import('node:child_process')).execFileSync('git', ['-C', subagents, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    workflowCommit: (await import('node:child_process')).execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  },
  catalog,
  idle,
  passed: catalog.bodyInjected === false && catalog.inheritedBytes < catalog.totalBodyBytes && idle.beforePayloads === 0 && idle.extraRuns === 0,
};
writeFileSync(outFile, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
rmSync(root, { recursive: true, force: true });
rmSync(host.agentDir, { recursive: true, force: true });
if (!result.passed) process.exitCode = 1;
