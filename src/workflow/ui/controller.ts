import type { FlowV320, DashboardOptions, HistoryEntry } from './view-model.ts';
import { currentNode, nextId, visibleRows } from './view-model.ts';
import { renderDashboard, renderHistory } from './flow-view.ts';
import type { IconProfile } from './tokens.ts';
import type { UiTheme } from '@jackice/pi-ui';
import { nodeById } from './view-model.ts';

export type UiView = 'flow' | 'details' | 'history' | 'help';

export function normalizeKey(data: string): string {
  switch (data) {
    case '\x1bOA': case '\x1b[A': return 'ArrowUp';
    case '\x1bOB': case '\x1b[B': return 'ArrowDown';
    case '\x1bOC': case '\x1b[C': return 'ArrowRight';
    case '\x1bOD': case '\x1b[D': return 'ArrowLeft';
    case '\x1b[5~': return 'PageUp';
    case '\x1b[6~': return 'PageDown';
    default: break;
  }
  if (data.startsWith('\x1b[')) {
    // Kitty / CSI-u / CSI 1;<mod>:<event>[ABCD] / CSI <n>;<mod>:<event>~
    const arrow = /^\x1b\[(?:1;)?(\d+)?(?::(\d+))?([ABCD])$/u.exec(data);
    if (arrow !== null) {
      if (arrow[2] === '3') return '';
      return ({ A: 'ArrowUp', B: 'ArrowDown', C: 'ArrowRight', D: 'ArrowLeft' } as const)[arrow[3] as 'A' | 'B' | 'C' | 'D'];
    }
    const tilde = /^\x1b\[(\d+)(?:;(\d+))?(?::(\d+))?~$/u.exec(data);
    if (tilde !== null) {
      if (tilde[3] === '3') return '';
      if (tilde[1] === '5') return 'PageUp';
      if (tilde[1] === '6') return 'PageDown';
      return data;
    }
    const csiU = /^\x1b\[(\d+)(?:;(\d+))?(?::(\d+))?u$/u.exec(data);
    if (csiU !== null) {
      if (csiU[3] === '3') return '';
      const code = Number.parseInt(csiU[1]!, 10);
      const modifier = csiU[2] === undefined ? 1 : Number.parseInt(csiU[2], 10);
      const ctrl = ((modifier - 1) & 4) !== 0;
      if (ctrl && (code === 67 || code === 99)) return '\x03';
      if (code === 27) return '\x1b';
      if (code === 13) return '\r';
      if (code === 9) return '\t';
      if (code === 32) return ' ';
      return data;
    }
  }
  return data;
}

export interface UiState {
  open: boolean;
  view: UiView;
  selectedId?: string | undefined;
  focusPane: 'flow' | 'details';
  collapsed: Set<string>;
  scrollOffset: number;
  followCurrent: boolean;
  includeSkipped: boolean;
  selectedRevision?: number | undefined;
  history: HistoryEntry[];
}

export interface KeyResult {
  readonly handled: boolean;
  readonly close?: boolean;
  readonly view?: UiView;
  readonly selectedId?: string | undefined;
  readonly reason?: string;
}

export function initialState(flow?: FlowV320): UiState {
  return {
    open: false,
    view: 'flow',
    ...(flow === undefined ? {} : { selectedId: currentNode(flow)?.id ?? flow.nodes[0]?.id }),
    focusPane: 'flow',
    collapsed: new Set(),
    scrollOffset: 0,
    followCurrent: true,
    includeSkipped: false,
    history: [],
  };
}

export class WorkflowUiController {
  state: UiState;
  flow: FlowV320 | undefined;
  private unsubscribe: (() => void) | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private renderCallback: ((flow: FlowV320 | undefined) => void) | undefined;
  private lastRenderAt = 0;
  private lastWidth = 120;
  private lastHeight = 24;
  private uiTheme: UiTheme | undefined;
  readonly coalesceMs: number;
  readonly profile: IconProfile;
  private readonly boundRunId: string | undefined;

  constructor(flow?: FlowV320, options: { readonly coalesceMs?: number; readonly profile?: IconProfile; readonly theme?: UiTheme } = {}) {
    this.state = initialState(flow);
    this.flow = flow;
    this.coalesceMs = Math.max(0, options.coalesceMs ?? 0);
    this.profile = options.profile ?? 'unicode';
    this.uiTheme = options.theme;
    this.boundRunId = flow?.runId;
  }

  setFlow(flow: FlowV320 | undefined): boolean {
    if (flow !== undefined && this.boundRunId !== undefined && flow.runId !== this.boundRunId) return false;
    if (flow !== undefined && this.flow !== undefined && flow.runId === this.flow.runId) {
      if (flow.epoch < this.flow.epoch) return false;
      if (flow.epoch === this.flow.epoch && flow.seq <= this.flow.seq) return false;
    }
    this.flow = flow;
    const exists = flow === undefined ? false : nodeById(flow, this.state.selectedId) !== undefined;
    if (!exists) this.state.selectedId = flow === undefined ? undefined : currentNode(flow)?.id ?? flow.nodes[0]?.id;
    if (this.state.followCurrent && flow !== undefined) this.state.selectedId = currentNode(flow)?.id ?? this.state.selectedId;
    return true;
  }

  applyProjection(flow: FlowV320): boolean {
    if (!this.setFlow(flow)) return false;
    this.scheduleRender();
    return true;
  }

  setRenderer(callback: ((flow: FlowV320 | undefined) => void) | undefined): void {
    this.renderCallback = callback;
  }

  private scheduleRender(): void {
    if (this.renderCallback === undefined) return;
    if (this.coalesceMs === 0) {
      this.lastRenderAt = Date.now();
      this.renderCallback(this.flow);
      return;
    }
    if (this.timer !== undefined) return;
    const delay = Math.max(0, this.coalesceMs - (Date.now() - this.lastRenderAt));
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.lastRenderAt = Date.now();
      this.renderCallback?.(this.flow);
    }, delay);
    this.timer.unref?.();
  }

  attach(events: { on(event: string, handler: (data: unknown) => unknown): unknown }): () => void {
    this.detach();
    const handler = (data: unknown): unknown => {
      if (data === null || typeof data !== 'object') return undefined;
      const flow = (data as { flowV320?: FlowV320 }).flowV320;
      if (flow === undefined) return undefined;
      this.applyProjection(flow);
      return undefined;
    };
    const result = events.on('workflow:projection:v2', handler);
    this.unsubscribe = typeof result === 'function' ? result as () => void : () => undefined;
    return this.unsubscribe;
  }

  detach(): void {
    if (this.timer !== undefined) { clearTimeout(this.timer); this.timer = undefined; }
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  setTheme(theme: UiTheme | undefined): void {
    this.uiTheme = theme;
  }

  open(view: UiView = 'flow'): void {
    this.state.open = true;
    this.state.view = view;
    if (view === 'flow') this.state.focusPane = 'flow';
  }

  close(): void {
    this.state.open = false;
    this.state.view = 'flow';
  }

  handleKey(rawKey: string): KeyResult {
    const key = normalizeKey(rawKey);
    const flow = this.flow;
    if (key === 'q' || key === '\x03' || key === 'ctrl+c') return { handled: true, close: true };
    if (key === '\x1b' || key === 'escape') {
      if (this.state.view !== 'flow') {
        this.state.view = 'flow';
        this.state.focusPane = 'flow';
        this.state.scrollOffset = 0;
        return { handled: true, view: 'flow' };
      }
      return { handled: true, close: true };
    }
    if (key === '?') {
      this.state.view = this.state.view === 'help' ? 'flow' : 'help';
      this.state.scrollOffset = 0;
      return { handled: true, view: this.state.view };
    }
    if (key === 'r') {
      this.state.view = 'history';
      this.state.scrollOffset = 0;
      return { handled: true, view: 'history' };
    }
    if (key === 's') {
      this.state.includeSkipped = !this.state.includeSkipped;
      return { handled: true };
    }
    if (key === 'f') {
      this.state.followCurrent = true;
      this.state.selectedId = flow === undefined ? undefined : currentNode(flow)?.id ?? this.state.selectedId;
      this.state.view = 'flow';
      return { handled: true, selectedId: this.state.selectedId, view: 'flow' };
    }
    if (key === '\t' || key === 'tab') {
      if (this.state.view === 'details') {
        this.state.view = 'flow';
        this.state.focusPane = 'flow';
      } else {
        this.state.focusPane = this.state.focusPane === 'flow' ? 'details' : 'flow';
        this.state.view = this.lastWidth < 100 && this.state.focusPane === 'details' ? 'details' : 'flow';
      }
      this.state.scrollOffset = 0;
      return { handled: true, view: this.state.view };
    }
    if (key === '\r' || key === 'enter') {
      if (this.state.view === 'history' || this.state.view === 'help') return { handled: true };
      if (flow === undefined) return { handled: true };
      const selected = this.state.selectedId ?? currentNode(flow)?.id;
      this.state.selectedId = selected;
      this.state.focusPane = 'details';
      this.state.view = 'details';
      this.state.scrollOffset = 0;
      return { handled: true, selectedId: selected, view: 'details' };
    }
    if (key === 'ArrowUp' || key === '\x1b[A' || key === 'k') {
      if (this.state.view === 'history') {
        const revisions = this.state.history.map((entry) => entry.revision);
        const index = this.state.selectedRevision === undefined ? 0 : revisions.indexOf(this.state.selectedRevision);
        const next = revisions[Math.max(0, index - 1)];
        if (next !== undefined) this.state.selectedRevision = next;
        return { handled: true, view: 'history' };
      }
      if (this.state.view === 'details') {
        this.state.scrollOffset = Math.max(0, this.state.scrollOffset - 1);
      } else if (flow !== undefined) {
        this.state.followCurrent = false;
        this.state.selectedId = nextId(flow, this.state.selectedId, -1, { collapsed: this.state.collapsed, includeSkipped: this.state.includeSkipped });
      }
      return { handled: true, ...(this.state.selectedId === undefined ? {} : { selectedId: this.state.selectedId }) };
    }
    if (key === 'ArrowDown' || key === '\x1b[B' || key === 'j') {
      if (this.state.view === 'history') {
        const revisions = this.state.history.map((entry) => entry.revision);
        const index = this.state.selectedRevision === undefined ? 0 : revisions.indexOf(this.state.selectedRevision);
        const next = revisions[Math.min(revisions.length - 1, index + 1)];
        if (next !== undefined) this.state.selectedRevision = next;
        return { handled: true, view: 'history' };
      }
      if (this.state.view === 'details') {
        this.state.scrollOffset += 1;
      } else if (flow !== undefined) {
        this.state.followCurrent = false;
        this.state.selectedId = nextId(flow, this.state.selectedId, 1, { collapsed: this.state.collapsed, includeSkipped: this.state.includeSkipped });
      }
      return { handled: true, ...(this.state.selectedId === undefined ? {} : { selectedId: this.state.selectedId }) };
    }
    const page = Math.max(1, this.lastHeight - 7);
    if (key === 'PageUp') { this.state.scrollOffset = Math.max(0, this.state.scrollOffset - page); return { handled: true }; }
    if (key === 'PageDown') { this.state.scrollOffset += page; return { handled: true }; }
    if (key === 'ArrowLeft' || key === 'h') {
      if (this.state.view === 'details' || this.state.view === 'history') {
        this.state.view = 'flow';
        this.state.focusPane = 'flow';
        this.state.scrollOffset = 0;
        return { handled: true, view: 'flow' };
      }
      const selected = flow === undefined || this.state.selectedId === undefined ? undefined : nodeById(flow, this.state.selectedId);
      if (selected !== undefined && (selected.children?.length ?? 0) > 0) this.state.collapsed.add(selected.id);
      else if (flow !== undefined && this.state.selectedId !== undefined) {
        const row = visibleRows(flow, { collapsed: this.state.collapsed, includeSkipped: this.state.includeSkipped }).find((entry) => entry.node.id === this.state.selectedId);
        if (row?.parentId !== undefined) this.state.selectedId = row.parentId;
      }
      return { handled: true, ...(this.state.selectedId === undefined ? {} : { selectedId: this.state.selectedId }) };
    }
    if (key === 'ArrowRight' || key === 'l') {
      const selected = flow === undefined || this.state.selectedId === undefined ? undefined : nodeById(flow, this.state.selectedId);
      if (selected !== undefined && (selected.children?.length ?? 0) > 0) {
        if (this.state.collapsed.has(selected.id)) this.state.collapsed.delete(selected.id);
        else { this.state.focusPane = 'details'; this.state.view = 'details'; this.state.scrollOffset = 0; }
      } else {
        this.state.focusPane = 'details';
        this.state.view = 'details';
        this.state.scrollOffset = 0;
      }
      return { handled: true, ...(this.state.selectedId === undefined ? {} : { selectedId: this.state.selectedId }), view: this.state.view };
    }
    return { handled: false };
  }

  render(width: number, height: number): string[] {
    this.lastWidth = width;
    this.lastHeight = height;
    const flow = this.flow;
    if (flow === undefined) return ['No active workflow.'];
    const options: DashboardOptions = {
      width,
      height,
      profile: this.profile,
      ...(this.uiTheme === undefined ? {} : { theme: this.uiTheme }),
      ...(this.state.selectedId === undefined ? {} : { selection: this.state.selectedId }),
      focus: this.state.view === 'help' ? 'help' : this.state.view === 'history' ? 'history' : this.state.view === 'details' ? 'details' : 'flow',
      focusPane: this.state.focusPane,
      collapsed: this.state.collapsed,
      scrollOffset: this.state.scrollOffset,
      includeSkipped: this.state.includeSkipped,
      history: this.state.history,
      ...(this.state.selectedRevision === undefined ? {} : { selectedRevision: this.state.selectedRevision }),
    };
    if (this.state.view === 'history') return renderHistory(this.state.history, { name: flow.name, ...(this.state.selectedRevision === undefined ? {} : { selectedRevision: this.state.selectedRevision }), width, height, profile: this.profile });
    return renderDashboard(flow, options);
  }
}

export interface OverlayComponent {
  render(width: number, height?: number): string[];
  handleInput(data: string): void;
  invalidate(): void;
  dispose(): void;
}

export function createOverlayComponent(controller: WorkflowUiController, done: (result?: unknown) => void, tui?: unknown): OverlayComponent {
  let disposed = false;
  const terminalRows = (): number | undefined => {
    const rows = (tui as { terminal?: { rows?: unknown } } | undefined)?.terminal?.rows;
    return typeof rows === 'number' && Number.isFinite(rows) && rows > 0 ? Math.floor(rows) : undefined;
  };
  return {
    render(width: number, height?: number): string[] {
      const available = height ?? terminalRows() ?? 30;
      const budget = height === undefined && terminalRows() !== undefined ? Math.max(1, Math.floor(available * 0.8)) : Math.max(1, available);
      return controller.render(Math.min(width, 140), budget);
    },
    handleInput(data: string): void {
      const result = controller.handleKey(data);
      if (result.handled && result.close === true) done('closed');
    },
    invalidate(): void { /* view-only renderer has no cached terminal state */ },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      controller.close();
    },
  };
}
