import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { digestWorkflowDefinition, validateWorkflowDefinition, type WorkflowDefinition } from './schema.ts';
import { parseWorkflowYaml } from './yaml.ts';

export const MAX_WORKFLOW_FILE_BYTES = 64 * 1024;
export const MAX_WORKFLOW_DEFINITIONS = 128;

export interface LoadedDefinition {
  readonly id: string;
  readonly definition: WorkflowDefinition;
  readonly sourcePath: string;
  readonly sourceDigest: string;
  readonly definitionDigest: string;
  readonly fileName: string;
}

export interface LoadDiagnostic {
  readonly file: string;
  readonly code: string;
  readonly message: string;
  readonly id?: string;
}

export interface DirectoryLoadResult {
  readonly directory: string;
  readonly definitions: readonly LoadedDefinition[];
  readonly diagnostics: readonly LoadDiagnostic[];
}

function sha256(value: string): string { return createHash('sha256').update(value).digest('hex'); }

export function loadWorkflowFile(filePath: string): { definition?: LoadedDefinition; diagnostic?: LoadDiagnostic } {
  let info;
  try { info = lstatSync(filePath); } catch (error) { return { diagnostic: { file: filePath, code: 'READ_FAILED', message: String(error) } }; }
  if (!info.isFile() || info.isSymbolicLink()) return { diagnostic: { file: filePath, code: 'NOT_REGULAR_FILE', message: 'workflow source must be a regular file' } };
  if (info.size > MAX_WORKFLOW_FILE_BYTES) return { diagnostic: { file: filePath, code: 'FILE_TOO_LARGE', message: `workflow file exceeds ${MAX_WORKFLOW_FILE_BYTES} bytes` } };
  let source: string;
  try {
    const buffer = readFileSync(filePath);
    source = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch (error) {
    const message = String(error);
    return { diagnostic: { file: filePath, code: message.includes('encoding') || message.includes('UTF-8') ? 'INVALID_ENCODING' : 'READ_FAILED', message } };
  }
  let raw: unknown;
  try { raw = parseWorkflowYaml(source); } catch (error) {
    const id = typeof raw === 'object' && raw !== null && typeof (raw as Record<string, unknown>).id === 'string' ? (raw as Record<string, unknown>).id as string : undefined;
    return { diagnostic: { file: filePath, code: 'INVALID_YAML', message: error instanceof Error ? error.message : String(error), ...(id === undefined ? {} : { id }) } };
  }
  let definition: WorkflowDefinition;
  try { definition = validateWorkflowDefinition(raw); } catch (error) {
    const candidateId = raw !== null && typeof raw === 'object' && typeof (raw as Record<string, unknown>).id === 'string' ? (raw as Record<string, unknown>).id as string : undefined;
    return { diagnostic: { file: filePath, code: 'INVALID_SCHEMA', message: error instanceof Error ? error.message : String(error), ...(candidateId === undefined ? {} : { id: candidateId }) } };
  }
  return { definition: Object.freeze({ id: definition.id, definition, sourcePath: filePath, sourceDigest: sha256(source), definitionDigest: digestWorkflowDefinition(definition), fileName: path.basename(filePath) }) };
}

export function loadWorkflowDirectory(directory: string): DirectoryLoadResult {
  let names: string[];
  if (!existsSync(directory)) return { directory, definitions: [], diagnostics: [] };
  try { names = readdirSync(directory).filter((name) => name.endsWith('.yaml') || name.endsWith('.yml')).sort(); } catch (error) {
    return { directory, definitions: [], diagnostics: [{ file: directory, code: 'DIRECTORY_READ_FAILED', message: String(error) }] };
  }
  const diagnostics: LoadDiagnostic[] = [];
  const loaded = new Map<string, LoadedDefinition>();
  const duplicateIds = new Set<string>();
  let fileCount = 0;
  for (const name of names) {
    if (fileCount >= MAX_WORKFLOW_DEFINITIONS) { diagnostics.push({ file: path.join(directory, name), code: 'TOO_MANY_DEFINITIONS', message: `more than ${MAX_WORKFLOW_DEFINITIONS} workflow files` }); break; }
    fileCount += 1;
    const result = loadWorkflowFile(path.join(directory, name));
    if (result.diagnostic !== undefined) { diagnostics.push(result.diagnostic); continue; }
    const definition = result.definition!;
    if (loaded.has(definition.id) || duplicateIds.has(definition.id)) {
      duplicateIds.add(definition.id);
      loaded.delete(definition.id);
      diagnostics.push({ file: definition.sourcePath, code: 'DUPLICATE_ID', message: `duplicate workflow id: ${definition.id}`, id: definition.id });
      continue;
    }
    loaded.set(definition.id, definition);
  }
  for (const id of duplicateIds) for (let i = diagnostics.length - 1; i >= 0; i -= 1) if (diagnostics[i]!.code === 'DUPLICATE_ID' && diagnostics[i]!.id === id && diagnostics[i]!.file !== path.join(directory, id)) { /* keep all duplicate diagnostics */ }
  return { directory, definitions: [...loaded.values()], diagnostics };
}
