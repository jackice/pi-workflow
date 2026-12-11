import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parsePlaybookYaml } from './yaml.ts';
import { validatePlaybook, type PlaybookDefinition, type Risk } from './schema.ts';
import type { ManagedDefinition } from '../registry/v2.ts';

const RISK_SUFFIX = /^(.*)-(simple|standard|complex)$/u;

/** 从目录读取 <family>-<risk>.yaml；同 ID 的完整 variant 集整体替换，不拼接字段。 */
export function loadWorkflowDirectory(directory: string): ManagedDefinition[] {
  let files: string[];
  try { files = readdirSync(directory).filter((file) => file.endsWith('.yaml')).sort(); } catch { return []; }
  const families = new Map<string, Partial<Record<Risk, PlaybookDefinition>>>();
  for (const file of files) {
    let playbook: PlaybookDefinition;
    try { playbook = validatePlaybook(parsePlaybookYaml(readFileSync(path.join(directory, file), 'utf8'))); } catch { continue; }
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
