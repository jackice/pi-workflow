import { createHash } from 'node:crypto';
import { canonicalJson } from '../core/digest.ts';
import { ApprovalError, ApprovalStore, type ApprovalKind, type ApprovalRecord } from '../evidence/approval.ts';

export type AnnotateStage = 'spec' | 'plan' | 'outline' | 'draft';
export type AnnotateAction = 'approve' | 'reject' | 'feedback' | 'edit' | 'close' | 'exit';
export type AnnotateAckStatus = 'accepted' | 'rejected' | 'error' | 'unavailable';

export interface AnnotationV2 {
  readonly anchor?: string;
  readonly text: string;
  readonly type?: 'comment' | 'suggestion' | 'issue' | 'praise';
  readonly originalText?: string;
  readonly range?: { readonly textPreview?: string };
  readonly [key: string]: unknown;
}

export interface ReviewOpenV2 {
  readonly protocolVersion: 2;
  readonly requestId: string;
  readonly generation: string;
  readonly runId: string;
  readonly revision: number;
  readonly stage: AnnotateStage;
  readonly path: string;
  readonly expectedDigest: string;
  readonly content: string;
  readonly dependencyDigests: Readonly<Record<string, string>>;
}

export interface AnnotateAck {
  readonly protocolVersion: 2;
  readonly requestId: string;
  readonly generation: string;
  readonly status: AnnotateAckStatus;
  readonly reason?: string;
  readonly displayedDigest?: string;
  readonly decision?: string;
}

export class AnnotateError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'AnnotateError';
    this.code = code;
  }
}

interface PendingReview {
  readonly record: ApprovalRecord;
  readonly open: ReviewOpenV2;
  ready: boolean;
  ack?: AnnotateAck;
}

const KIND: Record<AnnotateStage, ApprovalKind> = { spec: 'spec', plan: 'plan', outline: 'outline', draft: 'draft' };

function sha(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** v2 显示字节审批：正文与依赖完整绑定；Annotate 只提供一次读取后的 displayedDigest。 */
export class AnnotateReviewCoordinator {
  readonly #store: ApprovalStore;
  readonly #pending = new Map<string, PendingReview>();

  constructor(input: { store: ApprovalStore }) {
    this.#store = input.store;
  }

  begin(input: {
    hasUI: boolean;
    runId: string;
    sessionId: string;
    generation: string;
    revision: number;
    stage: AnnotateStage;
    path: string;
    body: string;
    dependencyDigests: Readonly<Record<string, string>>;
    /** 可选：与 native/artifacts 对齐的内容 digest；缺省为 body digest。 */
    targetDigest?: string;
  }): ReviewOpenV2 {
    if (!input.hasUI) throw new AnnotateError('ANNOTATE_UI_REQUIRED', 'annotate review requires an interactive UI');
    if (input.body.trim().length === 0) throw new AnnotateError('ANNOTATE_BODY_EMPTY', 'full review body is required');
    if (!/^[0-9a-f]{64}$/u.test(input.dependencyDigests.spec ?? '') && input.stage === 'plan') {
      throw new AnnotateError('ANNOTATE_DEPENDENCY_MISSING', 'plan approval requires the spec digest');
    }
    const content = canonicalJson({
      protocolVersion: 2, stage: input.stage, path: input.path, revision: input.revision,
      body: input.body, dependencyDigests: input.dependencyDigests,
    });
    const expectedDigest = sha(input.body);
    const targetDigest = input.targetDigest ?? expectedDigest;
    if (!/^[0-9a-f]{64}$/u.test(targetDigest)) throw new AnnotateError('ANNOTATE_TARGET_DIGEST_INVALID', 'targetDigest must be sha256');
    const record = this.#store.request({
      kind: KIND[input.stage], runId: input.runId, sessionId: input.sessionId,
      generation: Number.isInteger(Number(input.generation)) ? Number(input.generation) : parseInt(sha(input.generation).slice(0, 8), 16), revision: input.revision,
      targetDigest, content, displayedDigest: expectedDigest,
      dependencyDigests: input.dependencyDigests,
    });
    const open: ReviewOpenV2 = {
      protocolVersion: 2, requestId: record.requestId, generation: input.generation, runId: input.runId,
      revision: input.revision, stage: input.stage, path: input.path, expectedDigest,
      content, dependencyDigests: input.dependencyDigests,
    };
    this.#pending.set(record.requestId, { record, open, ready: false });
    return open;
  }

  hasPending(requestId: string): boolean {
    return this.#pending.has(requestId);
  }

  ready(input: { protocolVersion: number; requestId: string; generation: string; displayedDigest: string }): AnnotateAck {
    const pending = this.#pending.get(input.requestId);
    if (pending === undefined) return this.#ack(input.requestId, input.generation, 'error', 'ANNOTATE_UNKNOWN_REQUEST');
    if (!this.#windowValid(pending, input)) return this.#finalAck(pending, 'rejected', 'ANNOTATE_STALE');
    if (input.displayedDigest !== pending.record.displayedDigest) return this.#finalAck(pending, 'rejected', 'ANNOTATE_DISPLAYED_DIGEST_MISMATCH');
    pending.ready = true;
    return this.#ack(input.requestId, input.generation, 'accepted', undefined, input.displayedDigest);
  }

  decide(input: {
    protocolVersion: number;
    requestId: string;
    generation: string;
    revision: number;
    stage: AnnotateStage;
    displayedDigest: string;
    action: AnnotateAction;
    feedback?: string;
    annotations?: readonly AnnotationV2[];
    currentDependencyDigests?: Readonly<Record<string, string>>;
  }): AnnotateAck {
    const pending = this.#pending.get(input.requestId);
    if (pending === undefined) return this.#ack(input.requestId, input.generation, 'error', 'ANNOTATE_UNKNOWN_REQUEST');
    if (input.protocolVersion !== 2) return this.#finalAck(pending, 'rejected', 'ANNOTATE_PROTOCOL_MISMATCH');
    if (!this.#windowValid(pending, input)) return this.#finalAck(pending, 'rejected', 'ANNOTATE_STALE');
    if (input.stage !== pending.open.stage) return this.#finalAck(pending, 'rejected', 'ANNOTATE_STAGE_MISMATCH');
    if (input.displayedDigest !== pending.record.displayedDigest) return this.#finalAck(pending, 'rejected', 'ANNOTATE_DISPLAYED_DIGEST_MISMATCH');
    const current = input.currentDependencyDigests;
    if (current !== undefined && canonicalJson(current) !== canonicalJson(pending.record.dependencyDigests)) {
      return this.#finalAck(pending, 'rejected', 'ANNOTATE_DEPENDENCY_STALE');
    }
    if (pending.ack !== undefined) {
      const same = pending.ack.decision === input.action && pending.ack.status === 'accepted';
      return same ? pending.ack : this.#finalAck(pending, 'rejected', 'ANNOTATE_ALREADY_DECIDED');
    }
    if (!pending.ready) return this.#finalAck(pending, 'rejected', 'ANNOTATE_NOT_READY');
    if ((input.action === 'feedback' || input.action === 'edit') && (input.feedback ?? '').trim().length === 0) {
      return this.#finalAck(pending, 'rejected', 'ANNOTATE_FEEDBACK_EMPTY');
    }
    if (input.annotations !== undefined && !input.annotations.every((annotation) => annotation.text.trim().length > 0 && ((annotation.anchor ?? '').trim().length > 0 || (annotation.originalText ?? '').trim().length > 0 || (annotation.range?.textPreview ?? '').trim().length > 0))) {
      return this.#finalAck(pending, 'rejected', 'ANNOTATE_ANNOTATION_INVALID');
    }
    const decision = input.action === 'approve' ? 'approved' : input.action === 'close' || input.action === 'exit' ? 'closed' : 'rejected';
    try {
      const updated = this.#store.decide({
        requestId: pending.record.requestId,
        decision,
        expected: pending.record,
        source: 'annotate',
        ...(input.feedback === undefined ? {} : { feedback: input.feedback }),
        ...(input.annotations === undefined ? {} : { annotations: input.annotations }),
      });
      if (updated.status !== decision) return this.#finalAck(pending, 'rejected', 'ANNOTATE_DECISION_CONFLICT');
      const ack = { ...this.#finalAck(pending, 'accepted', undefined, input.displayedDigest), decision: input.action };
      pending.ack = ack;
      return ack;
    } catch (error) {
      const code = error instanceof ApprovalError ? error.code : 'ANNOTATE_DECISION_FAILED';
      return this.#finalAck(pending, 'rejected', code);
    }
  }

  expire(requestId: string): AnnotateAck {
    const pending = this.#pending.get(requestId);
    if (pending === undefined) return this.#ack(requestId, '', 'error', 'ANNOTATE_UNKNOWN_REQUEST');
    try {
      const expired = this.#store.expire(requestId);
      const ack = this.#finalAck(pending, 'accepted', expired.status === 'expired' ? undefined : 'ANNOTATE_EXPIRE_FAILED');
      pending.ack = ack;
      return ack;
    } catch (error) {
      return this.#finalAck(pending, 'rejected', error instanceof ApprovalError ? error.code : 'ANNOTATE_EXPIRE_FAILED');
    }
  }

  close(requestId: string): AnnotateAck {
    const pending = this.#pending.get(requestId);
    if (pending === undefined) return this.#ack(requestId, '', 'error', 'ANNOTATE_UNKNOWN_REQUEST');
    if (pending.ack !== undefined) return pending.ack;
    try {
      this.#store.decide({ requestId, decision: 'closed', expected: pending.record, source: 'annotate' });
      const ack = this.#finalAck(pending, 'accepted', undefined, undefined);
      pending.ack = ack;
      return ack;
    } catch (error) {
      return this.#finalAck(pending, 'rejected', error instanceof ApprovalError ? error.code : 'ANNOTATE_CLOSE_FAILED');
    }
  }

  get(requestId: string): ReviewOpenV2 | undefined {
    return this.#pending.get(requestId)?.open;
  }

  #windowValid(pending: PendingReview, input: { protocolVersion?: number; generation: string; revision?: number }): boolean {
    return (input.protocolVersion === undefined || input.protocolVersion === 2)
      && input.generation === pending.open.generation
      && (input.revision === undefined || input.revision === pending.open.revision);
  }

  #finalAck(pending: PendingReview, status: AnnotateAckStatus, reason?: string, displayedDigest?: string): AnnotateAck {
    return { protocolVersion: 2, requestId: pending.record.requestId, generation: pending.open.generation, status, ...(reason === undefined ? {} : { reason }), ...(displayedDigest === undefined ? {} : { displayedDigest }) };
  }

  #ack(requestId: string, generation: string, status: AnnotateAckStatus, reason?: string, displayedDigest?: string): AnnotateAck {
    return { protocolVersion: 2, requestId, generation, status, ...(reason === undefined ? {} : { reason }), ...(displayedDigest === undefined ? {} : { displayedDigest }) };
  }
}

/** native confirm 的同语义路径：必须同样先 ready，再走同一 durable decision。 */
export function nativeFallbackDecision(input: {
  coordinator: AnnotateReviewCoordinator;
  open: ReviewOpenV2;
  action: 'approve' | 'reject' | 'feedback' | 'close';
  feedback?: string;
}): AnnotateAck {
  const ready = input.coordinator.ready({
    protocolVersion: 2,
    requestId: input.open.requestId,
    generation: input.open.generation,
    displayedDigest: input.open.expectedDigest,
  });
  if (ready.status !== 'accepted') return ready;
  return input.coordinator.decide({
    protocolVersion: 2,
    requestId: input.open.requestId,
    generation: input.open.generation,
    revision: input.open.revision,
    stage: input.open.stage,
    displayedDigest: input.open.expectedDigest,
    action: input.action,
    ...(input.feedback === undefined ? {} : { feedback: input.feedback }),
  });
}
