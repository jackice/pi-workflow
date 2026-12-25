import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadAgentDefinitions, resolveSkillManifest } from '/Users/jackice/dev/src/github.com/jackice/pi-subagents/src/definitions/agents.ts';

const piRoot = '/Users/jackice/.bun/install/global/node_modules/@earendil-works/pi-coding-agent/dist/index.js';
const pi = await import(pathToFileURL(piRoot).href);
const last30days = '/Users/jackice/.pi/agent/skills/last30days';
const root = mkdtempSync(path.join(tmpdir(), 'v311-h0-01-'));
const agentDir = path.join(root, 'agent');
const project = path.join(root, 'project');
const agentsDir = path.join(agentDir, 'agents');

function write(file, content) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}
function git(cwd, ...args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
}
function clearAgents() {
  if (!existsSync(agentsDir)) return;
  for (const file of readdirSync(agentsDir)) rmSync(path.join(agentsDir, file), { force: true });
}
function loadOne(name, body) {
  clearAgents();
  write(path.join(agentsDir, `${name}.md`), body);
  return loadAgentDefinitions({ agentDir, cwd: project, projectTrusted: true, includeBuiltins: true });
}

const result = {
  probe: 'H0-01',
  generatedAt: new Date().toISOString(),
  environment: { piRoot, last30days, python: execFileSync('python3', ['--version'], { encoding: 'utf8' }).trim() },
  nativeCatalog: {},
  childAgent: {},
  execution: {},
};

try {
  write(path.join(project, 'README.md'), 'fixture\n');
  mkdirSync(path.join(project, '.pi'), { recursive: true });
  git(project, 'init', '-q');
  git(project, 'config', 'user.email', 'h0@example.test');
  git(project, 'config', 'user.name', 'H0');
  git(project, 'add', '.');
  git(project, 'commit', '-q', '-m', 'base');

  cpSync(last30days, path.join(agentDir, 'skills', 'last30days'), { recursive: true });
  write(path.join(agentDir, 'skills', 'fixture-skill', 'SKILL.md'), `---\nname: fixture-skill\ndescription: "H0 fixture skill with resource"\n---\n\n# Fixture skill\n\nRead [guide](references/guide.md) before use.\n`);
  write(path.join(agentDir, 'skills', 'fixture-skill', 'references', 'guide.md'), 'FIXTURE_RESOURCE_GUIDE\n');
  write(path.join(agentDir, 'skills', 'optional-skill', 'SKILL.md'), `---\nname: optional-skill\ndescription: "H0 optional skill"\n---\n\nOptional body.\n`);
  write(path.join(project, '.pi', 'skills', 'project-skill', 'SKILL.md'), `---\nname: project-skill\ndescription: "H0 project skill"\n---\n\nProject body.\n`);

  const loaded = pi.loadSkills({ cwd: project, agentDir, skillPaths: [], includeDefaults: true });
  result.nativeCatalog = {
    skills: loaded.skills.map((skill) => ({ name: skill.name, description: skill.description, filePath: skill.filePath, baseDir: skill.baseDir, source: skill.sourceInfo, disableModelInvocation: skill.disableModelInvocation })),
    diagnostics: loaded.diagnostics,
    promptHasFixture: pi.formatSkillsForPrompt(loaded.skills, 'read').includes('fixture-skill'),
    promptHasLast30Days: pi.formatSkillsForPrompt(loaded.skills, 'read').includes('last30days'),
    fixtureResourceReadable: (() => { try { return readFileSync(path.join(agentDir, 'skills', 'fixture-skill', 'references', 'guide.md'), 'utf8').includes('FIXTURE_RESOURCE_GUIDE'); } catch { return false; } })(),
    last30daysSkillBytes: Buffer.byteLength(readFileSync(path.join(last30days, 'SKILL.md'))),
  };

  const child = {};
  try {
    const definitions = loadOne('fixture-agent', `---\nname: fixture-agent\ndescription: H0 fixture agent\ntools: read, grep\nskills: fixture-skill\noptionalSkills: optional-skill\n---\nFixture agent.\n`);
    const fixture = definitions.find((entry) => entry.id === 'fixture-agent');
    child.fixtureAgent = fixture === undefined ? null : {
      id: fixture.id,
      inheritSkills: fixture.context.inheritSkills,
      requiredSkillManifest: resolveSkillManifest({ agentDir, cwd: project, projectTrusted: true, agent: fixture }),
      hasSkillInstructions: fixture.skillInstructions !== undefined,
      hasOptionalSkillInstructions: fixture.optionalSkillInstructions !== undefined,
      skillInstructionsHasFixture: fixture.skillInstructions?.includes('FIXTURE_RESOURCE_GUIDE') ?? false,
    };
    const disabledDefinitions = loadOne('disabled-agent', `---\nname: disabled-agent\ndescription: H0 disabled inheritance\ntools: read\nskills: fixture-skill\ninheritSkills: false\n---\nDisabled agent.\n`);
    const disabled = disabledDefinitions.find((entry) => entry.id === 'disabled-agent');
    child.disabledAgent = disabled === undefined ? null : { id: disabled.id, inheritSkills: disabled.context.inheritSkills, hasSkillInstructions: disabled.skillInstructions !== undefined };
    if (fixture !== undefined) {
      const manifest = resolveSkillManifest({ agentDir, cwd: project, projectTrusted: true, agent: fixture });
      write(path.join(agentDir, 'skills', 'fixture-skill', 'SKILL.md'), `---\nname: fixture-skill\ndescription: "H0 fixture skill changed"\n---\n\n# Changed\n`);
      const changedManifest = resolveSkillManifest({ agentDir, cwd: project, projectTrusted: true, agent: fixture });
      child.digestDrift = { before: manifest.map((entry) => entry.digest), after: changedManifest.map((entry) => entry.digest), changed: JSON.stringify(manifest.map((entry) => entry.digest)) !== JSON.stringify(changedManifest.map((entry) => entry.digest)) };
    }
    for (const [id, body] of [
      ['missing-required', `---\nname: missing-required\ndescription: H0 missing required\ntools: read\nskills: missing-skill\n---\nMissing required.\n`],
      ['missing-optional', `---\nname: missing-optional\ndescription: H0 missing optional\ntools: read\noptionalSkills: missing-optional-skill\n---\nMissing optional.\n`],
      ['last30days-agent', `---\nname: last30days-agent\ndescription: H0 last30days required\ntools: read\nskills: last30days\n---\nLast30days agent.\n`],
    ]) {
      try {
        const definitions = loadOne(id, body);
        const found = definitions.find((entry) => entry.id === id);
        child[`${id}Result`] = found === undefined ? { loaded: false } : { loaded: true, skills: found.skills, skillInstructionsBytes: Buffer.byteLength(found.skillInstructions ?? '', 'utf8'), skillInstructions: found.skillInstructions?.slice(0, 160) };
      } catch (error) {
        child[`${id}Result`] = { loaded: false, error: error instanceof Error ? error.message : String(error), code: error instanceof Error ? error.code : undefined, file: error instanceof Error ? error.file : undefined };
      }
    }
  } catch (error) {
    child.loadError = error instanceof Error ? { message: error.message, code: error.code, file: error.file } : String(error);
  }
  result.childAgent = child;

  try {
    const output = execFileSync('python3', [path.join(last30days, 'scripts', 'last30days.py'), '--resolve-save-dir'], { cwd: project, encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] });
    result.execution.last30daysResolveSaveDir = { ok: true, stdout: output.trim().slice(0, 500) };
  } catch (error) {
    result.execution.last30daysResolveSaveDir = { ok: false, exitCode: error.status ?? null, stderr: String(error.stderr ?? '').slice(0, 500), message: error.message };
  }
  try {
    const output = execFileSync('node', ['-e', 'console.log("FIXTURE_SKILL_EXEC_OK")'], { cwd: path.join(agentDir, 'skills', 'fixture-skill'), encoding: 'utf8', timeout: 5000 });
    result.execution.fixtureSkillScript = { ok: true, stdout: output.trim() };
  } catch (error) {
    result.execution.fixtureSkillScript = { ok: false, message: error.message };
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}

const outPath = process.argv[2];
if (outPath !== undefined) writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
