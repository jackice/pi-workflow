import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parsePlaybookYaml } from './yaml.ts';
import { validatePlaybook, type PlaybookDefinition, type Risk } from './schema.ts';
import type { DirectDefinition, ManagedDefinition, RegistryDefinition } from '../registry/v2.ts';

const RISK_SUFFIX = /^(.*)-(simple|standard|complex)$/u;
const MAX_YAML_BYTES = 64 * 1024;

function readWorkflowFile(directory: string, file: string): string | undefined {
  const target = path.join(directory, file);
  try {
    const stat = lstatSync(target);
    if (!stat.isFile() || stat.size > MAX_YAML_BYTES) return undefined;
    return readFileSync(target, 'utf8');
  } catch { return undefined; }
}

/** 从目录读取 <family>-<risk>.yaml；同 ID 的完整 variant 集整体替换，不拼接字段。 */
export function loadDirectDirectory(directory: string): DirectDefinition[] {
  let files: string[];
  try { files = readdirSync(directory).filter((file) => file.endsWith('.yaml')).sort(); } catch { return []; }
  const directs: DirectDefinition[] = [];
  for (const file of files) {
    try {
      const source = readWorkflowFile(directory, file);
      if (source === undefined) continue;
      const parsed = parsePlaybookYaml(source) as unknown as { version?: number; kind?: string; id?: string; name?: string; instructions?: string; readOnly?: boolean };
      if (parsed.kind !== 'direct' || typeof parsed.id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/u.test(parsed.id)) continue;
      if (typeof parsed.instructions !== 'string' || parsed.instructions.trim().length === 0 || parsed.readOnly !== true) continue;
      directs.push({ version: 1, kind: 'direct', id: parsed.id, name: typeof parsed.name === 'string' ? parsed.name : parsed.id, instructions: parsed.instructions, readOnly: true });
    } catch { continue; }
  }
  return directs;
}

export function loadWorkflowDirectory(directory: string): ManagedDefinition[] {
  let files: string[];
  try { files = readdirSync(directory).filter((file) => file.endsWith('.yaml')).sort(); } catch { return []; }
  const families = new Map<string, Partial<Record<Risk, PlaybookDefinition>>>();
  for (const file of files) {
    let playbook: PlaybookDefinition;
    try {
      const source = readWorkflowFile(directory, file);
      if (source === undefined) continue;
      playbook = validatePlaybook(parsePlaybookYaml(source));
    } catch { continue; }
    const match = RISK_SUFFIX.exec(playbook.id);
    if (match === null) continue;
    const family = match[1] as string;
    const risk = match[2] as Risk;
    if (playbook.risk !== risk) throw new Error(`WORKFLOW_VARIANT_RISK_MISMATCH: ${playbook.id}`);
    const variants = families.get(family) ?? {};
    if (variants[risk] !== undefined) throw new Error(`DUPLICATE_WORKFLOW_VARIANT: ${family}-${risk}`);
    variants[risk] = playbook;
    families.set(family, variants);
  }
  return [...families.entries()].map(([id, variants]) => {
    const playbook = variants.standard ?? variants.simple ?? variants.complex;
    if (playbook === undefined) throw new Error(`WORKFLOW_VARIANT_MISSING: ${id}`);
    return { version: 1, kind: 'managed' as const, id, name: id, playbook, variants };
  });
}

/** 低优先级先加载，高优先级完整覆盖同 ID。 */
export function loadManagedWorkflowOverrides(directories: readonly string[]): ManagedDefinition[] {
  const merged = new Map<string, ManagedDefinition>();
  for (const directory of directories) for (const definition of loadWorkflowDirectory(directory)) merged.set(definition.id, definition);
  return [...merged.values()];
}

export function loadWorkflowDirectories(directories: readonly string[]): RegistryDefinition[] {
  const managed = new Map<string, ManagedDefinition>();
  const directs = new Map<string, DirectDefinition>();
  for (const directory of directories) {
    for (const definition of loadWorkflowDirectory(directory)) managed.set(definition.id, definition);
    for (const definition of loadDirectDirectory(directory)) directs.set(definition.id, definition);
  }
  return [...managed.values(), ...directs.values()];
}
