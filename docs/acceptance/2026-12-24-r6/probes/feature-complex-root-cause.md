# feature-complex T19 failure root cause (2026-12-25)

## Original failure on `ef37d03d8c` / bundle `fa8bc87f` (123 assistant messages; over 100 cap)

- Scenario prompt for `feature-complex` told the main model to produce exactly two plan tasks `t1`/`t2`, but the acceptance list included `"integration passes"` and the plan constraint was only in the main user prompt, not in the planner-visible requirements artifact.
- The planner produced a third task `integration` with `checkIds: ["integration"]` (effective plan: `task1`→`task2`→`integration`). `parsePlanTasks` accepts any non-empty `checkIds`, but `serialTaskLoop` is a red/green loop: `checkOf(run, 'red-green', ['integration'])` is empty for an integration-only task.
- The loop entered repair (`CHECK_MISSING:red` / subsequent red assertion failures) and blocked; the main session received only `repair required: ...` as active stage prompt, made 18 further model requests, and the run consumed 123 assistant messages before blocking.
- Harness defect: `scripts/r6-real-model.mjs` checked `maxRequests` only between scenarios, so the in-scenario budget was not enforced.

## Fixes applied

- `scripts/r6-real-model.mjs` now counts assistant messages across parent and subagent sessions and aborts an in-flight prompt/command when the hard cap is reached (`hardCapEnforced: true`). Zero-budget check verified: `--max-requests 0` skips without a provider call.
- `feature-complex` discover prompt now puts the exact two-task constraint and `checkIds: ["task2","integration"]` into the requirements artifact visible to the planner, explicitly forbidding a separate integration task.

## Retry evidence

1. First hard-cap retry (`50b5388e22`, cap 100) stopped at **46** assistant messages due transient provider network failure: `ENETUNREACH 192.168.200.72:8500` in `design-reviewer`; engine returned `REVIEWER_ERROR:runtime timeout: wait` and returned to plan. No budget overrun; run remained `running` at plan.
2. Second retry (cap 100) stopped at **67** assistant messages, not budget-exhausted: task1 green check passed, but review returned verdict `fail` three times; final state `blocked` with `REPAIR_LIMIT:REVIEW_FAIL`, `implement/green round 3 taskIndex 0`. No product exception or plan-shape error this time; taskBindings empty.

## Remaining

- Runtime remains `NOT_READY`: T19 `feature-complex` still lacks PASS evidence on candidate bundle `fa8bc87f`.
- Cumulative assistant messages across the two post-fix retries: 46 + 67 = 113 (each run individually under the 100 hard cap; combined retry budget exceeds 100 if counted cumulatively). No further paid calls were made.
- Retry 3 (user authorization: deepseek max 100, preserve failure scene): **PASS** on bundle `fa8bc87f` with 56 assistant messages; run completed, 2 approvals, 2 task bindings, 7 check records, 5 reviews. No failure scene directory was written on success.
- Harness now preserves full `project/`, `agentDir/` (including worktree/session/run state) and `failure-meta.json` under `probes/failures/` on any future failed scenario.
