export interface SessionTodoSnapshotV1 {
  readonly protocolVersion: 1;
  readonly sessionId: string;
  readonly revision: number;
  readonly degraded: boolean;
  readonly snapshot: {
    readonly revision: number;
    readonly phases: readonly { readonly id: string; readonly name: string; readonly tasks: readonly { readonly id: string; readonly content: string; readonly status: string }[] }[];
    readonly currentTaskId?: string;
  };
}

/** 只读桥：普通 session_todo 是唯一事实源，这里不写回快照。 */
export class SessionTodoBridge {
  private current: SessionTodoSnapshotV1 | undefined;
  private readonly ownerRef: string;
  constructor(ownerRef: string) { this.ownerRef = ownerRef; }

  apply(event: unknown): { accepted: boolean; reasons: readonly string[]; state?: SessionTodoSnapshotV1 } {
    if (event === null || typeof event !== 'object') return { accepted: false, reasons: ['INVALID_SNAPSHOT_EVENT'] };
    const value = event as Partial<SessionTodoSnapshotV1>;
    if (value.protocolVersion !== 1) return { accepted: false, reasons: ['INVALID_SNAPSHOT_VERSION'] };
    if (value.sessionId !== this.ownerRef) return { accepted: false, reasons: ['OWNER_MISMATCH'] };
    if (typeof value.revision !== 'number' || typeof value.snapshot?.revision !== 'number' || value.revision !== value.snapshot.revision) return { accepted: false, reasons: ['INVALID_SNAPSHOT_REVISION'] };
    if (!Array.isArray(value.snapshot.phases)) return { accepted: false, reasons: ['INVALID_SNAPSHOT_PHASES'] };
    if (this.current !== undefined && value.revision <= this.current.revision) return { accepted: false, reasons: ['STALE_SNAPSHOT'] };
    this.current = value as SessionTodoSnapshotV1;
    return { accepted: true, reasons: [], state: this.current };
  }

  get state(): SessionTodoSnapshotV1 | undefined { return this.current; }
}
