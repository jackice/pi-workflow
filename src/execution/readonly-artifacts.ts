import { createHash } from 'node:crypto';
import { canonicalJson } from '../core/digest.ts';

export type DraftKind = 'spec' | 'plan' | 'investigation' | 'review' | 'writing';
export type DraftRisk = 'simple' | 'standard' | 'complex';

export interface DraftArtifact {
  readonly id: string;
  readonly kind: DraftKind;
  readonly risk: DraftRisk;
  readonly author: string;
  readonly revision: number;
  readonly content: string;
  readonly digest: string;
  readonly sourceDigest: string;
}

export interface DraftReview {
  readonly artifactId: string;
  readonly artifactDigest: string;
  readonly reviewer: string;
  readonly verdict: 'pass' | 'fail';
  readonly dimensions?: { readonly spec: string; readonly quality: string };
  readonly attemptId?: string;
  readonly attemptRunId?: string;
  readonly schemaValid?: boolean;
  readonly fresh?: boolean;
  readonly reused?: boolean;
}

export interface DraftApproval {
  readonly artifactId: string;
  readonly artifactDigest: string;
  readonly approver: string;
}

export interface DraftStatus {
  readonly state: 'draft' | 'reviewed' | 'approved' | 'blocked';
  readonly reasons: string[];
}

/** 只读写作/Plan/Investigation 产物：不进入 Git 写范围，复杂草稿必须独立评审。 */
export class ReadOnlyDrafts {
  readonly #artifacts = new Map<string, DraftArtifact>();
  readonly #reviews = new Map<string, DraftReview[]>();
  readonly #approvals = new Map<string, DraftApproval>();

  get(id: string): DraftArtifact | undefined {
    return this.#artifacts.get(id);
  }

  list(): readonly DraftArtifact[] {
    return [...this.#artifacts.values()];
  }

  snapshot(): { artifacts: readonly DraftArtifact[]; reviews: readonly DraftReview[]; approvals: readonly DraftApproval[] } {
    return {
      artifacts: [...this.#artifacts.values()],
      reviews: [...this.#reviews.values()].flat(),
      approvals: [...this.#approvals.values()],
    };
  }

  restore(snapshot: { artifacts?: readonly DraftArtifact[]; reviews?: readonly DraftReview[]; approvals?: readonly DraftApproval[] }): void {
    this.#artifacts.clear();
    this.#reviews.clear();
    this.#approvals.clear();
    for (const artifact of snapshot.artifacts ?? []) this.#artifacts.set(artifact.id, artifact);
    for (const review of snapshot.reviews ?? []) this.#reviews.set(review.artifactId, [...(this.#reviews.get(review.artifactId) ?? []), review]);
    for (const approval of snapshot.approvals ?? []) this.#approvals.set(approval.artifactId, approval);
  }

  submit(input: { id: string; kind: DraftKind; risk: DraftRisk; author: string; content: string; sourceDigest: string; revision?: number }): { artifact: DraftArtifact; replay: boolean } {
    const digest = createHash('sha256').update(canonicalJson({ kind: input.kind, content: input.content, sourceDigest: input.sourceDigest })).digest('hex');
    const existing = this.#artifacts.get(input.id);
    if (existing !== undefined) {
      if (existing.digest === digest) return { artifact: existing, replay: true };
      if (input.revision === undefined || input.revision <= existing.revision) throw new Error('DRAFT_CONFLICT: artifact changed without a new revision');
      this.#reviews.delete(input.id);
      this.#approvals.delete(input.id);
    }
    if (input.content.trim().length === 0) throw new Error('DRAFT_CONTENT_EMPTY');
    const artifact: DraftArtifact = { id: input.id, kind: input.kind, risk: input.risk, author: input.author, revision: input.revision ?? 1, content: input.content, digest, sourceDigest: input.sourceDigest };
    this.#artifacts.set(artifact.id, artifact);
    return { artifact, replay: false };
  }

  review(input: DraftReview): { status: DraftStatus; replay: boolean } {
    const artifact = this.#artifact(input.artifactId);
    if (artifact.digest !== input.artifactDigest) throw new Error('DRAFT_REVIEW_DIGEST_MISMATCH');
    if (input.reviewer === artifact.author) throw new Error('DRAFT_REVIEW_NOT_INDEPENDENT');
    const existing = (this.#reviews.get(input.artifactId) ?? []).filter((review) => review.artifactDigest === input.artifactDigest);
    const same = existing.find((review) => review.reviewer === input.reviewer);
    if (same !== undefined) {
      if (same.verdict === input.verdict) return { status: this.status(input.artifactId), replay: true };
      throw new Error('DRAFT_REVIEW_CONFLICT');
    }
    this.#reviews.set(input.artifactId, [...existing, input]);
    return { status: this.status(input.artifactId), replay: false };
  }

  approve(input: DraftApproval): { status: DraftStatus; replay: boolean } {
    const artifact = this.#artifact(input.artifactId);
    if (artifact.digest !== input.artifactDigest) throw new Error('DRAFT_APPROVAL_DIGEST_MISMATCH');
    const existing = this.#approvals.get(input.artifactId);
    if (existing !== undefined) {
      if (existing.artifactDigest === input.artifactDigest && existing.approver === input.approver) return { status: this.status(input.artifactId), replay: true };
      throw new Error('DRAFT_APPROVAL_CONFLICT');
    }
    const status = this.status(input.artifactId);
    if (artifact.risk === 'complex' && status.state !== 'reviewed') throw new Error('DRAFT_APPROVAL_REQUIRES_REVIEW');
    this.#approvals.set(input.artifactId, input);
    return { status: this.status(input.artifactId), replay: false };
  }

  status(artifactId: string): DraftStatus {
    const artifact = this.#artifact(artifactId);
    const reviews = (this.#reviews.get(artifactId) ?? []).filter((review) => review.artifactDigest === artifact.digest);
    const approval = this.#approvals.get(artifactId);
    if (reviews.some((review) => review.verdict === 'fail')) return { state: 'blocked', reasons: ['DRAFT_REVIEW_FAILED'] };
    const requiresReview = artifact.risk === 'complex';
    const requiredReviews = requiresReview ? 2 : 1;
    const reviewed = new Set(reviews.filter((review) => review.verdict === 'pass').map((review) => review.reviewer)).size >= requiredReviews;
    if (!reviewed && !requiresReview) return approval === undefined ? { state: 'draft', reasons: [] } : { state: 'approved', reasons: [] };
    if (!reviewed) return { state: 'draft', reasons: [requiresReview && reviews.length > 0 ? 'DUAL_PASS_REVIEW_REQUIRED' : 'DRAFT_REVIEW_MISSING'] };
    if (approval === undefined) return { state: 'reviewed', reasons: [] };
    if (approval.artifactDigest !== artifact.digest) return { state: 'blocked', reasons: ['DRAFT_APPROVAL_STALE'] };
    return { state: 'approved', reasons: [] };
  }

  #artifact(id: string): DraftArtifact {
    const artifact = this.#artifacts.get(id);
    if (artifact === undefined) throw new Error(`DRAFT_NOT_FOUND: ${id}`);
    return artifact;
  }
}
