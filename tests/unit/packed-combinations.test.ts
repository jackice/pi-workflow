import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const agentDir = process.env.PI_CODING_AGENT_DIR ?? path.join(homedir(), '.pi', 'agent');
const piEntry = process.env.PI_PACKAGE_ENTRY ?? path.join(homedir(), '.bun', 'install', 'global', 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'index.js');
const bundle = path.resolve('bundle/index.js');
const skip = !existsSync(path.join(agentDir, 'settings.json')) || !existsSync(piEntry) || !existsSync(bundle);

interface Installed {
  source: string;
  entries: string[];
}

function installed(): Installed[] {
  const settings = JSON.parse(readFileSync(path.join(agentDir, 'settings.json'), 'utf8')) as { packages?: string[] };
  const result: Installed[] = [];
  for (const source of settings.packages ?? []) {
    if (!source.startsWith('npm:')) continue;
    const dir = path.join(agentDir, 'npm', 'node_modules', source.slice(4));
    if (!existsSync(path.join(dir, 'package.json'))) continue;
    const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as { pi?: { extensions?: string[] } };
    result.push({ source, entries: (pkg.pi?.extensions ?? []).map((entry) => path.join(dir, entry)) });
  }
  return result;
}

async function load(entries: string[], isolatedAgentDir: string) {
  const { discoverAndLoadExtensions } = await import(pathToFileURL(piEntry).href) as {
    discoverAndLoadExtensions(paths: string[], cwd: string, agentDir: string): Promise<{
      extensions: Array<{ tools?: Map<string, unknown>; commands?: Map<string, { description?: string }> }>;
      errors: unknown[];
      warnings: unknown[];
    }>;
  };
  return discoverAndLoadExtensions(entries, process.cwd(), isolatedAgentDir);
}

function surfaces(result: Awaited<ReturnType<typeof load>>) {
  return {
    tools: result.extensions.flatMap((extension) => [...(extension.tools ?? new Map()).keys()]),
    commands: result.extensions.flatMap((extension) => [...(extension.commands ?? new Map()).keys()]),
  };
}

test('[H5-04] packed workflow loads alone and with real extension combinations', { skip }, async () => {
  const packages = installed();
  assert.ok(packages.length > 0);
  const all = packages.flatMap((pkg) => pkg.entries);
  const core = packages.filter((pkg) => ['@jackice/pi-subagents', '@jackice/pi-approval-gate', '@jackice/pi-tool-ui'].includes(pkg.source.slice(4))).flatMap((pkg) => pkg.entries);
  const isolated = mkdtempSync(path.join(tmpdir(), 'packed-agent-'));
  try {
    const combinations: Array<{ name: string; entries: string[] }> = [
      { name: 'packed-only', entries: [bundle] },
      { name: 'packed+core', entries: [bundle, ...core] },
      { name: 'packed+full', entries: [bundle, ...all] },
      { name: 'packed+core-reversed', entries: [...core].reverse().concat(bundle) },
    ];
    for (const combination of combinations) {
      assert.equal(existsSync(bundle), true);
      const result = await load(combination.entries, isolated);
      assert.deepEqual(result.errors, [], `${combination.name}: errors`);
      assert.deepEqual(result.warnings, [], `${combination.name}: warnings`);
      const names = surfaces(result);
      assert.ok(names.tools.includes('workflow'), `${combination.name}: workflow tool missing`);
      assert.ok(names.commands.includes('workflow'), `${combination.name}: workflow command missing`);
      assert.equal(new Set(names.tools).size, names.tools.length, `${combination.name}: duplicate tools`);
      assert.equal(new Set(names.commands).size, names.commands.length, `${combination.name}: duplicate commands`);
    }
    const optionalNames = [
      '@jackice/pi-annotate', '@jackice/pi-session-todo', '@jackice/pi-lsp', '@jackice/pi-dap',
      '@jackice/pi-ask', '@jackice/pi-sources', '@jackice/pi-handoff', '@jackice/pi-prompt',
      '@jackice/pi-memory-rust', '@jackice/pi-message-metrics', '@jackice/pi-tool-ui',
    ];
    for (const omitted of optionalNames) {
      if (!packages.some((pkg) => pkg.source.slice(4) === omitted)) continue;
      const entries = [bundle, ...packages.filter((pkg) => pkg.source.slice(4) !== omitted).flatMap((pkg) => pkg.entries)];
      const result = await load(entries, isolated);
      assert.deepEqual(result.errors, [], `without ${omitted}: errors`);
      assert.deepEqual(result.warnings, [], `without ${omitted}: warnings`);
      const names = surfaces(result);
      assert.ok(names.tools.includes('workflow'), `without ${omitted}: workflow tool missing`);
      assert.ok(names.commands.includes('workflow'), `without ${omitted}: workflow command missing`);
      assert.equal(new Set(names.tools).size, names.tools.length, `without ${omitted}: duplicate tools`);
      assert.equal(new Set(names.commands).size, names.commands.length, `without ${omitted}: duplicate commands`);
    }
    const packedOnly = surfaces(await load([bundle], isolated));
    assert.deepEqual(packedOnly.tools, ['workflow'], 'workflow core has no optional tool dependency');
    assert.equal(packedOnly.commands.includes('h2-e2e'), false);
  } finally {
    rmSync(isolated, { recursive: true, force: true });
  }
});
