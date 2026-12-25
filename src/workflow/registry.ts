import { createHash } from 'node:crypto';
import { canonicalJson } from './digest.ts';
import { loadWorkflowDirectory, type LoadDiagnostic, type LoadedDefinition } from './loader.ts';
import type { WorkflowDefinition } from './schema.ts';

export type WorkflowSource = 'bundled' | 'global' | 'project';
export type SelectionPolicy = { readonly kind: 'auto' } | { readonly kind: 'pinned'; readonly workflowId: string } | { readonly kind: 'explicit'; readonly workflowId: string };
export interface SelectedWorkflow {
  readonly kind: 'direct' | 'managed';
  readonly definition: WorkflowDefinition;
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
  catalog(): readonly { id: string; name: string; description: string; execution: 'direct' | 'managed'; access: 'read-only' | 'write' }[];
  select(input: { selection?: SelectionPolicy; proposal?: { workflowId: string; goal?: string }; defaultDirectId?: string; requestId?: string }): SelectedWorkflow;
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
  const snapshot: RegistrySnapshot = {
    revision,
    digest,
    rootIdentity,
    definitions,
    diagnostics,
    blockedIds: blocked,
    get(id: string) { return definitions.get(id); },
    catalog() {
      return [...definitions.values()].map(({ definition }) => ({
        id: definition.id, name: definition.name, description: definition.description,
        execution: definition.execution, access: definition.access,
      }));
    },
    select(selectionInput) {
      const selection = selectionInput.selection ?? { kind: 'auto' as const };
      if (selection.kind === 'pinned' || selection.kind === 'explicit') {
        const loaded = definitions.get(selection.workflowId);
        if (loaded === undefined) throw new RegistryError(blocked.has(selection.workflowId) ? 'WORKFLOW_DEGRADED' : 'UNKNOWN_WORKFLOW', `unknown or unavailable workflow: ${selection.workflowId}`);
        return { kind: loaded.definition.execution, definition: loaded.definition, source: selection.kind, loaded };
      }
      if (selectionInput.proposal !== undefined) {
        const loaded = definitions.get(selectionInput.proposal.workflowId);
        if (loaded === undefined) throw new RegistryError(blocked.has(selectionInput.proposal.workflowId) ? 'WORKFLOW_DEGRADED' : 'UNKNOWN_WORKFLOW', `proposed workflow unavailable: ${selectionInput.proposal.workflowId}`);
        return { kind: loaded.definition.execution, definition: loaded.definition, source: 'auto', loaded };
      }
      const defaultDirectId = selectionInput.defaultDirectId ?? 'chat';
      const loaded = definitions.get(defaultDirectId);
      if (loaded === undefined || loaded.definition.execution !== 'direct') throw new RegistryError('DEFAULT_DIRECT_INVALID', `default direct workflow invalid: ${defaultDirectId}`);
      return { kind: 'direct', definition: loaded.definition, source: 'auto', loaded };
    },
  };
  return snapshot;
}
