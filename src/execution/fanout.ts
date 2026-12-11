import { createHash } from 'node:crypto';
import { canonicalJson } from '../core/digest.ts';

export interface FanoutMemberSpec {
  readonly id: string;
  readonly question: string;
  readonly sourceDigest: string;
  readonly required: boolean;
}

export interface FanoutFindingInput {
  readonly localId: string;
  readonly text: string;
  readonly severity?: 'info' | 'warning' | 'error';
}

export interface FanoutMemberResult {
  readonly memberId: string;
  readonly status: 'completed' | 'failed' | 'cancelled';
  readonly sourceDigest: string;
  readonly findings: readonly FanoutFindingInput[];
}

export interface FanoutFinding {
  readonly id: string;
  readonly memberId: string;
  readonly localId: string;
  readonly text: string;
  readonly severity: 'info' | 'warning' | 'error';
}

export interface FanoutVerification {
  readonly verifierId: string;
  readonly findingId: string;
  readonly verdict: 'confirmed' | 'rejected' | 'uncertain';
  readonly evidenceDigest?: string;
}

export interface FanoutSynthesis {
  readonly status: 'complete' | 'partial';
  readonly findings: readonly (FanoutFinding & { readonly verdict: 'confirmed' | 'rejected' | 'uncertain' })[];
  readonly coveredMembers: readonly string[];
  readonly missingMembers: readonly string[];
  readonly reasons: string[];
  readonly digest: string;
}

function findingId(specDigest: string, memberId: string, localId: string): string {
  return createHash('sha256').update(canonicalJson({ specDigest, memberId, localId })).digest('hex').slice(0, 16);
}

/** 只读 fan-out：1..4 成员，Engine 生成稳定 finding ID，partial 永不升级为 complete。 */
export class FanoutRun {
  readonly specDigest: string;
  readonly #members: readonly FanoutMemberSpec[];
  readonly #results = new Map<string, FanoutMemberResult>();
  readonly #findings = new Map<string, FanoutFinding>();
  readonly #verifications = new Map<string, FanoutVerification>();
  readonly #budget: number;

  private constructor(members: readonly FanoutMemberSpec[], budget: number) {
    this.#members = members;
    this.#budget = budget;
    this.specDigest = createHash('sha256').update(canonicalJson(members)).digest('hex');
  }

  get members(): readonly FanoutMemberSpec[] { return this.#members; }

  static start(input: { members: readonly FanoutMemberSpec[]; budget: number }): FanoutRun {
    if (input.members.length < 1 || input.members.length > 4) throw new Error('FANOUT_MEMBER_COUNT');
    if (new Set(input.members.map((member) => member.id)).size !== input.members.length) throw new Error('FANOUT_DUPLICATE_MEMBER');
    if (input.members.some((member) => member.id.length === 0 || member.question.length === 0 || !/^[0-9a-f]{64}$/u.test(member.sourceDigest))) throw new Error('FANOUT_INVALID_MEMBER');
    if (!Number.isInteger(input.budget) || input.budget < 1) throw new Error('FANOUT_BUDGET_INVALID');
    return new FanoutRun(input.members.map((member) => ({ ...member })), input.budget);
  }

  collect(result: FanoutMemberResult): { replay: boolean; findings: readonly FanoutFinding[] } {
    const member = this.#members.find((candidate) => candidate.id === result.memberId);
    if (member === undefined) throw new Error(`FANOUT_UNKNOWN_MEMBER: ${result.memberId}`);
    if (result.sourceDigest !== member.sourceDigest) throw new Error(`FANOUT_DRIFT: ${result.memberId}`);
    if (result.findings.length > this.#budget) throw new Error('FANOUT_BUDGET_EXCEEDED');
    const localIds = new Set<string>();
    for (const finding of result.findings) {
      if (finding.localId.length === 0 || finding.text.trim().length === 0) throw new Error('FANOUT_INVALID_FINDING');
      if (localIds.has(finding.localId)) throw new Error(`FANOUT_DUPLICATE_LOCAL_ID: ${result.memberId}:${finding.localId}`);
      localIds.add(finding.localId);
    }
    const existing = this.#results.get(result.memberId);
    if (existing !== undefined) {
      if (canonicalJson(existing) === canonicalJson(result)) {
        return { replay: true, findings: this.#memberFindings(result.memberId) };
      }
      throw new Error(`FANOUT_RESULT_CONFLICT: ${result.memberId}`);
    }
    this.#results.set(result.memberId, { ...result, findings: result.findings.map((finding) => ({ ...finding })) });
    for (const finding of result.findings) {
      const id = findingId(this.specDigest, result.memberId, finding.localId);
      this.#findings.set(id, { id, memberId: result.memberId, localId: finding.localId, text: finding.text, severity: finding.severity ?? 'info' });
    }
    return { replay: false, findings: this.#memberFindings(result.memberId) };
  }

  verify(input: FanoutVerification): { replay: boolean } {
    if (!this.#members.every((member) => member.id !== input.verifierId)) throw new Error('FANOUT_VERIFIER_NOT_FRESH');
    const finding = this.#findings.get(input.findingId);
    if (finding === undefined) throw new Error(`FANOUT_UNKNOWN_FINDING: ${input.findingId}`);
    if (input.verdict === 'confirmed' && (input.evidenceDigest === undefined || !/^[0-9a-f]{64}$/u.test(input.evidenceDigest))) throw new Error('FANOUT_VERIFIER_EVIDENCE_MISSING');
    const existing = this.#verifications.get(input.findingId);
    if (existing !== undefined) {
      if (canonicalJson(existing) === canonicalJson(input)) return { replay: true };
      throw new Error(`FANOUT_VERIFICATION_CONFLICT: ${input.findingId}`);
    }
    this.#verifications.set(input.findingId, { ...input });
    return { replay: false };
  }

  synthesize(): FanoutSynthesis {
    const reasons: string[] = [];
    const covered: string[] = [];
    const missing: string[] = [];
    for (const member of this.#members) {
      const result = this.#results.get(member.id);
      if (result === undefined) missing.push(member.id);
      else if (result.status !== 'completed') missing.push(member.id);
      else covered.push(member.id);
    }
    if (missing.length > 0) reasons.push(`FANOUT_INCOMPLETE:${missing.join(',')}`);
    const findings = [...this.#findings.values()].map((finding) => {
      const verification = this.#verifications.get(finding.id);
      if (verification === undefined) reasons.push(`FANOUT_UNVERIFIED:${finding.id}`);
      return { ...finding, verdict: verification?.verdict ?? 'uncertain' as const };
    });
    if (findings.some((finding) => finding.verdict === 'uncertain')) reasons.push('FANOUT_UNCERTAIN');
    const status: 'complete' | 'partial' = reasons.length === 0 ? 'complete' : 'partial';
    const body = { status, findings, coveredMembers: covered, missingMembers: missing, reasons: [...new Set(reasons)] };
    return { ...body, digest: createHash('sha256').update(canonicalJson(body)).digest('hex') };
  }

  #memberFindings(memberId: string): FanoutFinding[] {
    return [...this.#findings.values()].filter((finding) => finding.memberId === memberId);
  }
}
