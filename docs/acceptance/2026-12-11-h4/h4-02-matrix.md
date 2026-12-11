# H4-02 A20/A24/A36

| ID | Evidence | Status |
|---|---|---|
| A20 | H2 `a20-plan-commands/result.json`, `packed-plan/result.json`; command Plan zero main turn; H4-02 host fanout/plan tests | PASS (H2/H4 subset) |
| A24 | Faux routing/fanout/writing packed: `fanout-dispatch/result.json`, `non-git-writing/result.json`, `project-trust/result.json`; real-model fixed fixtures | NOT_RUN (H7) |
| A36 | Fanout collect/verify/synthesize + packed dispatch | PASS (H4-02 scope) |

## Non-Git Writing

- Project has no `.git`.
- Trusted + projectRoots opt-in.
- Custom writing workflow run created.
- No managed workspace/worktree opened.
- Evidence: `non-git-writing/result.json`.

## Notes

- A24 真实模型 Feature/Bug/Writing/Investigation 固定 fixture 仍属 H7-02，不以 faux 冒充。
