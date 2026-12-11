# H7-02 Frozen Candidate Routing / Chat-Plan

Candidate:

- workflow tarball `c73fa81b…2670`
- subagents tarball `ccb276fd…f349`
- gate tarball `a8b440a1…616d`

All probes loaded the extracted frozen bundles; node_modules symlinks were acceptance-harness only.

## Routing

| Model | Passed | Evidence |
|---|---|---|
| gpt-6-luna | 61/61 | `h7-02/routing/openai-codex-gpt-6-luna.json` |
| gpt-6.1-sol | 61/61 | `h7-02/routing/openai-codex-gpt-6-1-sol.json` |

## Chat / Plan

`h7-02/chat-plan/result.json` allPassed:

- no runs
- explicit translate
- pinned translate
- Plan injected/no run
- custom Chat override injected

## Still open

Writing, Investigation, and Dual-Pass real-model host paths are not yet rebound to managed frozen-candidate execution. H7-02 remains NOT_RUN in the release manifest.
