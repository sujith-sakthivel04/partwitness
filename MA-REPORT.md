# PartWitness M-A acceptance

- npm test: all pass, with the new test count listed — **21 passed** (17 added, 4 baseline).
- npm run build: exit 0
- npm audit: high-severity count — **4**. The registry audit returned exit 1 and flagged `@grpc/grpc-js`, `@firebase/firestore`, `@firebase/firestore-compat`, and `firebase` on the same dependency chain.
- grep -R "innerHTML" web/*.js: empty
- No new dependencies besides the vite bump — `8.3.0` to `8.3.8`, exact pin.

## Review sequence

| Commit | Item |
| --- | --- |
| `7965b60` | Baseline snapshot |
| `7cf04c9` | 1. Exact and confusable catalog matches |
| `dc1c509` | 2. Timeout, retry, and stale-call lock |
| `521915f` | 3. Proposal validation |
| `9fb3bb9` | 4. Prompt cap and confidence filter |
| `b478058` | 5. Debug-only copy of raw model output |
| This commit | 6. Vite pin, Kotlin cleanup, license, and capture copy |

A Chrome smoke test used real OCR and a simulated on-device model. A hung call released the page after 6,029 ms. OCR tokens stayed visible and Interpret stayed disabled until the stale call settled. The stale reply did not replace the proposal. A subsequent reply showed both B/8 candidates. Debug copy preserved the response text byte for byte and was hidden at the ordinary URL. No external page HTTP requests were observed in that test. Real Chrome model replies remain to be captured with `/capture.html?debug=1`.

## Deviations and scope decisions

No implementation deviations. The six-second budget covers both attempts and the backoff. The confidence threshold is 60 on Tesseract's 0–100 scale. The cap applies after confidence filtering, and on-screen OCR keeps its original indices. The manual-entry message is guidance, per the requested scope.

The two explicitly requested Kotlin hygiene changes are the only changes to `android/` after the baseline. The baseline includes the preexisting Kotlin error log as part of the requested snapshot. The hygiene commit removes it from the current tree. The Apache-2.0 notice uses the existing Git identity, Sujith S.
