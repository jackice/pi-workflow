import { checkPassed, runCheck, type CheckRunEvidence } from '../evidence/check-runner.ts';
import type { CheckDefinition } from '../evidence/check.ts';
import { createRegressionBinding, verifyRegressionBinding, type RegressionBinding } from '../evidence/regression.ts';
import { captureGitBaseline, validateScope } from '../evidence/scope.ts';

export interface InlineCodingResult {
  readonly status: 'completed' | 'failed';
  readonly reasons: readonly string[];
  readonly binding?: RegressionBinding;
  readonly red?: CheckRunEvidence;
  readonly green?: CheckRunEvidence;
  readonly outOfScope?: readonly string[];
}

/** Simple/Standard Inline：冻结测试输入 → 真实 Red → 原生修复 → 绑定校验 → 真实 Green → scope 检查。 */
export async function runInlineCoding(input: {
  root: string;
  check: CheckDefinition;
  expectedCase: string;
  allowedPaths: readonly string[];
  executable: string;
  envDigest: string;
  applyFix: () => void | Promise<void>;
}): Promise<InlineCodingResult> {
  const baseline = captureGitBaseline(input.root);
  const binding = createRegressionBinding({
    root: input.root,
    check: input.check,
    expectedCase: input.expectedCase,
    executable: input.executable,
    envDigest: input.envDigest,
  });
  const red = await runCheck({ definition: input.check, root: input.root });
  if (red.cleanup !== 'confirmed') return { status: 'failed', reasons: ['RED_CLEANUP_UNKNOWN'], binding, red };
  const redCodes = input.check.redExpectedExitCodes ?? [];
  if (red.exitCode === null || !redCodes.includes(red.exitCode) || !red.stderr.includes(binding.expectedFailure)) {
    return { status: 'failed', reasons: ['RED_ASSERTION_NOT_OBSERVED'], binding, red };
  }
  await input.applyFix();
  const verified = verifyRegressionBinding({ binding, root: input.root, check: input.check, executable: input.executable, envDigest: input.envDigest });
  if (!verified.valid) return { status: 'failed', reasons: [...verified.reasons], binding, red };
  const green = await runCheck({ definition: input.check, root: input.root });
  if (!checkPassed(green, input.check.expectedExitCodes)) return { status: 'failed', reasons: ['GREEN_NOT_PASSED'], binding, red, green };
  const after = captureGitBaseline(input.root);
  const changed = [...new Set([...baseline.changedPaths, ...after.changedPaths])].filter((entry) => !entry.endsWith('.test-output'));
  const scope = validateScope({ allowedPaths: input.allowedPaths, changedPaths: changed });
  if (!scope.ok) return { status: 'failed', reasons: ['SCOPE_VIOLATION'], binding, red, green, outOfScope: scope.outOfScope };
  return { status: 'completed', reasons: [], binding, red, green };
}
