import { createHash } from 'node:crypto';
import { canonicalJson } from './digest.ts';
import { loadWorkflowDirectory, type LoadDiagnostic, type LoadedDefinition } from './loader.ts';
import type { ManagedDefinition } from './schema.ts';

export type WorkflowSource = 'bundled' | 'global' | 'project';
export type SelectionPolicy = { readonly kind: 'native' } | { readonly kind: 'auto' } | { readonly kind: 'pinned'; readonly workflowId: string } | { readonly kind: 'explicit'; readonly workflowId: string };
export interface SelectedWorkflow {
  readonly kind: 'managed';
  readonly definition: ManagedDefinition;
  readonly source: 'auto' | 'pinned' | 'explicit';
  readonly loaded: LoadedDefinition;
}

export interface RegistrySnapshot {
  readonly revision: number;
  readonly digest: string;
  readonly rootIdentity: { readonly bundled: string; readonly global: string; readonly project?: string; readonly projectTrusted: boolean };
  readonly definitions: ReadonlyMap<string, LoadedDefinition>;
  readonly diagnostics: readonly LoadDiagnostic[];
  readonly blockedIds: ReadonlySet<string>;
  get(id: string): LoadedDefinition | undefined;
  catalog(): readonly { id: string; name: string; description: string; execution: 'managed'; access: 'read-only' | 'write'; icon: string }[];
  select(input: { selection?: SelectionPolicy; proposal?: { workflowId: string; goal?: string }; requestId?: string }): SelectedWorkflow | undefined;
}

export interface RegistryLayer { readonly source: WorkflowSource; readonly directory: string; readonly readOnly?: boolean }

export class RegistryError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.name = 'RegistryError'; this.code = code; }
}

export function buildRegistrySnapshot(input: { layers: readonly RegistryLayer[]; projectTrusted?: boolean; revision?: number }): RegistrySnapshot {
  const layers: readonly RegistryLayer[] = [
    ...input.layers.filter((layer) => layer.source === 'bundled'),
    ...input.layers.filter((layer) => layer.source === 'global'),
    ...(input.projectTrusted === true ? input.layers.filter((layer) => layer.source === 'project') : []),
  ];
  const effective = new Map<string, LoadedDefinition>();
  const blocked = new Set<string>();
  const diagnostics: LoadDiagnostic[] = [];
  for (const layer of layers) {
    const result = loadWorkflowDirectory(layer.directory);
    diagnostics.push(...result.diagnostics.map((entry) => ({ ...entry, file: `${layer.source}:${entry.file}` })));
    const unknownBad = result.diagnostics.some((diag) => diag.id === undefined);
    const layerBadIds = new Set<string>();
    const local = new Map<string, LoadedDefinition>();
    for (const def of result.definitions) local.set(def.id, def);
    if (unknownBad) {
      for (const id of [...effective.keys()]) { effective.delete(id); blocked.add(id); }
      for (const id of local.keys()) blocked.add(id);
      continue;
    }
    for (const diag of result.diagnostics) {
      if (diag.id !== undefined) {
        layerBadIds.add(diag.id);
        effective.delete(diag.id);
        blocked.add(diag.id);
        local.delete(diag.id);
      }
    }
    for (const [id, def] of local) {
      if (layerBadIds.has(id)) continue;
      effective.set(id, def);
      blocked.delete(id);
    }
  }
  if (input.projectTrusted !== true) {
    for (const diag of diagnostics) if (diag.file.startsWith('project:')) { /* project diagnostics not loaded */ }
  }
  const definitions = new Map([...effective.entries()].sort(([a], [b]) => a.localeCompare(b)));
  const revision = input.revision ?? 1;
  const rootIdentity = {
    bundled: input.layers.find((layer) => layer.source === 'bundled')?.directory ?? '',
    global: input.layers.find((layer) => layer.source === 'global')?.directory ?? '',
    ...(input.layers.find((layer) => layer.source === 'project') === undefined ? {} : { project: input.layers.find((layer) => layer.source === 'project')!.directory }),
    projectTrusted: input.projectTrusted === true,
  };
  const digest = createHash('sha256').update(canonicalJson({
    revision,
    rootIdentity,
    definitions: [...definitions.values()].map((entry) => ({ id: entry.id, source: entry.sourcePath, sourceDigest: entry.sourceDigest, definitionDigest: entry.definitionDigest, definition: entry.definition })),
    diagnostics,
    blocked: [...blocked].sort(),
  })).digest('hex');
  const readonlyDefinitions = Object.freeze({
    size: definitions.size,
    get: (key: string) => definitions.get(key),
    has: (key: string) => definitions.has(key),
    entries: () => definitions.entries(),
    keys: () => definitions.keys(),
    values: () => definitions.values(),
    forEach: (callback: (value: LoadedDefinition, key: string, map: ReadonlyMap<string, LoadedDefinition>) => void, thisArg?: unknown) => {
      definitions.forEach((value, key) => callback.call(thisArg, value, key, readonlyDefinitions));
    },
    [Symbol.iterator]: () => definitions.entries(),
  }) as ReadonlyMap<string, LoadedDefinition>;
  const readonlyBlocked = Object.freeze({
    size: blocked.size,
    has: (value: string) => blocked.has(value),
    entries: () => blocked.entries(),
    keys: () => blocked.keys(),
    values: () => blocked.values(),
    forEach: (callback: (value: string, value2: string, set: ReadonlySet<string>) => void, thisArg?: unknown) => {
      blocked.forEach((value) => callback.call(thisArg, value, value, readonlyBlocked));
    },
    [Symbol.iterator]: () => blocked.values(),
  }) as ReadonlySet<string>;
  const snapshot: RegistrySnapshot = Object.freeze<RegistrySnapshot>({
    revision,
    digest,
    rootIdentity: Object.freeze({ ...rootIdentity }),
    definitions: readonlyDefinitions,
    diagnostics: Object.freeze([...diagnostics]),
    blockedIds: readonlyBlocked,
    get(id: string) { return definitions.get(id); },
    catalog() {
      return Object.freeze([...definitions.values()].map(({ definition }) => Object.freeze({
        id: definition.id, name: definition.name, description: definition.description,
        execution: definition.execution, access: definition.access, icon: definition.ui?.icon ?? 'workflow',
      })));
    },
    select(selectionInput) {
      const selection = selectionInput.selection ?? { kind: 'native' as const };
      if (selection.kind === 'native') return undefined;
      if (selection.kind === 'pinned' || selection.kind === 'explicit') {
        const loaded = definitions.get(selection.workflowId);
        if (loaded === undefined) throw new RegistryError(blocked.has(selection.workflowId) ? 'WORKFLOW_DEGRADED' : 'UNKNOWN_WORKFLOW', `unknown or unavailable workflow: ${selection.workflowId}`);
        return { kind: 'managed', definition: loaded.definition, source: selection.kind, loaded };
      }
      if (selectionInput.proposal !== undefined) {
        const loaded = definitions.get(selectionInput.proposal.workflowId);
        if (loaded === undefined) throw new RegistryError(blocked.has(selectionInput.proposal.workflowId) ? 'WORKFLOW_DEGRADED' : 'UNKNOWN_WORKFLOW', `proposed workflow unavailable: ${selectionInput.proposal.workflowId}`);
        return { kind: 'managed', definition: loaded.definition, source: 'auto', loaded };
      }
      return undefined;
    },
  });
  return snapshot;
}
