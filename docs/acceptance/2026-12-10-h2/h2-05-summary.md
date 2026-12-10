# H2-05 Packed E2E Summary

## Environment
- pi-workflow packed tarball: `jackice-pi-workflow-0.2.0.tgz`
- tarball SHA-256: b1dd2d8ce91e2ded82a8f5830257b28a7435be04e4a9006423b218135a3dcedd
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
