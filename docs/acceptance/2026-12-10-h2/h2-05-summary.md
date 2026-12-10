# H2-05 Packed E2E Summary

## Environment
- pi-workflow packed tarball: `jackice-pi-workflow-0.2.0.tgz`
- tarball SHA-256: 332f83204c1cbbf6c1aea9c33ca3b8d26763cfbaa927c5abdb419ac2cfc0ef2e
- candidate HEAD: `69fe260`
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
| RSS peak | 141,950,976 B |
| Tokens | 0 provider tokens; command path does not call model |

## Limits
- This proves the fixture-backed H2-05 E2E path, not generic repository auto-fix.
- Real-model E2E remains H7-02.
