# PartWitness M-B acceptance

- npm test: pass counts, with the new tests listed — **31 passed, 0 failed, 1 skipped** (21 baseline tests passed, 10 new tests passed, and 1 new test skipped).
- npm run build: exit 0
- grep -R "innerHTML" web/*.js: empty
- A short smoke run in Chrome: hung model leads to manual form; typing in the form then a late result leaves the typed value intact.

The Chrome test used real browser OCR and a simulated on-device model. The hung call opened the pre-filled form in **6,050 ms**. Changing the revision to C survived the late reply. On a second run, changing the revision to 8 while the model was still running preserved the typed value and B/8 ambiguity after the model returned. Two invalid replies also opened the manual form.

## New tests

1. Interpret returns a validated proposal and operation metadata.
2. Interpret caps oversized input before calling the model.
3. Interpret exposes a timed-out call until it settles.
4. A draft edit drops a late result.
5. A newer operation drops a late result.
6. A matching operation and draft version apply the result.
7. The first OCR word and prefix values prefill manual suggestions.
8. Manual edits produce unique, ambiguous, and near matches.
9. A failed interpretation selects the manual form with OCR suggestions.
10. The readiness table maps availability, offline download, and optional progress to text.
11. Saved real-model reply/token pairs run through the validator. **Skipped** because the fixture directory contains only its README. A temporary check verified that the harness reported a valid pair as passing and a malformed pair as failing.

## Review sequence

| Commit | Item |
| --- | --- |
| `0f3d2a3` | M-B baseline, including the preexisting M-A review |
| `9ad43d7` | 1. DOM-free interpretation |
| `b9b9309` | 2. Operation guard |
| `0d0968e` | 3. Manual entry |
| `cce580c` | 4. Readiness and engine chips |
| This commit | 5. Golden fixture validation and acceptance report |

## Deviations

No implementation deviations. The repository test for golden fixtures is skipped until real reply/token pairs are saved. The Chrome smoke test exercised the UI with a simulated model so timeout and late replies could be reproduced. The SDK source is shown when present. If it is absent, the existing configured-route label is used. The milestone makes no changes to `android/`.
