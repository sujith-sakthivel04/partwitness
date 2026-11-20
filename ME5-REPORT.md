# M-E5 report: strict hardening for judge stress testing

## Commits
Baseline `eaff8de` (task and checklist), then: `add3f33` item 0 (clean test runner), `ea58d0c` item 1 (fuzz and property tests, three bugs fixed), `70f6458` item 2 (image, OCR, field and crop limits), `6c6fb20` item 3 (storage, clock, identity and lifecycle faults, runtime wiring under test), `8b9e91e` item 4 (visibleText and hostile data), `dbc947e` item 5 (privacy canary), `5afb9cb` and `f1299bf` item 6 (reset-demo and `npm run verify`; the second fixes the first, see Deviations 1), `27c1aa3` item 7 (checklist run). No `android/` changes, no dependency added, nothing deployed, nothing run against a real project. `firestore.rules` is untouched since M-E3.

## Acceptance results

### 1. npm test twice in a row, and no Java left
```
run 1: exit=0   # tests 578  # pass 577  # fail 0  # cancelled 0  # skipped 1   no java process left
run 2: exit=0   # tests 578  # pass 577  # fail 0  # cancelled 0  # skipped 1   no java process left
```
`npm test` now runs `node ../scripts/test.mjs`: it starts its own Firestore emulator, runs `node --test` against it, and stops the emulator and its Java child on every exit path (`taskkill /PID <pid> /T /F` on Windows, a process-group kill elsewhere). The old command is `test:exec`. With port 8080 taken it refuses at once with a message naming the port: exit 1 in 0.6 s, no process left (checked by occupying the port). Every `npm test` and `npm run verify` run after item 0 left no Java process behind. The 1 skip was already skipped. ME4 ended at 413 tests, so this milestone adds 165. The new test files hold: fuzz 21, image-limits 13, test-runner 9, runtime wiring 19, visible-text 6, reset-demo 14, verify 12, style-rules 4 (98 in all). The other 67 are new cases in existing files (mainly capture, review-view, store, sync, session and approve).

### 2. Build
`npm run build` exit 0 (as the second `npm run verify` check, with `dist/review.html` present).

### 3. Greps
- `git grep -n innerHTML -- web` (lockfile excluded): empty, exit 1.
- `PREFER_` and `getGenerativeModel`: only in `web/model-registry.js`.
- Key shapes, UUID shapes, private-key blocks and local paths in tracked files: none. I also scanned all 75 commits (non-prose files) and found none, and no `.env.local`, `google-services.json` or debug log was ever added.

### 4. npm run verify
```
PASS npm test exits 0 (starts and stops its own emulator) — 577 passed, 0 failed
PASS npm run build exits 0 and dist/ has the review page — dist/review.html built
PASS no innerHTML anywhere in web/ — no matches
PASS PREFER_ and getGenerativeModel appear only in web/model-registry.js — only web/model-registry.js
PASS no key shapes, UUID shapes or local paths in tracked files — no matches
PASS no .env.local, google-services.json or debug logs are tracked — none tracked
PASS firestore.rules has no diff since M-E3 — unchanged since 28d684a
all 7 checks passed
```

### 5. firestore.rules
`git diff 28d684a HEAD -- firestore.rules` is empty (exit 0).

### 6. Bugs found, with the input that broke each, and the regression tests
Every test below was run against the old code and failed there.

| # | What broke | Input | Fix | Regression test (fails on old code) |
|---|---|---|---|---|
| 1 | The serial-prefix scan in `privacy/redact.js` was quadratic | 10,000 OCR tokens of `":"` took 7.4 to 8.8 s | One linear pass per token list | fuzz.test.js `10,000 tokens of every nasty kind finish quickly` (old: 8,835 ms) |
| 2 | `canonicalJson` overflowed the stack on a cycle | `a = [1]; a.push(a)`, and 100,000 nested arrays: `RangeError: Maximum call stack size exceeded` | A cycle check and a depth limit of 200, both a clear `TypeError` | fuzz.test.js `a cycle is rejected with a clear TypeError, not a stack overflow` |
| 3 | `canonicalJson` wrote invalid JSON for a sparse array | `[ , 1]`, `new Array(3)` gave `[,1]` and a hash of invalid JSON | Rejected with a `TypeError` | fuzz.test.js `a sparse array is rejected, not written as invalid JSON` |
| 4 | Image checks stopped at the declared type | An empty file, a file over 10 MB, a GIF named `.png`, text named `.png`, a damaged PNG, a 20,000 x 20,000 PNG header (a decompression bomb that was decoded) | Header checks before decoding; one plain message per case (`image-limits.js`) | capture.test.js `picking an image` (9 cases) and image-limits.test.js (13) |
| 5 | OCR could hang the page, and a second image could not be loaded while the first was read | A read that never finishes | A 20 s watchdog, an abort signal into the OCR worker, a per-load token so a stale read is dropped, image buttons stay enabled while reading | capture.test.js `the OCR watchdog and superseded reads` (5 cases) |
| 6 | Manual fields had no limits, and seeded or restored values bypass `maxlength` | A 10,000-character OCR token seeded into the form; 500 pasted characters; an oversized saved draft | `maxlength` 60/40/12, `clampManual`, a visible "cut" message, and the observation refuses over-limit values | capture.test.js `manual field limits` (5 cases) |
| 7 | A bad crop turned a good observation into a failure | A crop over 204,800 bytes, or a crop that throws, gave "Nothing was saved" | The crop retries smaller, then the observation is saved without it: "Saved without the crop: too large." | capture.test.js `the evidence crop never costs the observation` (3 failing cases) |
| 8 | A wrong device clock stalled sync | A retry scheduled by a clock a year ahead waited a year; a lease taken with a clock ten years ahead was never recovered | Retry times more than 5 min ahead are due now; leases beyond 65 s ahead are expired | sync.test.js `a clock a year ahead…`, `a clock a year behind…` |
| 9 | A row captured under another anonymous identity ended with a misleading reason, and signed-out rows were sent unauthenticated | Delete the anonymous user, sign in again with the old row queued | The worker takes the live uid: another identity's row is REJECTED "it was captured under a different demo identity", and signed-out rows wait | sync.test.js `a row captured under another anonymous identity…`, `signed out: rows wait on the device…` |
| 10 | Browser storage errors reached the user as raw text, and opening IndexedDB could hang forever | `QuotaExceededError` on save; an open that is blocked or never answers | `describeStoreError`, and an 8 s open timeout with a blocked-open check | capture.test.js `storage and lifecycle faults on the capture page`, store.test.js `storage faults` |
| 11 | Text from documents could hide or reorder what a reviewer reads | Right-to-left override and zero-width characters in a part number, 10,000-character fields, an object where text was expected (printed as `[object Object]`) | `visibleText` markers and a length cap on every quoted value, `unicode-bidi: isolate`, objects shown as `⟨object⟩` | review-view.test.js `hostile data on the reviewer desk` (7 failing cases) |
| 12 | Header links were 24 px tall at 375 px (found in the browser run) | The pane at 375 x 812 | A 44 px minimum | style-rules.test.js `F5: header links are at least 2.5rem tall` |

Properties the fuzz tests checked and found nothing wrong with (3,000 cases each unless noted, seed 20261120, replayable with `PW_FUZZ_SEED`): `validateProposal` for on-device and cloud replies, the attempt loop (1,500), `interpret()` over 0/1/80/81/10,000 tokens, the OCR token pipeline with hostile text, `normalize`/`skeleton` idempotence, the matcher (never UNIQUE for a multi-row bucket), `candidatesFor`, canonical key order and hashes, `buildObservation`, `commandIdFor`, `buildReviewModel` (no throw, no mutation).

### 7. The checklist
`JUDGE-STRESS-CHECKLIST.md` has a Status and Evidence for all 67 rows; the Expected column is unchanged (checked cell by cell against the committed version).

| Status | Rows |
|---|---|
| PASS (52) | A2-A12, B3, B5-B13, C1-C6, C8-C13, D1-D10, E1, E3, E4, E5, F2, F5, G1, G2, G3 |
| NOT RUN (15) | A1, B1, B2, B4, C7, E2, F1, F3, F4, F6, F7, G4, G5, G6, G7 |
| FAIL (0) | none |

Why the NOT RUN rows are not PASS:
- **A1, F1:** need Chrome with Gemini Nano; the browser pane has none ("Unavailable").
- **B1, B2, C7:** DevTools network off cannot be driven from the pane. I only simulated it with a `navigator.onLine` override and events. Automated parts of these rows pass.
- **B4:** a two-tab browser run was not done (the two-tab and storm cases pass with two real workers on one IndexedDB database).
- **E2:** the crop was saved, synced and shown; I did not look at the picture to confirm the serial is blurred.
- **F3, F4:** Firefox, Safari, Edge are not available here. **F6, F7:** real keyboard navigation, reduced motion and 200% zoom cannot be driven from the pane.
- **G4-G7:** M-F work.

Known limits are in the file's last table.

## What was verified where
**In a browser** (the app's built-in pane, against the emulators on port 5174; a stale dev server of unknown origin already held 5173 and I left it alone):
- A2: model unavailable, fixture read, manual form pre-filled with a match, `maxlength` 60/40/12 present.
- A6/A7: a real file input with a `.txt` type, text named `.png`, an empty file, a GIF named `.png`, a damaged PNG, a 10 MB + 1 file and a 20,000 x 20,000 PNG header: a plain message each, the manual form shown, the next real image read normally.
- C11: kill switch closed: a new identity saw "The demo is closed."; an existing reviewer kept the session.
- C12/E2: a ticked share-crop saved and synced (18,068 bytes, `redacted: true`); the reviewer's "Show evidence crop" showed a 502 x 327 image, and a seeded observation showed "No crop shared."
- F5: 375 x 812 on capture and review, no horizontal overflow; the header-link finding came from here.
- Earlier browser evidence (ME2.1, ME4 smokes) is cited in the checklist where used and was not repeated.

**In the Firestore emulator (automated):** every rules case, concurrency, sync worker faults including two real workers on one IndexedDB database and an online/offline storm, the Admin SDK run of `reset-demo` including a second no-op run.

**With fakes only:** fuzz tests, the whole privacy canary flow (every sink is a recording fake; a mutation that let free text through made it fail), runtime wiring, desk controller and view, image limits, `verify`, the test runner's pure parts.

## Deviations
1. **A commit with a failing test.** `5afb9cb` (reset-demo and verify) was committed after a test run that had one failing test, because my command chain committed after `grep` instead of after the exit code. The verify test file contained the words its own scan looks for, and a UUID-shaped literal tripped the key-shape test. `f1299bf` fixes both. Later commits used the exit code.
2. **`-0` is accepted, not rejected.** The task said canonical JSON rejects `-0`; the M-E2 contract and vectors say it is written as `0` and Kotlin will follow the contract. I kept the contract. Floats, undefined, functions, symbols, bigint, class instances, NaN, infinities, 2^53, cycles and sparse arrays are rejected.
3. **Item 3 identity decision.** When the anonymous user changes, rows from the old identity are kept and marked, not re-attributed to the new uid. Re-attributing would change who captured an observation. They keep Export JSON and Retry (Retry ends the same way).
4. **Clock thresholds are mine:** a retry more than 5 minutes ahead is due now, and a lease more than 65 s ahead is expired. The sync worker's own lease is 30 s.
5. **`runtime.js` was split.** The logic moved to `outbox/runtime-core.js` with injected Firebase, storage, timers and events, and the member hint to `outbox/hints.js`, so it can be tested in Node. `runtime.js` passes in the real ones and gained `dispose()`. Behaviour is unchanged apart from the worker getting the live uid.
6. **The OCR abort is exercised through the capture page and a fake reader,** not through Tesseract: I could not make a real Tesseract worker hang. `ocr.js` races each call against the abort signal and terminates the worker without waiting for it.
7. **The serial-prefix cache** is a `WeakMap` keyed by the token array and reused only while the array has the same length. A token list changed in place without changing its length would see stale flags. The code never does that.
8. **verify's scan excludes `*.md`, the lockfile and two test files** (the existing detector and its own test), because prose and detectors name these shapes on purpose. I scanned the prose by hand: no hits.
9. **`PW_TEST_PORT`** (a runner option I added) lets the emulator use another port through a temporary config; the default is 8080 and a taken port is a hard stop.
10. **The old `test` command is `test:exec`,** as asked. It still leaves a Java process on Windows.
11. **Reasons in the sync worker** gained "the free daily limit was reached" (M-E4) and "it was captured under a different demo identity". Both are plain sentences.
12. **`approveMessage`, `staleMessage` and `revisionMessage`** now run quoted numbers through `visibleText`; the message texts are unchanged for normal values.

## Manual steps for you
1. Run the NOT RUN rows that need real devices: Chrome with Gemini Nano on and off (A1, F1, F2), DevTools offline (B1, B2, C7), two tabs (B4), Firefox, Safari or Edge (F3, F4), keyboard only and 200% zoom (F6, F7). Look at a shared crop to confirm the serial is blurred (E2).
2. Before the repo is public, rerun `npm run verify` and scan the prose (`*.md`) and the history again.
3. A stale Vite server (not started by me) was still listening on port 5173; stop it if it is not yours.
4. `scripts/reset-demo.js --project <id> --yes` is written and unit tested but never run against a real project. Try `--dry-run` first: it prints what it would change.
5. App Check, hosting, README and the fixture measurements (G4 to G7) are M-F.
