# R2 Runtime and Agent — Evidence and Review Handoff

- Date: 2026-12-24
- Stage: R2 (Runtime and Agent contract)
- Workflow branch: `v3-refactor` (pi-workflow)
- Runtime repo: pi-subagents commit `906c45d059940a3b4e9b4f23b46075860a6ac87f` (R2)
- Status: implementation complete; independent review pending

## Objective

Implement the v3 R2 contract across `pi-workflow` and `pi-subagents`:
- public AgentBinding with required/optional skill manifests and resource digest;
- one delegate/operation/status contract, exact receipts, duplicate replay and absence classification;
- Agent-owned Skills (multiple required skills and explicit relative resources loaded into prompt), no StageSkill;
- permission intersection for read-only vs write delegation;
- queued-to-start role drift rejection before backend start;
- real packed/package build and tests.

## Changes

### pi-subagents
- `src/api/protocol-v2.ts`
  - removed `SkillBinding` / `stageSkill` from `DelegateTask` and strict task keys;
  - added `AgentBinding` + `SkillManifestEntry` and `parseAgentBinding`.
- `src/api/facade-v2.ts`
  - `listAgents` returns AgentBinding fields: `agentId`, `source`, `agentDigest`, `model`, `thinking`, `effectiveToolCapabilities`, `requiredSkillManifest`, `allowedOptionalSkillManifest`, `resourceManifestDigest`;
  - `delegate` no longer accepts `stageSkill`; read access filters agent tools to read-only set and rejects extension paths; write access requires mutating capability;
  - admission receives frozen `agentDigest` and a `revalidateAgent` callback.
- `src/definitions/agents.ts`
  - required skill loading now injects all required skill bodies AND explicit relative resource bodies;
  - removed `resolveSkillContent` stage-skill helper.
- `src/runtime/subagent-service.ts`
  - removed StageSkill types/fields/plumbing;
  - added `agentDigest` on run/admission and queued→start role drift check (`ROLE_DRIFT`) before `backend.start`.
- `src/runtime/detached-backend.ts`, `src/runner/detached-runner.ts`, `src/runtime/sdk-backend.ts`
  - removed `stageSkill` manifest/prompt injection path.
- `src/storage/admission-store.ts`
  - removed `stageSkill` validation/canonical field; added `agentDigest`.
- Tests:
  - migrated `facade.test.ts` and `skill-resources.test.ts` to Agent required skills / AgentBinding;
  - added `tests/integration/r2-runtime.test.ts` (multi required skills + resources, permission intersection, queued role drift, service surface).

### pi-workflow
- `src/workflow/runtime.ts`
  - public workflow-side runtime client (public envelope methods `hello`, `listAgents`, `delegate`, `getByOperation`), strict AgentBinding/Receipt/OperationStatus validation, writer/workspace preconditions.
- `tests/contracts/agent-binding.test.ts` — T05 contract tests.
- `tests/contracts/delegate.test.ts` — T06 contract tests (receipt replay, writer exclusivity, operation status, malformed/conflict errors).

## Verification

- pi-subagents `bun run build` — exit 0; bundle entries built.
- pi-subagents `tsc -p tsconfig.json --noEmit` — exit 0.
- pi-subagents packed R2 integration probe — 7/7 pass (built bundle protocol + real facade/service + faux provider payload).
- pi-workflow `npm test` — 30/30 pass.
- pi-workflow `tsc --noEmit` — exit 0.
- pi-subagents full suite — 595/595 pass.
- Raw logs and hashes are in `summary.json` and sibling log files.

## Explicit R2 non-claims / remaining boundaries

- Workflow host does not yet consume runtime client in a managed execution chain (R3/R4).
- Deterministic faux-provider payload is covered by `scripts/r2-packed-integration.mjs`; paid real-provider payload belongs to R6.
- Standalone Task share-service packed probe expansion remains for R3/R5; packed R2 probe and pi-subagents full suite cover the R2 contract now.
