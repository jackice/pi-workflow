import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const agentDir = process.env.PI_CODING_AGENT_DIR ?? path.join(homedir(), '.pi', 'agent');
const piEntry = process.env.PI_PACKAGE_ENTRY ?? path.join(homedir(), '.bun', 'install', 'global', 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'index.js');
const skip = !existsSync(path.join(agentDir, 'settings.json')) || !existsSync(piEntry);

interface Installed {
  source: string;
  version: string;
  entries: string[];
}

function installed(): Installed[] {
  const settings = JSON.parse(readFileSync(path.join(agentDir, 'settings.json'), 'utf8')) as { packages?: string[] };
  const result: Installed[] = [];
  for (const source of settings.packages ?? []) {
    if (!source.startsWith('npm:')) continue;
    const name = source.slice(4);
    const dir = path.join(agentDir, 'npm', 'node_modules', name);
    if (!existsSync(path.join(dir, 'package.json'))) continue;
    const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as { version?: string; pi?: { extensions?: string[] } };
    result.push({ source, version: pkg.version ?? 'unknown', entries: (pkg.pi?.extensions ?? []).map((entry) => path.join(dir, entry)) });
  }
  return result;
}

async function load(entries: string[]) {
  const { discoverAndLoadExtensions } = await import(pathToFileURL(piEntry).href) as {
    discoverAndLoadExtensions(paths: string[], cwd: string, agentDir: string): Promise<{
      extensions: Array<{ tools?: Map<string, unknown>; commands?: Map<string, unknown> }>;
      errors: unknown[];
      warnings: unknown[];
    }>;
  };
  return discoverAndLoadExtensions(entries, process.cwd(), agentDir);
}

test('[H5-02] actual installed extension combinations load cleanly in both orders', { skip }, async () => {
  const packages = installed();
  assert.ok(packages.length > 0);
  for (const pkg of packages) for (const entry of pkg.entries) assert.equal(existsSync(entry), true, entry);
  const all = packages.flatMap((pkg) => pkg.entries);
  assert.equal(new Set(all).size, all.length, 'source inventory has no duplicate entry paths');
  const coreNames = new Set(['@jackice/pi-subagents', '@jackice/pi-approval-gate', '@jackice/pi-tool-ui']);
  const optional = new Set(['@jackice/pi-annotate', '@jackice/pi-session-todo', '@jackice/pi-lsp', '@jackice/pi-dap']);
  const combinations: Array<{ name: string; entries: string[] }> = [
    { name: 'full', entries: all },
    { name: 'core', entries: packages.filter((pkg) => coreNames.has(pkg.source.slice(4))).flatMap((pkg) => pkg.entries) },
    { name: 'without-optional', entries: packages.filter((pkg) => !optional.has(pkg.source.slice(4))).flatMap((pkg) => pkg.entries) },
  ];
  for (const combination of combinations) {
    assert.ok(combination.entries.length > 0, `${combination.name} has entries`);
    const forward = await load(combination.entries);
    const reverse = await load([...combination.entries].reverse());
    for (const result of [forward, reverse]) {
      assert.deepEqual(result.errors, [], `${combination.name}: loader errors`);
      assert.deepEqual(result.warnings, [], `${combination.name}: loader warnings`);
      assert.ok(result.extensions.length > 0);
    }
    const names = (result: Awaited<ReturnType<typeof load>>) => ({
      tools: result.extensions.flatMap((extension) => [...(extension.tools ?? new Map()).keys()]).sort(),
      commands: result.extensions.flatMap((extension) => [...(extension.commands ?? new Map()).keys()]).sort(),
    });
    const a = names(forward);
    const b = names(reverse);
    assert.deepEqual(b, a, `${combination.name}: load order changed registered tools/commands`);
    assert.equal(new Set(a.tools).size, a.tools.length, `${combination.name}: duplicate tool names`);
    assert.equal(new Set(a.commands).size, a.commands.length, `${combination.name}: duplicate command names`);
    if (combination.name === 'full') {
      assert.ok(a.tools.length >= 20, `full combination registers enough real tools (got ${a.tools.length})`);
      assert.ok(a.commands.length >= 20, `full combination registers enough real commands (got ${a.commands.length})`);
    }
  }
});
