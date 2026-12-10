# H2-05 Packed E2E Summary

## Environment
- pi-workflow packed tarball: `jackice-pi-workflow-0.2.0.tgz`
- tarball SHA-256: a39ea1c8d1ace470254423365e80bc956d338d0663d9eb1cba314dc60eba412f
- candidate HEAD: `6391e75`
- model: faux (`packed E2E` command path makes no model request)
- evidence: `packed-e2e/result.json`

## Results
| Check | Result |
|---|---|
| Completed runs | 3/3 |
| Red exit | 1 |
| Green exit | 0 |
| Fresh reviewer | accepted fail → accepted pass |
| Gates | G3/G4/G5 pass |
| SIGTERM interrupt | recorded |
| Restart after interrupt | completed |
| RSS peak | 143,507,456 B |
| Tokens | 0 provider tokens; command path does not call model |

## Limits
- This proves the fixture-backed H2-05 E2E path, not generic repository auto-fix.
- Real-model E2E remains H7-02.
